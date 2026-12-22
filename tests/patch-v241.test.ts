import { APICallError, NoOutputGeneratedError, RetryError } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as analyzePost } from "@/app/api/analyze/route";
import { POST as ocrPost } from "@/app/api/ocr/route";
import { GET as quotaGet } from "@/app/api/quota/route";
import { parseNdjsonByteStream } from "@/lib/ai/client-stream";
import {
  buildGeminiAttemptPlan,
  buildGeminiProviderOptions,
  GEMINI_FALLBACK_MODELS,
  GEMINI_OVERLOAD_MESSAGE_VI,
  GEMINI_OVERLOAD_RETRY_DELAY_MS,
  hasExplicitByokModelLock,
  isGeminiOverloadError,
  resolveGeminiFallbackModelId,
} from "@/lib/ai/gemini-resilience";
import {
  createResilientAtlasNdjsonStream,
  sanitizeAnalyzeError,
} from "@/lib/ai/ndjson-stream";
import {
  consumeFreeTrialOcrQuota,
  consumeFreeTrialQuota,
  getFreeTrialQuota,
  refundFreeTrialOcrQuota,
  refundFreeTrialQuota,
  resetInMemoryRateLimitStore,
} from "@/lib/ai/rate-limit";
import {
  DEFAULT_GEMINI_MODEL_ID,
  freeTrialQuotaSchema,
  type AtlasSynthesisBatch,
  type NdjsonEvent,
  type PartialAtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import {
  getNoticeAutoDismissMs,
  TOAST_ALERT_DURATION_MS,
  TOAST_INFO_DURATION_MS,
} from "@/lib/ui/toast";

const SAMPLE_BATCH: AtlasSynthesisBatch = {
  documentLanguage: "vi",
  nodes: [
    {
      id: "root_0",
      parentId: null,
      kind: "root",
      title: "Tổng quan hệ thống",
      summary: "Tóm tắt cốt lõi của tài liệu thử nghiệm.",
      keyPoints: ["Điểm chính 1"],
      unitIndex: 1,
      unitEndIndex: 1,
      verbatimQuote: "Đoạn trích dẫn nguyên văn kiểm tra độ tin cậy.",
      tags: ["core"],
    },
  ],
  edges: [],
};

async function readNdjsonEvents(
  stream: ReadableStream<Uint8Array>,
): Promise<NdjsonEvent[]> {
  const events: NdjsonEvent[] = [];
  await parseNdjsonByteStream(stream, {
    onPartial: (ev) => events.push(ev),
    onComplete: (ev) => events.push(ev),
    onError: (ev) => events.push(ev),
  });
  return events;
}

function make503Response(message = "The model is overloaded. Please try again later."): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 503,
        status: "UNAVAILABLE",
        message,
      },
    }),
    { status: 503, headers: { "Content-Type": "application/json" } },
  );
}

function makeMockGeminiOcrSuccessResponse(text: string): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: "model",
            parts: [
              {
                text: JSON.stringify({
                  blocks: [{ text, box_2d: [100, 100, 200, 800] }],
                }),
              },
            ],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 40,
        candidatesTokenCount: 20,
        totalTokenCount: 60,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("v2.4.1 — Toast auto-dismiss duration helper", () => {
  it("returns 1100ms for info/success and 2500ms for warning/error notices", () => {
    expect(TOAST_INFO_DURATION_MS).toBe(1100);
    expect(TOAST_ALERT_DURATION_MS).toBe(2500);

    expect(getNoticeAutoDismissMs("info")).toBe(1100);
    expect(getNoticeAutoDismissMs("success")).toBe(1100);
    expect(getNoticeAutoDismissMs("warning")).toBe(2500);
    expect(getNoticeAutoDismissMs("error")).toBe(2500);
  });
});

