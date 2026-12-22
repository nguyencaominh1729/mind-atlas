import type { AnalyzeMode, FreeTrialQuota } from "@/lib/ai/schemas";

export const FREE_TRIAL_DAILY_GENERATE_LIMIT = 3;
export const FREE_TRIAL_DAILY_EXPAND_LIMIT = 5;
export const FREE_TRIAL_DAILY_OCR_PAGES_LIMIT = 10;
export const FREE_TRIAL_MAX_UNITS = 20;

const RATE_LIMIT_TTL_SECONDS = 86_400;
const KEY_PREFIX = "mindatlas:rl";
const MAX_IP_LENGTH = 64;

export type RateLimitBackend = "upstash" | "memory";
type RateLimitBucket = "initial" | "expand" | "ocr";

export interface RateLimitOptions {
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

export interface ConsumeFreeTrialQuotaResult {
  allowed: boolean;
  mode: AnalyzeMode;
  used: number;
  limit: number;
  remaining: number;
  resetAt: string;
  maxFreeUnits: number;
  backend: RateLimitBackend;
}

export interface ConsumeFreeTrialOcrQuotaResult {
  allowed: boolean;
  requestedPages: number;
  used: number;
  limit: number;
  remaining: number;
  resetAt: string;
  backend: RateLimitBackend;
}

export interface RefundFreeTrialQuotaResult {
  refunded: boolean;
  mode: AnalyzeMode;
  used: number;
  limit: number;
  remaining: number;
  backend: RateLimitBackend;
}

export interface RefundFreeTrialOcrQuotaResult {
  refunded: boolean;
  refundedPages: number;
  used: number;
  limit: number;
  remaining: number;
  backend: RateLimitBackend;
}

interface MemoryQuotaEntry {
  count: number;
  dateKey: string;
}

interface MemoryRateLimitState {
  entries: Map<string, MemoryQuotaEntry>;
  lastPrunedDateKey: string | null;
}

interface UpstashConfig {
  url: string;
  token: string;
}

const GLOBAL_MEMORY_STORE_KEY = "__mindatlasFreeTrialRateLimitState__";

function getMemoryStoreState(): MemoryRateLimitState {
  const g = globalThis as Record<string, unknown>;
  const existing = g[GLOBAL_MEMORY_STORE_KEY] as MemoryRateLimitState | undefined;
  if (existing && existing.entries instanceof Map) {
    return existing;
  }
  const created: MemoryRateLimitState = {
    entries: new Map<string, MemoryQuotaEntry>(),
    lastPrunedDateKey: null,
  };
  g[GLOBAL_MEMORY_STORE_KEY] = created;
  return created;
}

/**
 * Clears the in-memory fallback rate-limit map (primarily for deterministic unit tests).
 */
export function resetInMemoryRateLimitStore(): void {
  const state = getMemoryStoreState();
  state.entries.clear();
  state.lastPrunedDateKey = null;
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getFreeTrialLimits(): {
  limitGenerate: number;
  limitExpand: number;
  limitOcrPages: number;
  maxFreeUnits: number;
} {
  return {
    limitGenerate: parsePositiveIntEnv(
      process.env.FREE_TRIAL_DAILY_GENERATE_LIMIT,
      FREE_TRIAL_DAILY_GENERATE_LIMIT,
    ),
    limitExpand: parsePositiveIntEnv(
      process.env.FREE_TRIAL_DAILY_EXPAND_LIMIT,
      FREE_TRIAL_DAILY_EXPAND_LIMIT,
    ),
    limitOcrPages: parsePositiveIntEnv(
      process.env.FREE_TRIAL_DAILY_OCR_PAGES_LIMIT,
      FREE_TRIAL_DAILY_OCR_PAGES_LIMIT,
    ),
    maxFreeUnits: parsePositiveIntEnv(
      process.env.FREE_TRIAL_MAX_UNITS,
      FREE_TRIAL_MAX_UNITS,
    ),
  };
}

export function isServerFreeTrialEnabled(): boolean {
  const serverKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  return Boolean(serverKey && serverKey.length > 0);
}

function sanitizeIpSegment(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  // Keep only safe IPv4/IPv6/identifier characters to prevent Redis key injection
  const cleaned = trimmed.replace(/[^a-zA-Z0-9.:_-]/g, "");
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, MAX_IP_LENGTH);
}

/**
 * Safely extracts the originating client IP from proxy headers:
 * prefers the first entry of `x-forwarded-for`, falls back to `x-real-ip`,
 * and defaults to `"unknown"`.
 */
export function extractClientIp(source: Request | Headers): string {
  const headers = source instanceof Headers ? source : source.headers;

  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const parts = forwardedFor.split(",");
    for (const part of parts) {
      const candidate = sanitizeIpSegment(part);
      if (candidate) {
        return candidate;
      }
    }
  }

