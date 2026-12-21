import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as analyzePost } from "@/app/api/analyze/route";
import { GET as quotaGet } from "@/app/api/quota/route";
import {
  AtlasSynthesisError,
  streamAtlasAnalysis,
} from "@/lib/ai/client-stream";
import {
  consumeFreeTrialQuota,
  extractClientIp,
  FREE_TRIAL_DAILY_EXPAND_LIMIT,
  FREE_TRIAL_DAILY_GENERATE_LIMIT,
  FREE_TRIAL_MAX_UNITS,
  getFreeTrialQuota,
  resetInMemoryRateLimitStore,
} from "@/lib/ai/rate-limit";
import { freeTrialQuotaSchema } from "@/lib/ai/schemas";

const ENV_KEYS = [
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "FREE_TRIAL_DAILY_GENERATE_LIMIT",
  "FREE_TRIAL_DAILY_EXPAND_LIMIT",
  "FREE_TRIAL_MAX_UNITS",
] as const;

type EnvSnapshot = Record<(typeof ENV_KEYS)[number], string | undefined>;

function captureEnv(): EnvSnapshot {
  return {
    GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    FREE_TRIAL_DAILY_GENERATE_LIMIT: process.env.FREE_TRIAL_DAILY_GENERATE_LIMIT,
    FREE_TRIAL_DAILY_EXPAND_LIMIT: process.env.FREE_TRIAL_DAILY_EXPAND_LIMIT,
    FREE_TRIAL_MAX_UNITS: process.env.FREE_TRIAL_MAX_UNITS,
  };
}

function restoreEnv(snapshot: EnvSnapshot): void {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = snapshot[key];
    }
  }
}

function makeSampleUnits(count: number): Array<{ unitIndex: number; text: string }> {
  return Array.from({ length: count }, (_, idx) => ({
    unitIndex: idx + 1,
    text: `UNIT_MARKER_${idx + 1}: Nội dung mẫu của trang số ${idx + 1} để kiểm thử MindAtlas.`,
  }));
}

function makeAnalyzeRequest(options: {
  ip?: string;
  byokKey?: string;
  mode?: "initial" | "expand";
  unitCount?: number;
}): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.ip) {
    headers["x-forwarded-for"] = `${options.ip}, 10.0.0.1`;
  }
  if (options.byokKey) {
    headers["x-gemini-api-key"] = options.byokKey;
  }

  const mode = options.mode ?? "initial";
  const units = makeSampleUnits(options.unitCount ?? 1);

  return new Request("http://localhost:3000/api/analyze", {
    method: "POST",
    headers,
    body: JSON.stringify({
      documentId: "doc_quota_test",
      documentTitle: "Tài liệu kiểm thử Free Trial",
      format: "pdf",
      mode,
      language: "vi",
      units,
      ...(mode === "expand"
        ? {
            focusNode: {
              nodeId: "sec_1",
              title: "Chương 1",
              summary: "Tóm tắt chương 1",
              unitRange: [1, 1],
            },
          }
        : {}),
    }),
  });
}