describe("v2.4.1 — Gemini 503 overload detection, fallback selection & provider options", () => {
  it("detects 503 / UNAVAILABLE / overloaded / high demand errors and excludes non-503 errors", () => {
    const err503Api = new APICallError({
      message: "Service Unavailable",
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent",
      requestBodyValues: {},
      statusCode: 503,
      responseBody: JSON.stringify({
        error: {
          code: 503,
          status: "UNAVAILABLE",
          message: "This model is currently experiencing high demand.",
        },
      }),
      isRetryable: true,
    });
    expect(isGeminiOverloadError(err503Api)).toBe(true);

    const wrapped503 = new RetryError({
      message: "Failed after 2 attempts",
      reason: "maxRetriesExceeded",
      errors: [err503Api],
    });
    expect(isGeminiOverloadError(wrapped503)).toBe(true);

    expect(isGeminiOverloadError(new Error("UNAVAILABLE: model overloaded"))).toBe(true);
    expect(isGeminiOverloadError(new Error("Currently experiencing high demand"))).toBe(true);
    expect(isGeminiOverloadError(new Error("HTTP 503 backend failure"))).toBe(true);

    // Non-503 errors must NOT be classified as 503 overload
    expect(
      isGeminiOverloadError(
        Object.assign(new Error("RESOURCE_EXHAUSTED: quota exceeded"), { statusCode: 429 }),
      ),
    ).toBe(false);
    expect(
      isGeminiOverloadError(
        Object.assign(new Error("INVALID_ARGUMENT"), { statusCode: 400 }),
      ),
    ).toBe(false);
    expect(
      isGeminiOverloadError(
        Object.assign(new Error("NOT_FOUND"), { statusCode: 404 }),
      ),
    ).toBe(false);
    expect(isGeminiOverloadError(new DOMException("Aborted", "AbortError"))).toBe(false);

    // Concise Vietnamese 503 message readable within 2.5s
    const sanitized = sanitizeAnalyzeError(err503Api);
    expect(sanitized.code).toBe("MODEL_ERROR");
    expect(sanitized.status).toBe(503);
    expect(sanitized.message).toBe(GEMINI_OVERLOAD_MESSAGE_VI);
    expect(sanitized.message).toBe(
      "Gemini đang quá tải tạm thời. Vui lòng thử lại sau vài giây (chưa trừ lượt).",
    );
  });

  it("selects stable fallback model unless BYOK explicitly locked a custom model", () => {
    expect(GEMINI_FALLBACK_MODELS).toEqual([
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
    ]);
    expect(GEMINI_OVERLOAD_RETRY_DELAY_MS).toBe(800);

    // Default model (Free Trial or BYOK without header lock) -> gemini-2.5-flash-lite
    expect(
      resolveGeminiFallbackModelId({
        primaryModelId: DEFAULT_GEMINI_MODEL_ID,
        isByok: false,
      }),
    ).toBe("gemini-2.5-flash-lite");

    expect(
      resolveGeminiFallbackModelId({
        primaryModelId: DEFAULT_GEMINI_MODEL_ID,
        isByok: true,
        headerModel: null,
      }),
    ).toBe("gemini-2.5-flash-lite");

    // If primary is already gemini-2.5-flash-lite -> switches to gemini-2.5-flash
    expect(
      resolveGeminiFallbackModelId({
        primaryModelId: "gemini-2.5-flash-lite",
        isByok: false,
      }),
    ).toBe("gemini-2.5-flash");

    // Free Trial spoofed x-gemini-model header does NOT lock model
    expect(
      hasExplicitByokModelLock({
        isByok: false,
        headerModel: "gemini-2.5-pro",
      }),
    ).toBe(false);
    expect(
      resolveGeminiFallbackModelId({
        primaryModelId: DEFAULT_GEMINI_MODEL_ID,
        isByok: false,
        headerModel: "gemini-2.5-pro",
      }),
    ).toBe("gemini-2.5-flash-lite");

    // BYOK explicit x-gemini-model header locks the model (no silent fallback)
    expect(
      hasExplicitByokModelLock({
        isByok: true,
        headerModel: "gemini-2.5-pro",
      }),
    ).toBe(true);
    expect(
      resolveGeminiFallbackModelId({
        primaryModelId: "gemini-2.5-pro",
        isByok: true,
        headerModel: "gemini-2.5-pro",
      }),
    ).toBeNull();

    // Attempt plan structure: primary -> 800ms retry primary -> fallback
    expect(
      buildGeminiAttemptPlan({
        primaryModelId: "gemini-3.5-flash-lite",
        fallbackModelId: "gemini-2.5-flash-lite",
      }),
    ).toEqual([
      { attemptIndex: 0, modelId: "gemini-3.5-flash-lite", delayBeforeMs: 0, isFallback: false },
      { attemptIndex: 1, modelId: "gemini-3.5-flash-lite", delayBeforeMs: 800, isFallback: false },
      { attemptIndex: 2, modelId: "gemini-2.5-flash-lite", delayBeforeMs: 0, isFallback: true },
    ]);

    // Provider options per model family (avoid sending thinkingLevel to 2.5-flash-lite)
    expect(buildGeminiProviderOptions("gemini-3.5-flash-lite")).toEqual({
      structuredOutputs: true,
      thinkingConfig: { thinkingLevel: "minimal" },
    });
    expect(buildGeminiProviderOptions("gemini-2.5-flash-lite")).toEqual({
      structuredOutputs: true,
      thinkingConfig: { thinkingBudget: 0 },
    });
    expect(buildGeminiProviderOptions("gemini-2.5-pro")).toEqual({
      structuredOutputs: true,
    });
  });
});