  const realIp = sanitizeIpSegment(headers.get("x-real-ip"));
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

function getUtcDayWindow(now: Date): { dateKey: string; resetAt: string } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const dateKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const resetAt = new Date(
    Date.UTC(year, month, day + 1, 0, 0, 0, 0),
  ).toISOString();
  return { dateKey, resetAt };
}

function buildRateLimitKey(
  ip: string,
  bucket: RateLimitBucket,
  dateKey: string,
): string {
  const safeIp = sanitizeIpSegment(ip) ?? "unknown";
  return `${KEY_PREFIX}:${safeIp}:${bucket}:${dateKey}`;
}

function resolveUpstashConfig(): UpstashConfig | null {
  const rawUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const rawToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!rawUrl || !rawToken) return null;
  return {
    url: rawUrl.replace(/\/+$/, ""),
    token: rawToken,
  };
}

function parseRedisCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) {
      return Math.max(0, parsed);
    }
  }
  return 0;
}

async function executeUpstashPipeline(
  config: UpstashConfig,
  commands: ReadonlyArray<ReadonlyArray<string | number>>,
  fetchImpl: typeof fetch,
): Promise<Array<{ result?: unknown; error?: string }>> {
  const response = await fetchImpl(`${config.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Upstash REST pipeline failed with HTTP ${response.status}`);
  }

  const json: unknown = await response.json();
  if (!Array.isArray(json)) {
    throw new Error("Upstash REST pipeline returned a non-array payload");
  }

  return json as Array<{ result?: unknown; error?: string }>;
}

function pruneExpiredMemoryEntries(todayKey: string): MemoryRateLimitState {
  const state = getMemoryStoreState();
  if (state.lastPrunedDateKey !== todayKey) {
    for (const [key, entry] of state.entries.entries()) {
      if (entry.dateKey !== todayKey) {
        state.entries.delete(key);
      }
    }
    state.lastPrunedDateKey = todayKey;
  }
  return state;
}

function readMemoryCount(key: string, todayKey: string): number {
  const state = pruneExpiredMemoryEntries(todayKey);
  const entry = state.entries.get(key);
  if (!entry || entry.dateKey !== todayKey) return 0;
  return entry.count;
}

function consumeMemoryCount(
  key: string,
  todayKey: string,
  limit: number,
  amount = 1,
): { allowed: boolean; used: number; remaining: number } {
  const state = pruneExpiredMemoryEntries(todayKey);
  const entry = state.entries.get(key);
  const current = entry && entry.dateKey === todayKey ? entry.count : 0;
  const delta = Math.max(1, Math.floor(amount));

  if (current + delta > limit) {
    return {
      allowed: false,
      used: current,
      remaining: Math.max(0, limit - current),
    };
  }

  const next = current + delta;
  state.entries.set(key, { count: next, dateKey: todayKey });
  return {
    allowed: true,
    used: next,
    remaining: Math.max(0, limit - next),
  };
}

function refundMemoryCount(
  key: string,
  todayKey: string,
  limit: number,
  amount = 1,
): { refunded: boolean; used: number; remaining: number } {
  const state = pruneExpiredMemoryEntries(todayKey);
  const entry = state.entries.get(key);
  const current = entry && entry.dateKey === todayKey ? entry.count : 0;
  const delta = Math.max(1, Math.floor(amount));

  if (current <= 0) {
    return {
      refunded: false,
      used: 0,
      remaining: limit,
    };
  }

  const next = Math.max(0, current - delta);
  if (next === 0) {
    state.entries.delete(key);
  } else {
    state.entries.set(key, { count: next, dateKey: todayKey });
  }
  return {
    refunded: true,
    used: next,
    remaining: Math.max(0, limit - next),
  };
}

/**
 * Read-only lookup of a client IP's current daily Free Trial quota.
 * Never mutates counters.
 */