describe("v1.1 Public Free Trial — IP extraction & rate limiter", () => {
  let savedEnv: EnvSnapshot;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    savedEnv = captureEnv();
    originalFetch = globalThis.fetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.FREE_TRIAL_DAILY_GENERATE_LIMIT;
    delete process.env.FREE_TRIAL_DAILY_EXPAND_LIMIT;
    delete process.env.FREE_TRIAL_MAX_UNITS;
    resetInMemoryRateLimitStore();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
    resetInMemoryRateLimitStore();
  });

  it("exposes expected default quota constants", () => {
    expect(FREE_TRIAL_DAILY_GENERATE_LIMIT).toBe(3);
    expect(FREE_TRIAL_DAILY_EXPAND_LIMIT).toBe(5);
    expect(FREE_TRIAL_MAX_UNITS).toBe(20);
  });

  it("extracts client IP safely from x-forwarded-for, x-real-ip, and falls back to 'unknown'", () => {
    const forwardedReq = new Request("http://localhost:3000/api/quota", {
      headers: {
        "x-forwarded-for": " 203.0.113.42, 10.0.0.1, 198.51.100.7 ",
        "x-real-ip": "198.51.100.99",
      },
    });
    expect(extractClientIp(forwardedReq)).toBe("203.0.113.42");

    const realIpReq = new Request("http://localhost:3000/api/quota", {
      headers: {
        "x-forwarded-for": "   ",
        "x-real-ip": " 198.51.100.99 ",
      },
    });
    expect(extractClientIp(realIpReq)).toBe("198.51.100.99");

    const ipv6Req = new Request("http://localhost:3000/api/quota", {
      headers: {
        "x-forwarded-for": "2001:db8:85a3::8a2e:370:7334, 10.0.0.2",
      },
    });
    expect(extractClientIp(ipv6Req)).toBe("2001:db8:85a3::8a2e:370:7334");

    const noHeaderReq = new Request("http://localhost:3000/api/quota");
    expect(extractClientIp(noHeaderReq)).toBe("unknown");
  });

  it("enforces in-memory daily limits: blocks 4th initial request and 6th expand request, read-only getFreeTrialQuota, and rolls over on new UTC day", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    const ip = "203.0.113.10";
    let currentTime = new Date("2026-12-21T10:00:00.000Z");
    const clock = () => currentTime;

    // Read-only quota check does not decrement counts
    const q0 = await getFreeTrialQuota(ip, { now: clock });
    const q0Again = await getFreeTrialQuota(ip, { now: clock });
    expect(q0).toEqual({
      freeTrialEnabled: true,
      remainingGenerate: 3,
      limitGenerate: 3,
      remainingExpand: 5,
      limitExpand: 5,
      remainingOcrPages: 10,
      limitOcrPages: 10,
      maxFreeUnits: 20,
      resetAt: "2026-12-22T00:00:00.000Z",
    });
    expect(q0Again).toEqual(q0);

    // Consume 3 initial requests -> allowed, remaining 2 -> 1 -> 0
    const g1 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const g2 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const g3 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    expect(g1).toMatchObject({ allowed: true, remaining: 2, limit: 3, backend: "memory" });
    expect(g2).toMatchObject({ allowed: true, remaining: 1, limit: 3, backend: "memory" });
    expect(g3).toMatchObject({ allowed: true, remaining: 0, limit: 3, backend: "memory" });

    // 4th initial request MUST be blocked
    const g4 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    expect(g4).toMatchObject({
      allowed: false,
      remaining: 0,
      limit: 3,
      resetAt: "2026-12-22T00:00:00.000Z",
    });

    // Expand quota is independent: 5 requests allowed, 6th blocked
    for (let i = 1; i <= 5; i += 1) {
      const e = await consumeFreeTrialQuota(ip, "expand", { now: clock });
      expect(e.allowed).toBe(true);
      expect(e.remaining).toBe(5 - i);
    }
    const e6 = await consumeFreeTrialQuota(ip, "expand", { now: clock });
    expect(e6.allowed).toBe(false);
    expect(e6.remaining).toBe(0);

    // Different IP still has full quota
    const otherIpQuota = await getFreeTrialQuota("198.51.100.55", { now: clock });
    expect(otherIpQuota.remainingGenerate).toBe(3);
    expect(otherIpQuota.remainingExpand).toBe(5);

    // Next UTC day cleans old keys and restores full quota
    currentTime = new Date("2026-12-22T00:01:00.000Z");
    const nextDayQuota = await getFreeTrialQuota(ip, { now: clock });
    expect(nextDayQuota.remainingGenerate).toBe(3);
    expect(nextDayQuota.remainingExpand).toBe(5);
    expect(nextDayQuota.resetAt).toBe("2026-12-23T00:00:00.000Z");

    const nextDayConsume = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    expect(nextDayConsume.allowed).toBe(true);
    expect(nextDayConsume.remaining).toBe(2);
  });

  it("uses Upstash Redis REST pipeline (INCR + EXPIRE 86400 and GET) when Upstash env vars are configured", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.upstash.io/";
    process.env.UPSTASH_REDIS_REST_TOKEN = "upstash_secret_token_test";

    const redisStore = new Map<string, number>();
    const redisTtls = new Map<string, number>();
    const recordedCalls: Array<{
      url: string;
      authHeader: string | null;
      commands: unknown[][];
    }> = [];

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const commands = JSON.parse(String(init?.body)) as unknown[][];
      recordedCalls.push({
        url,
        authHeader: headers.get("authorization"),
        commands,
      });

      const results = commands.map((cmd) => {
        const op = String(cmd[0]).toUpperCase();
        const key = String(cmd[1]);
        if (op === "INCR") {
          const next = (redisStore.get(key) ?? 0) + 1;
          redisStore.set(key, next);
          return { result: next };
        }
        if (op === "EXPIRE") {
          redisTtls.set(key, Number(cmd[2]));
          return { result: 1 };
        }
        if (op === "GET") {
          const val = redisStore.get(key);
          return { result: val === undefined ? null : String(val) };
        }
        return { result: null };
      });

      return new Response(JSON.stringify(results), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    globalThis.fetch = mockFetch;
    const clock = () => new Date("2026-12-21T12:00:00.000Z");
    const ip = "203.0.113.77";
    const expectedKey = "mindatlas:rl:203.0.113.77:initial:2026-12-21";

    const r1 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const r2 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const r3 = await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const r4 = await consumeFreeTrialQuota(ip, "initial", { now: clock });

    expect(r1).toMatchObject({ allowed: true, remaining: 2, backend: "upstash" });
    expect(r2).toMatchObject({ allowed: true, remaining: 1, backend: "upstash" });
    expect(r3).toMatchObject({ allowed: true, remaining: 0, backend: "upstash" });
    expect(r4).toMatchObject({ allowed: false, remaining: 0, backend: "upstash" });

    expect(recordedCalls[0]?.url).toBe("https://mock-upstash.upstash.io/pipeline");
    expect(recordedCalls[0]?.authHeader).toBe("Bearer upstash_secret_token_test");
    expect(recordedCalls[0]?.commands).toEqual([
      ["INCR", expectedKey],
      ["EXPIRE", expectedKey, 86400],
    ]);
    expect(redisTtls.get(expectedKey)).toBe(86400);

    // Verify read-only GET pipeline via getFreeTrialQuota
    const snapshot = await getFreeTrialQuota(ip, { now: clock });
    expect(snapshot.remainingGenerate).toBe(0);
    expect(snapshot.remainingExpand).toBe(5);
    const lastCall = recordedCalls[recordedCalls.length - 1];
    expect(lastCall?.commands).toEqual([
      ["GET", "mindatlas:rl:203.0.113.77:initial:2026-12-21"],
      ["GET", "mindatlas:rl:203.0.113.77:expand:2026-12-21"],
      ["GET", "mindatlas:rl:203.0.113.77:ocr:2026-12-21"],
    ]);
  });

  it("GET /api/quota reflects server key availability and remaining quota without mutating counters", async () => {
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const disabledRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": "203.0.113.88" },
      }),
    );
    expect(disabledRes.status).toBe(200);
    expect(disabledRes.headers.get("cache-control")).toContain("no-store");
    const disabledBody = freeTrialQuotaSchema.parse(await disabledRes.json());
    expect(disabledBody.freeTrialEnabled).toBe(false);

    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    await consumeFreeTrialQuota("203.0.113.88", "initial");

    const enabledRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": "203.0.113.88" },
      }),
    );
    expect(enabledRes.status).toBe(200);
    const enabledBody = freeTrialQuotaSchema.parse(await enabledRes.json());
    expect(enabledBody.freeTrialEnabled).toBe(true);
    expect(enabledBody.remainingGenerate).toBe(2);
    expect(enabledBody.limitGenerate).toBe(3);
    expect(enabledBody.remainingExpand).toBe(5);
    expect(enabledBody.limitExpand).toBe(5);
    expect(enabledBody.maxFreeUnits).toBe(20);
  });

  it("POST /api/analyze returns 429 FREE_QUOTA_EXCEEDED after daily trial limit, silently trims >20 units in trial mode, and bypasses both limits for BYOK requests", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    const ip = "203.0.113.200";
    const capturedPrompts: string[] = [];
    const capturedApiKeys: Array<string | null> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedApiKeys.push(headers.get("x-goog-api-key"));
      capturedPrompts.push(String(init?.body ?? ""));
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "Mock upstream termination after prompt inspection",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    // Trial request #1 with 25 units -> allowed, trimmed to 20 units, header X-MindAtlas-Quota-Remaining = 2
    const res1 = await analyzePost(makeAnalyzeRequest({ ip, unitCount: 25 }));
    expect(res1.status).toBe(200);
    expect(res1.headers.get("X-MindAtlas-Quota-Remaining")).toBe("2");
    await res1.text(); // drain stream so fetch executes completely

    expect(capturedApiKeys[0]).toBe("AIzaSyServerFreeTrialTestKey");
    expect(capturedPrompts[0]).toContain("UNIT_MARKER_20:");
    expect(capturedPrompts[0]).not.toContain("UNIT_MARKER_21:");
    expect(capturedPrompts[0]).not.toContain("UNIT_MARKER_25:");

    // Trial requests #2 and #3 -> allowed, remaining 1 and 0
    const res2 = await analyzePost(makeAnalyzeRequest({ ip, unitCount: 2 }));
    expect(res2.status).toBe(200);
    expect(res2.headers.get("X-MindAtlas-Quota-Remaining")).toBe("1");
    await res2.text();

    const res3 = await analyzePost(makeAnalyzeRequest({ ip, unitCount: 2 }));
    expect(res3.status).toBe(200);
    expect(res3.headers.get("X-MindAtlas-Quota-Remaining")).toBe("0");
    await res3.text();

    // Trial request #4 -> MUST fail fast with HTTP 429 FREE_QUOTA_EXCEEDED
    const res4 = await analyzePost(makeAnalyzeRequest({ ip, unitCount: 2 }));
    expect(res4.status).toBe(429);
    expect(res4.headers.get("X-MindAtlas-Quota-Remaining")).toBe("0");
    const errBody = (await res4.json()) as {
      type: string;
      code: string;
      status: number;
      message: string;
      resetAt?: string;
    };
    expect(errBody.type).toBe("error");
    expect(errBody.code).toBe("FREE_QUOTA_EXCEEDED");
    expect(errBody.status).toBe(429);
    expect(errBody.resetAt).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
    expect(errBody.message.toLowerCase()).toContain("byok");

    // BYOK request from the EXACT SAME exhausted IP with 25 units -> MUST pass AND keep all 25 units!
    const byokKey = "AQ.UserPersonalByokKey_998877";
    const byokRes = await analyzePost(
      makeAnalyzeRequest({ ip, byokKey, unitCount: 25 }),
    );
    expect(byokRes.status).toBe(200);
    expect(byokRes.headers.get("X-MindAtlas-Quota-Remaining")).toBeNull();
    await byokRes.text();

    const lastIdx = capturedPrompts.length - 1;
    expect(capturedApiKeys[lastIdx]).toBe(byokKey);
    expect(capturedPrompts[lastIdx]).toContain("UNIT_MARKER_25:");
  });

  it("supports env quota overrides, blocks 6th expand request on POST /api/analyze, and parses FREE_QUOTA_EXCEEDED + X-MindAtlas-Quota-Remaining in streamAtlasAnalysis", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    process.env.FREE_TRIAL_DAILY_GENERATE_LIMIT = "2";
    process.env.FREE_TRIAL_DAILY_EXPAND_LIMIT = "4";
    process.env.FREE_TRIAL_MAX_UNITS = "10";

    const overrideQuota = await getFreeTrialQuota("198.51.100.12");
    expect(overrideQuota.limitGenerate).toBe(2);
    expect(overrideQuota.limitExpand).toBe(4);
    expect(overrideQuota.maxFreeUnits).toBe(10);

    // Reset back to default expand limit (5) and test POST /api/analyze expand blocking on 6th call
    delete process.env.FREE_TRIAL_DAILY_GENERATE_LIMIT;
    delete process.env.FREE_TRIAL_DAILY_EXPAND_LIMIT;
    delete process.env.FREE_TRIAL_MAX_UNITS;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: { code: 400, status: "INVALID_ARGUMENT", message: "mock end" },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const expandIp = "203.0.113.211";
    for (let i = 1; i <= 5; i += 1) {
      const r = await analyzePost(makeAnalyzeRequest({ ip: expandIp, mode: "expand" }));
      expect(r.status).toBe(200);
      expect(r.headers.get("X-MindAtlas-Quota-Remaining")).toBe(String(5 - i));
      await r.text();
    }
    const r6 = await analyzePost(makeAnalyzeRequest({ ip: expandIp, mode: "expand" }));
    expect(r6.status).toBe(429);
    const r6Body = (await r6.json()) as { code: string; resetAt?: string };
    expect(r6Body.code).toBe("FREE_QUOTA_EXCEEDED");
    expect(r6Body.resetAt).toBeTruthy();

    // Verify client-stream parses 429 FREE_QUOTA_EXCEEDED with resetAt
    const quota429Fetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          type: "error",
          code: "FREE_QUOTA_EXCEEDED",
          status: 429,
          resetAt: "2026-12-22T00:00:00.000Z",
          message: "Hết lượt dùng thử hôm nay.",
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "X-MindAtlas-Quota-Remaining": "0",
          },
        },
      )) as typeof fetch;

    await expect(
      streamAtlasAnalysis({
        payload: {
          documentId: "doc_1",
          documentTitle: "Test",
          format: "pdf",
          mode: "initial",
          language: "vi",
          outline: [],
          units: [{ unitIndex: 1, text: "Test text" }],
        },
        apiKey: null,
        fetchImpl: quota429Fetch,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AtlasSynthesisError &&
        err.code === "FREE_QUOTA_EXCEEDED" &&
        err.status === 429 &&
        err.resetAt === "2026-12-22T00:00:00.000Z"
      );
    });

    // Verify client-stream parses X-MindAtlas-Quota-Remaining header on 200 NDJSON
    const completeLine =
      JSON.stringify({
        type: "complete",
        elapsedMs: 120,
        data: {
          documentLanguage: "vi",
          nodes: [
            {
              id: "root_0",
              parentId: null,
              kind: "root",
              title: "Root",
              summary: "Summary",
              keyPoints: ["Point"],
              unitIndex: 1,
              unitEndIndex: 1,
              verbatimQuote: "Test text",
              tags: ["test"],
            },
          ],
          edges: [],
        },
      }) + "\n";

    const okTrialFetch: typeof fetch = (async () =>
      new Response(completeLine, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "X-MindAtlas-Quota-Remaining": "2",
        },
      })) as typeof fetch;

    const okResult = await streamAtlasAnalysis({
      payload: {
        documentId: "doc_1",
        documentTitle: "Test",
        format: "pdf",
        mode: "initial",
        language: "vi",
        outline: [],
        units: [{ unitIndex: 1, text: "Test text" }],
      },
      apiKey: null,
      fetchImpl: okTrialFetch,
    });
    expect(okResult.quotaRemaining).toBe(2);
  });
});