describe("v2.4.1 — Resilient NDJSON stream & Free Trial quota refund on 503", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetInMemoryRateLimitStore();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.GEMINI_MODEL_ID;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    resetInMemoryRateLimitStore();
    vi.restoreAllMocks();
  });

  it("retries primary after 800ms then falls back cleanly before first chunk in createResilientAtlasNdjsonStream", async () => {
    const attemptedModels: string[] = [];
    const sleepCalls: number[] = [];
    let exhaustedCalled = 0;

    async function* emptyStream(): AsyncGenerator<PartialAtlasSynthesisBatch> {
      // Simulates ai@7 streamText ending with 0 partial items on provider error
    }

    async function* successStream(): AsyncGenerator<PartialAtlasSynthesisBatch> {
      yield { nodes: [SAMPLE_BATCH.nodes[0]] };
    }

    const stream = createResilientAtlasNdjsonStream(
      (step) => {
        attemptedModels.push(step.modelId);
        if (step.attemptIndex < 2) {
          const overloadErr = new APICallError({
            message: "Overloaded",
            url: "https://generativelanguage.googleapis.com",
            requestBodyValues: {},
            statusCode: 503,
            responseBody: JSON.stringify({
              error: { code: 503, status: "UNAVAILABLE", message: "high demand" },
            }),
            isRetryable: true,
          });
          return {
            partialOutputStream: emptyStream(),
            output: Promise.reject(
              new NoOutputGeneratedError({ message: "No output generated." }),
            ),
            getStreamError: () => overloadErr,
          };
        }

        return {
          partialOutputStream: successStream(),
          output: Promise.resolve(SAMPLE_BATCH),
        };
      },
      {
        primaryModelId: "gemini-3.5-flash-lite",
        fallbackModelId: "gemini-2.5-flash-lite",
        sleepImpl: async (ms) => {
          sleepCalls.push(ms);
        },
        onOverloadExhausted: () => {
          exhaustedCalled += 1;
        },
      },
    );

    const events = await readNdjsonEvents(stream);
    expect(attemptedModels).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash-lite",
    ]);
    expect(sleepCalls).toEqual([800]);
    expect(exhaustedCalled).toBe(0);
    expect(events.some((e) => e.type === "complete")).toBe(true);
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("refunds Free Trial quota on memory and Upstash backends without dropping below zero", async () => {
    const clock = () => new Date("2026-12-22T08:00:00.000Z");
    const ip = "203.0.113.41";

    await consumeFreeTrialQuota(ip, "initial", { now: clock });
    const afterConsume = await getFreeTrialQuota(ip, { now: clock });
    expect(afterConsume.remainingGenerate).toBe(2);

    const refund1 = await refundFreeTrialQuota(ip, "initial", { now: clock });
    expect(refund1).toMatchObject({ refunded: true, used: 0, remaining: 3, backend: "memory" });

    // Refunding again stays clamped at 0 used / 3 remaining
    const refund2 = await refundFreeTrialQuota(ip, "initial", { now: clock });
    expect(refund2).toMatchObject({ refunded: false, used: 0, remaining: 3, backend: "memory" });

    // OCR page refund
    await consumeFreeTrialOcrQuota(ip, 3, { now: clock });
    expect((await getFreeTrialQuota(ip, { now: clock })).remainingOcrPages).toBe(7);
    const ocrRefund = await refundFreeTrialOcrQuota(ip, 3, { now: clock });
    expect(ocrRefund).toMatchObject({ refunded: true, used: 0, remaining: 10, backend: "memory" });
  });

  it("POST /api/analyze retries primary + falls back on 503 and refunds Free Trial turn when all attempts fail", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrial503Test";
    const ip = "203.0.113.53";
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return make503Response();
    }) as typeof fetch;

    const req = new Request("http://localhost:3000/api/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({
        documentId: "doc_503",
        documentTitle: "Tài liệu 503",
        format: "pdf",
        mode: "initial",
        language: "vi",
        outline: [],
        units: [{ unitIndex: 1, text: "Nội dung kiểm thử lỗi 503 Gemini." }],
      }),
    });

    const res = await analyzePost(req);
    expect(res.status).toBe(200);
    const events = await readNdjsonEvents(res.body!);

    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[0]).toContain("/models/gemini-3.5-flash-lite:");
    expect(requestedUrls[1]).toContain("/models/gemini-3.5-flash-lite:");
    expect(requestedUrls[2]).toContain("/models/gemini-2.5-flash-lite:");

    const errEv = events.find((e) => e.type === "error");
    expect(errEv).toBeDefined();
    if (errEv?.type === "error") {
      expect(errEv.status).toBe(503);
      expect(errEv.code).toBe("MODEL_ERROR");
      expect(errEv.message).toBe(GEMINI_OVERLOAD_MESSAGE_VI);
    }

    // Free Trial generate quota MUST be refunded back to 3/3
    const quotaRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": ip },
      }),
    );
    const quota = freeTrialQuotaSchema.parse(await quotaRes.json());
    expect(quota.remainingGenerate).toBe(3);
  });

  it("POST /api/ocr recovers via fallback model on 503 and refunds Free Trial OCR pages when all attempts fail", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerOcr503Test";
    const ip = "203.0.113.54";
    const payload = {
      language: "vi",
      pages: [
        {
          unitIndex: 1,
          mimeType: "image/jpeg",
          dataBase64: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=",
        },
      ],
    };

    // Case 1: Primary 503 twice -> fallback gemini-2.5-flash-lite succeeds (consumes 1 OCR page)
    const fallbackUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fallbackUrls.push(url);
      if (url.includes("gemini-2.5-flash-lite")) {
        return makeMockGeminiOcrSuccessResponse("Văn bản OCR từ model dự phòng");
      }
      return make503Response();
    }) as typeof fetch;

    const okRes = await ocrPost(
      new Request("http://localhost:3000/api/ocr", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify(payload),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(fallbackUrls).toHaveLength(3);
    expect(fallbackUrls[0]).toContain("/models/gemini-3.5-flash-lite:");
    expect(fallbackUrls[1]).toContain("/models/gemini-3.5-flash-lite:");
    expect(fallbackUrls[2]).toContain("/models/gemini-2.5-flash-lite:");

    const quotaAfterSuccess = freeTrialQuotaSchema.parse(
      await (
        await quotaGet(
          new Request("http://localhost:3000/api/quota", {
            headers: { "x-forwarded-for": ip },
          }),
        )
      ).json(),
    );
    expect(quotaAfterSuccess.remainingOcrPages).toBe(9);

    // Case 2: All attempts 503 -> returns 503 Vietnamese message AND refunds the 1 OCR page (remains 9)
    globalThis.fetch = (async () => make503Response()) as typeof fetch;

    const failRes = await ocrPost(
      new Request("http://localhost:3000/api/ocr", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify(payload),
      }),
    );
    expect(failRes.status).toBe(503);
    expect(failRes.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("9");
    const failBody = (await failRes.json()) as { code: string; status: number; message: string };
    expect(failBody.code).toBe("MODEL_ERROR");
    expect(failBody.status).toBe(503);
    expect(failBody.message).toBe(GEMINI_OVERLOAD_MESSAGE_VI);

    const quotaAfterFail = freeTrialQuotaSchema.parse(
      await (
        await quotaGet(
          new Request("http://localhost:3000/api/quota", {
            headers: { "x-forwarded-for": ip },
          }),
        )
      ).json(),
    );
    expect(quotaAfterFail.remainingOcrPages).toBe(9);
  });
});