export async function getFreeTrialQuota(
  ip: string,
  options?: RateLimitOptions,
): Promise<FreeTrialQuota> {
  const now = options?.now ? options.now() : new Date();
  const { dateKey, resetAt } = getUtcDayWindow(now);
  const { limitGenerate, limitExpand, limitOcrPages, maxFreeUnits } =
    getFreeTrialLimits();
  const freeTrialEnabled = isServerFreeTrialEnabled();

  const initialKey = buildRateLimitKey(ip, "initial", dateKey);
  const expandKey = buildRateLimitKey(ip, "expand", dateKey);
  const ocrKey = buildRateLimitKey(ip, "ocr", dateKey);

  const upstash = resolveUpstashConfig();
  let usedGenerate = 0;
  let usedExpand = 0;
  let usedOcrPages = 0;

  if (upstash) {
    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const results = await executeUpstashPipeline(
        upstash,
        [
          ["GET", initialKey],
          ["GET", expandKey],
          ["GET", ocrKey],
        ],
        fetchFn,
      );
      usedGenerate = parseRedisCount(results[0]?.result);
      usedExpand = parseRedisCount(results[1]?.result);
      usedOcrPages = parseRedisCount(results[2]?.result);
    } catch {
      // Fall back to in-memory counts if Upstash is transiently unreachable
      usedGenerate = readMemoryCount(initialKey, dateKey);
      usedExpand = readMemoryCount(expandKey, dateKey);
      usedOcrPages = readMemoryCount(ocrKey, dateKey);
    }
  } else {
    usedGenerate = readMemoryCount(initialKey, dateKey);
    usedExpand = readMemoryCount(expandKey, dateKey);
    usedOcrPages = readMemoryCount(ocrKey, dateKey);
  }

  return {
    freeTrialEnabled,
    remainingGenerate: Math.max(0, limitGenerate - usedGenerate),
    limitGenerate,
    remainingExpand: Math.max(0, limitExpand - usedExpand),
    limitExpand,
    remainingOcrPages: Math.max(0, limitOcrPages - usedOcrPages),
    limitOcrPages,
    maxFreeUnits,
    resetAt,
  };
}

/**
 * Atomically checks and consumes 1 daily Free Trial turn for `(ip, mode)`.
 * Uses Upstash Redis REST (`INCR` + `EXPIRE 86400`) when configured, otherwise
 * uses a UTC-day self-cleaning in-memory Map fallback.
 */
export async function consumeFreeTrialQuota(
  ip: string,
  mode: AnalyzeMode,
  options?: RateLimitOptions,
): Promise<ConsumeFreeTrialQuotaResult> {
  const now = options?.now ? options.now() : new Date();
  const { dateKey, resetAt } = getUtcDayWindow(now);
  const { limitGenerate, limitExpand, maxFreeUnits } = getFreeTrialLimits();
  const limit = mode === "expand" ? limitExpand : limitGenerate;
  const bucket: RateLimitBucket = mode === "expand" ? "expand" : "initial";
  const key = buildRateLimitKey(ip, bucket, dateKey);

  const upstash = resolveUpstashConfig();
  if (upstash) {
    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const results = await executeUpstashPipeline(
        upstash,
        [
          ["INCR", key],
          ["EXPIRE", key, RATE_LIMIT_TTL_SECONDS],
        ],
        fetchFn,
      );
      const used = parseRedisCount(results[0]?.result);
      const allowed = used <= limit;
      return {
        allowed,
        mode,
        used,
        limit,
        remaining: Math.max(0, limit - used),
        resetAt,
        maxFreeUnits,
        backend: "upstash",
      };
    } catch {
      // Graceful fallback to in-memory limiter if Upstash REST fails
    }
  }

  const mem = consumeMemoryCount(key, dateKey, limit);
  return {
    allowed: mem.allowed,
    mode,
    used: mem.used,
    limit,
    remaining: mem.remaining,
    resetAt,
    maxFreeUnits,
    backend: "memory",
  };
}

/**
 * Atomically checks and consumes `pageCount` daily Free Trial OCR pages for `ip`.
 * If requesting `pageCount` would exceed `limitOcrPages`, the request is rejected
 * without draining the user's remaining pages (`DECRBY` rollback on Upstash).
 */
export async function consumeFreeTrialOcrQuota(
  ip: string,
  pageCount: number,
  options?: RateLimitOptions,
): Promise<ConsumeFreeTrialOcrQuotaResult> {
  const now = options?.now ? options.now() : new Date();
  const { dateKey, resetAt } = getUtcDayWindow(now);
  const { limitOcrPages } = getFreeTrialLimits();
  const requestedPages = Math.max(1, Math.floor(pageCount));
  const key = buildRateLimitKey(ip, "ocr", dateKey);

  const upstash = resolveUpstashConfig();
  if (upstash) {
    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const results = await executeUpstashPipeline(
        upstash,
        [
          ["INCRBY", key, requestedPages],
          ["EXPIRE", key, RATE_LIMIT_TTL_SECONDS],
        ],
        fetchFn,
      );
      const nextUsed = parseRedisCount(results[0]?.result);
      if (nextUsed <= limitOcrPages) {
        return {
          allowed: true,
          requestedPages,
          used: nextUsed,
          limit: limitOcrPages,
          remaining: Math.max(0, limitOcrPages - nextUsed),
          resetAt,
          backend: "upstash",
        };
      }

      // Roll back the over-limit increment so remaining pages are preserved intact
      let restoredUsed = Math.max(0, nextUsed - requestedPages);
      try {
        const rollback = await executeUpstashPipeline(
          upstash,
          [["DECRBY", key, requestedPages]],
          fetchFn,
        );
        restoredUsed = parseRedisCount(rollback[0]?.result);
      } catch {
        // Keep computed pre-increment count if rollback network call fails
      }

      return {
        allowed: false,
        requestedPages,
        used: restoredUsed,
        limit: limitOcrPages,
        remaining: Math.max(0, limitOcrPages - restoredUsed),
        resetAt,
        backend: "upstash",
      };
    } catch {
      // Graceful fallback to in-memory limiter if Upstash REST fails
    }
  }

  const mem = consumeMemoryCount(key, dateKey, limitOcrPages, requestedPages);
  return {
    allowed: mem.allowed,
    requestedPages,
    used: mem.used,
    limit: limitOcrPages,
    remaining: mem.remaining,
    resetAt,
    backend: "memory",
  };
}

