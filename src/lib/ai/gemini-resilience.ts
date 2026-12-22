import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import { APICallError, RetryError } from "ai";

export const GEMINI_OVERLOAD_RETRY_DELAY_MS = 800;

export const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
] as const;

export const GEMINI_OVERLOAD_MESSAGE_VI =
  "Gemini đang quá tải tạm thời. Vui lòng thử lại sau vài giây (chưa trừ lượt).";

const SAFE_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

export interface ExtractedProviderError {
  statusCode?: number;
  providerStatus?: string;
  providerMessage?: string;
  rawMessage: string;
}

function parseGoogleErrorJson(rawBody: string): {
  status?: string;
  message?: string;
  code?: number;
} | null {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return extractGoogleErrorObject(parsed);
  } catch {
    return null;
  }
}

function extractGoogleErrorObject(value: unknown): {
  status?: string;
  message?: string;
  code?: number;
} | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const target =
    typeof record.error === "object" && record.error !== null
      ? (record.error as Record<string, unknown>)
      : record;

  const status = typeof target.status === "string" ? target.status : undefined;
  const message =
    typeof target.message === "string" ? target.message : undefined;
  const code =
    typeof target.code === "number" && Number.isFinite(target.code)
      ? target.code
      : undefined;

  if (!status && !message && code === undefined) return null;
  return { status, message, code };
}

export function readMessageFromUnknown(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === "string") return rec.message;
  }
  return "";
}

export function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  const msg = readMessageFromUnknown(error).toLowerCase();
  return msg.includes("aborted") || msg.includes("abort");
}

/**
 * Unrolls `ai@7` `RetryError.lastError`, `APICallError` (`statusCode`,
 * `responseBody`, `data.error`), and nested `cause` chains to recover the real
 * upstream HTTP status and Google error payload.
 */
export function extractProviderError(error: unknown): ExtractedProviderError {
  let statusCode: number | undefined;
  let providerStatus: string | undefined;
  let providerMessage: string | undefined;
  let rawMessage = readMessageFromUnknown(error);

  const visited = new Set<unknown>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && visited.size < 16) {
    const current = queue.shift();
    if (current == null || visited.has(current)) continue;
    visited.add(current);

    if (RetryError.isInstance(current)) {
      if (current.lastError) queue.unshift(current.lastError);
      if (Array.isArray(current.errors) && current.errors.length > 0) {
        queue.push(current.errors[current.errors.length - 1]);
      }
    }

    if (APICallError.isInstance(current)) {
      if (statusCode === undefined && typeof current.statusCode === "number") {
        statusCode = current.statusCode;
      }
      if (!rawMessage && current.message) {
        rawMessage = current.message;
      }
      if (current.data !== undefined) {
        const fromData = extractGoogleErrorObject(current.data);
        if (fromData) {
          providerStatus ??= fromData.status;
          providerMessage ??= fromData.message;
          statusCode ??= fromData.code;
        }
      }
      if (
        typeof current.responseBody === "string" &&
        current.responseBody.trim()
      ) {
        const fromBody = parseGoogleErrorJson(current.responseBody);
        if (fromBody) {
          providerStatus ??= fromBody.status;
          providerMessage ??= fromBody.message;
          statusCode ??= fromBody.code;
        }
      }
    }

    if (typeof current === "object") {
      const rec = current as Record<string, unknown>;

      if (rec.lastError !== undefined) {
        queue.unshift(rec.lastError);
      }
      if (Array.isArray(rec.errors) && rec.errors.length > 0) {
        queue.push(rec.errors[rec.errors.length - 1]);
      }
      if (rec.cause !== undefined) {
        queue.push(rec.cause);
      }

      if (statusCode === undefined) {
        if (
          typeof rec.statusCode === "number" &&
          Number.isFinite(rec.statusCode)
        ) {
          statusCode = rec.statusCode;
        } else if (
          typeof rec.status === "number" &&
          Number.isFinite(rec.status)
        ) {
          statusCode = rec.status;
        }
      }

      if (rec.data !== undefined) {
        const fromData = extractGoogleErrorObject(rec.data);
        if (fromData) {
          providerStatus ??= fromData.status;
          providerMessage ??= fromData.message;
          statusCode ??= fromData.code;
        }
      }

      if (typeof rec.responseBody === "string" && rec.responseBody.trim()) {
        const fromBody = parseGoogleErrorJson(rec.responseBody);
        if (fromBody) {
          providerStatus ??= fromBody.status;
          providerMessage ??= fromBody.message;
          statusCode ??= fromBody.code;
        }
      }

      if (typeof rec.message === "string" && rec.message.trim()) {
        if (!rawMessage || rawMessage.startsWith("Failed after")) {
          rawMessage = rec.message;
        }
      }
    }
  }

  return { statusCode, providerStatus, providerMessage, rawMessage };
}

/**
 * Identifies transient Gemini `503` / `UNAVAILABLE` / `overloaded` / `high demand`
 * failures eligible for automatic retry, fallback model switching, and Free Trial
 * quota protection.
 */
export function isGeminiOverloadError(
  error: unknown,
  signal?: AbortSignal,
): boolean {
  if (isAbortLikeError(error, signal)) return false;

  const extracted = extractProviderError(error);
  const statusCode = extracted.statusCode;

  if (statusCode === 503) return true;

  // Never misclassify explicit non-503 client / auth / rate-limit errors as 503 overload
  if (
    statusCode === 400 ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404 ||
    statusCode === 429
  ) {
    return false;
  }

  if (extracted.providerStatus?.toUpperCase() === "UNAVAILABLE") {
    return true;
  }

  const combinedLower = [
    extracted.providerStatus ?? "",
    extracted.providerMessage ?? "",
    extracted.rawMessage,
  ]
    .join(" ")
    .toLowerCase();

  return (
    combinedLower.includes("unavailable") ||
    combinedLower.includes("overloaded") ||
    combinedLower.includes("high demand") ||
    /\b503\b/.test(combinedLower)
  );
}

/**
 * Identifies `404` / `NOT_FOUND` model availability errors so a fallback model
 * failure after a primary `503` can gracefully preserve the `503` overload state.
 */
export function isGeminiModelNotFoundError(error: unknown): boolean {
  const extracted = extractProviderError(error);
  if (extracted.statusCode === 404) return true;
  if (extracted.providerStatus?.toUpperCase() === "NOT_FOUND") return true;
  const combinedLower = [
    extracted.providerStatus ?? "",
    extracted.providerMessage ?? "",
    extracted.rawMessage,
  ]
    .join(" ")
    .toLowerCase();
  return (
    combinedLower.includes("is not found for api version") ||
    (combinedLower.includes("models/") && combinedLower.includes("not found"))
  );
}

/**
 * Returns true only when a BYOK caller explicitly locked a custom model via
 * `x-gemini-model`. Free Trial callers can never lock custom models.
 */
export function hasExplicitByokModelLock(params: {
  isByok: boolean;
  headerModel?: string | null;
}): boolean {
  if (!params.isByok) return false;
  const trimmed = params.headerModel?.trim();
  return Boolean(trimmed && SAFE_MODEL_ID_PATTERN.test(trimmed));
}

/**
 * Selects a stable fallback Gemini model when the primary model returns `503`
 * overload:
 * - Respects explicit BYOK `x-gemini-model` pins (returns `null`).
 * - Picks the first fallback candidate (`gemini-2.5-flash-lite`, then
 *   `gemini-2.5-flash`) that differs from `primaryModelId`.
 */
export function resolveGeminiFallbackModelId(params: {
  primaryModelId: string;
  isByok: boolean;
  headerModel?: string | null;
}): string | null {
  if (hasExplicitByokModelLock(params)) {
    return null;
  }

  const normalizedPrimary = params.primaryModelId.trim().toLowerCase();
  for (const candidate of GEMINI_FALLBACK_MODELS) {
    if (candidate.toLowerCase() !== normalizedPrimary) {
      return candidate;
    }
  }
  return null;
}

/**
 * Builds model-compatible `@ai-sdk/google` provider options:
 * - Gemini 3.x models use `thinkingLevel: "minimal"` (never `thinkingBudget: 0`).
 * - Gemini 2.5 Flash / Flash-Lite use `thinkingBudget: 0` (2.5 Flash-Lite rejects `thinkingLevel`).
 * - Other models (e.g. BYOK `gemini-2.5-pro`) omit `thinkingConfig` for safety.
 */