/**
 * Refunds 1 consumed Free Trial turn for `(ip, mode)` when upstream Gemini fails
 * with a transient `503 UNAVAILABLE` before generating any output.
 * Clamps counters at `>= 0` on both Upstash Redis and in-memory fallback stores.
 */
export async function refundFreeTrialQuota(
  ip: string,
  mode: AnalyzeMode,
  options?: RateLimitOptions,
): Promise<RefundFreeTrialQuotaResult> {
  const now = options?.now ? options.now() : new Date();
  const { dateKey } = getUtcDayWindow(now);
  const { limitGenerate, limitExpand } = getFreeTrialLimits();
  const limit = mode === "expand" ? limitExpand : limitGenerate;
  const bucket: RateLimitBucket = mode === "expand" ? "expand" : "initial";
  const key = buildRateLimitKey(ip, bucket, dateKey);

  const upstash = resolveUpstashConfig();
  if (upstash) {
    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const results = await executeUpstashPipeline(
        upstash,
        [["DECRBY", key, 1]],
        fetchFn,
      );
      const rawValue = results[0]?.result;
      const numeric =
        typeof rawValue === "number"
          ? rawValue
          : typeof rawValue === "string"
            ? Number.parseInt(rawValue.trim(), 10)
            : 0;

      if (Number.isFinite(numeric) && numeric < 0) {
        try {
          await executeUpstashPipeline(
            upstash,
            [["SET", key, 0, "EX", RATE_LIMIT_TTL_SECONDS]],
            fetchFn,
          );
        } catch {
          // Best-effort clamp if follow-up Redis write fails
        }
      }

      const used = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
      return {
        refunded: true,
        mode,
        used,
        limit,
        remaining: Math.max(0, limit - used),
        backend: "upstash",
      };
    } catch {
      // Graceful fallback to in-memory limiter if Upstash REST fails
    }
  }

  const mem = refundMemoryCount(key, dateKey, limit, 1);
  return {
    refunded: mem.refunded,
    mode,
    used: mem.used,
    limit,
    remaining: mem.remaining,
    backend: "memory",
  };
}

/**
 * Refunds `pageCount` consumed Free Trial OCR pages for `ip` when upstream
 * Gemini fails with a transient `503 UNAVAILABLE` before returning OCR blocks.
 */
export async function refundFreeTrialOcrQuota(
  ip: string,
  pageCount: number,
  options?: RateLimitOptions,
): Promise<RefundFreeTrialOcrQuotaResult> {
  const now = options?.now ? options.now() : new Date();
  const { dateKey } = getUtcDayWindow(now);
  const { limitOcrPages } = getFreeTrialLimits();
  const refundedPages = Math.max(1, Math.floor(pageCount));
  const key = buildRateLimitKey(ip, "ocr", dateKey);

  const upstash = resolveUpstashConfig();
  if (upstash) {
    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const results = await executeUpstashPipeline(
        upstash,
        [["DECRBY", key, refundedPages]],
        fetchFn,
      );
      const rawValue = results[0]?.result;
      const numeric =
        typeof rawValue === "number"
          ? rawValue
          : typeof rawValue === "string"
            ? Number.parseInt(rawValue.trim(), 10)
            : 0;

      if (Number.isFinite(numeric) && numeric < 0) {
        try {
          await executeUpstashPipeline(
            upstash,
            [["SET", key, 0, "EX", RATE_LIMIT_TTL_SECONDS]],
            fetchFn,
          );
        } catch {
          // Best-effort clamp if follow-up Redis write fails
        }
      }

      const used = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
      return {
        refunded: true,
        refundedPages,
        used,
        limit: limitOcrPages,
        remaining: Math.max(0, limitOcrPages - used),
        backend: "upstash",
      };
    } catch {
      // Graceful fallback to in-memory limiter if Upstash REST fails
    }
  }

  const mem = refundMemoryCount(key, dateKey, limitOcrPages, refundedPages);
  return {
    refunded: mem.refunded,
    refundedPages,
    used: mem.used,
    limit: limitOcrPages,
    remaining: mem.remaining,
    backend: "memory",
  };
}