export function buildGeminiProviderOptions(
  modelId: string,
): GoogleLanguageModelOptions {
  const normalized = modelId.trim().toLowerCase();

  if (normalized.startsWith("gemini-3")) {
    return {
      structuredOutputs: true,
      thinkingConfig: {
        thinkingLevel: "minimal",
      },
    };
  }

  if (
    normalized.startsWith("gemini-2.5-flash-lite") ||
    normalized === "gemini-2.5-flash" ||
    normalized.startsWith("gemini-2.5-flash-")
  ) {
    return {
      structuredOutputs: true,
      thinkingConfig: {
        thinkingBudget: 0,
      },
    };
  }

  return {
    structuredOutputs: true,
  };
}

export interface GeminiAttemptStep {
  attemptIndex: number;
  modelId: string;
  delayBeforeMs: number;
  isFallback: boolean;
}

/**
 * Builds the deterministic 503 resilience attempt plan:
 * 1. Primary model immediately
 * 2. Primary model retry once after `800ms`
 * 3. Stable fallback model immediately (when eligible)
 */
export function buildGeminiAttemptPlan(params: {
  primaryModelId: string;
  fallbackModelId: string | null;
  retryDelayMs?: number;
}): GeminiAttemptStep[] {
  const retryDelayMs = params.retryDelayMs ?? GEMINI_OVERLOAD_RETRY_DELAY_MS;
  const plan: GeminiAttemptStep[] = [
    {
      attemptIndex: 0,
      modelId: params.primaryModelId,
      delayBeforeMs: 0,
      isFallback: false,
    },
    {
      attemptIndex: 1,
      modelId: params.primaryModelId,
      delayBeforeMs: retryDelayMs,
      isFallback: false,
    },
  ];

  if (
    params.fallbackModelId &&
    params.fallbackModelId.trim().toLowerCase() !==
      params.primaryModelId.trim().toLowerCase()
  ) {
    plan.push({
      attemptIndex: 2,
      modelId: params.fallbackModelId,
      delayBeforeMs: 0,
      isFallback: true,
    });
  }

  return plan;
}

export function sleepWithAbort(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface RunWithGeminiResilienceParams<T> {
  primaryModelId: string;
  fallbackModelId: string | null;
  signal?: AbortSignal;
  retryDelayMs?: number;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  execute: (step: GeminiAttemptStep) => Promise<T>;
}

/**
 * Executes a non-streaming Gemini request (such as `/api/ocr`) with 1 retry
 * after `800ms` followed by an automatic fallback model switch on transient
 * `503` / `UNAVAILABLE` errors.
 */
export async function runWithGeminiOverloadResilience<T>(
  params: RunWithGeminiResilienceParams<T>,
): Promise<T> {
  const plan = buildGeminiAttemptPlan({
    primaryModelId: params.primaryModelId,
    fallbackModelId: params.fallbackModelId,
    retryDelayMs: params.retryDelayMs,
  });
  const sleep = params.sleepImpl ?? sleepWithAbort;
  let lastOverloadError: unknown = null;

  for (let i = 0; i < plan.length; i += 1) {
    const step = plan[i]!;
    if (params.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (step.delayBeforeMs > 0) {
      await sleep(step.delayBeforeMs, params.signal);
    }

    try {
      return await params.execute(step);
    } catch (error) {
      if (isAbortLikeError(error, params.signal)) {
        throw error;
      }

      const isOverload = isGeminiOverloadError(error, params.signal);
      if (isOverload) {
        lastOverloadError = error;
        if (i < plan.length - 1) {
          continue;
        }
        throw error;
      }

      // If the fallback model itself returns 404 after primary 503, preserve the 503 overload error
      if (
        step.isFallback &&
        lastOverloadError !== null &&
        isGeminiModelNotFoundError(error)
      ) {
        throw lastOverloadError;
      }

      throw error;
    }
  }

  throw lastOverloadError ?? new Error(GEMINI_OVERLOAD_MESSAGE_VI);
}
