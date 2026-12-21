import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { POST as ocrPost } from "@/app/api/ocr/route";
import { GET as quotaGet } from "@/app/api/quota/route";
import {
  convertOcrBlocksToSourceUnit,
  OCR_MAX_PAGES_PER_REQUEST,
  ocrPageResultSchema,
  ocrRequestSchema,
} from "@/lib/ai/ocr-schema";
import {
  consumeFreeTrialOcrQuota,
  FREE_TRIAL_DAILY_OCR_PAGES_LIMIT,
  getFreeTrialQuota,
  resetInMemoryRateLimitStore,
} from "@/lib/ai/rate-limit";
import { DEFAULT_GEMINI_MODEL_ID, freeTrialQuotaSchema } from "@/lib/ai/schemas";
import { alignQuoteToAnchors } from "@/lib/parsers/anchor-aligner";
import { computeOcrRenderScale } from "@/lib/parsers/pdf-ocr-client";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import {
  atlasDocumentSchema,
  documentUnitSchema,
  type DocumentUnit,
} from "@/types/atlas";

const SAMPLE_JPEG_BASE64 = Buffer.from(
  "mindatlas-fake-jpeg-payload-for-ocr-unit-test",
).toString("base64");

const ENV_KEYS = [
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GEMINI_MODEL_ID",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "FREE_TRIAL_DAILY_OCR_PAGES_LIMIT",
] as const;

type EnvSnapshot = Record<(typeof ENV_KEYS)[number], string | undefined>;

function captureEnv(): EnvSnapshot {
  return {
    GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    GEMINI_MODEL_ID: process.env.GEMINI_MODEL_ID,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    FREE_TRIAL_DAILY_OCR_PAGES_LIMIT: process.env.FREE_TRIAL_DAILY_OCR_PAGES_LIMIT,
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

function makeUnit(
  unitIndex: number,
  plainText: string,
  spanTexts?: string[],
  extra?: Partial<DocumentUnit>,
): DocumentUnit {
  const texts = spanTexts ?? (plainText.trim().length > 0 ? [plainText] : []);
  let cursor = 0;
  const spans = texts.map((text, idx) => {
    const start = cursor;
    cursor += text.length + 1;
    return {
      text,
      start,
      end: start + text.length,
      rect: {
        x: 0.08,
        y: Math.min(0.88, 0.1 + idx * 0.06),
        w: 0.8,
        h: 0.04,
      },
    };
  });

  return {
    unitIndex,
    aspectRatio: 595 / 842,
    plainText,
    spans,
    ...extra,
  };
}

function makeOcrRequest(options: {
  pageIndices: number[];
  ip?: string;
  byokKey?: string;
  modelHeader?: string;
  language?: "auto" | "vi" | "en";
  dataBase64?: string;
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
  if (options.modelHeader) {
    headers["x-gemini-model"] = options.modelHeader;
  }

  return new Request("http://localhost:3000/api/ocr", {
    method: "POST",
    headers,
    body: JSON.stringify({
      pages: options.pageIndices.map((unitIndex) => ({
        unitIndex,
        mimeType: "image/jpeg",
        dataBase64: options.dataBase64 ?? SAMPLE_JPEG_BASE64,
      })),
      language: options.language ?? "auto",
    }),
  });
}

function makeMockGeminiOcrResponse(
  blocks: Array<{ text: string; box_2d: number[] }>,
): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ text: JSON.stringify({ blocks }) }],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 256,
        candidatesTokenCount: 64,
        totalTokenCount: 320,
      },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("v1.4 — Scanned PDF detection (detectScannedUnits) & Dexie backward compatibility", () => {
  it("distinguishes digital-text pages from empty/noisy scanned pages and skips ocrProcessed units", () => {
    const units: DocumentUnit[] = [
      // Page 1: rich digital PDF page
      makeUnit(
        1,
        "Kiến trúc MindAtlas hỗ trợ liên kết trích dẫn chuẩn hóa 0..1 giữa bản đồ và nguồn.",
        [
          "Kiến trúc MindAtlas hỗ trợ",
          "liên kết trích dẫn chuẩn hóa 0..1",
          "giữa bản đồ và nguồn.",
        ],
      ),
      // Page 2: completely blank text layer (pure scanned image)
      makeUnit(2, "", []),
      // Page 3: noisy stray page number (< 25 chars and < 3 spans)
      makeUnit(3, "  - 03 -  \n ", ["- 03 -"]),
      // Page 4: short noisy artifact that was ALREADY OCR-processed -> MUST be skipped
      makeUnit(4, "Hình 2.1", ["Hình 2.1"], {
        ocrProcessed: true,
        isScanned: true,
      }),
      // Page 5: short text (< 25 chars) but >= 3 distinct spans (e.g. tabular cells) -> NOT scanned
      makeUnit(5, "A1 B2 C3 D4", ["A1", "B2", "C3", "D4"]),
      // Page 6: 1 span with >= 25 normalized characters -> NOT scanned
      makeUnit(
        6,
        "Đây là đoạn văn bản có đủ độ dài trên hai mươi lăm ký tự.",
        ["Đây là đoạn văn bản có đủ độ dài trên hai mươi lăm ký tự."],
      ),
    ];

    const result = detectScannedUnits(units);
    expect(result).toEqual({
      scannedIndices: [2, 3],
      totalPages: 6,
      isMostlyScanned: false,
    });
  });

  it("reports isMostlyScanned accurately for mostly-scanned and empty documents", () => {
    const mostlyScanned = detectScannedUnits([
      makeUnit(1, "", []),
      makeUnit(2, "12", ["12"]),
      makeUnit(3, "Trang văn bản số hóa hoàn chỉnh với nhiều nội dung hơn ngưỡng tối thiểu.", [
        "Trang văn bản số hóa hoàn chỉnh",
        "với nhiều nội dung hơn",
        "ngưỡng tối thiểu.",
      ]),
    ]);

    expect(mostlyScanned).toEqual({
      scannedIndices: [1, 2],
      totalPages: 3,
      isMostlyScanned: true,
    });

    expect(detectScannedUnits([])).toEqual({
      scannedIndices: [],
      totalPages: 0,
      isMostlyScanned: false,
    });
  });

  it("keeps Dexie Zod schemas backward-compatible with optional ocrProcessed and isScanned fields", () => {
    const legacyUnit = {
      unitIndex: 1,
      aspectRatio: 0.707,
      plainText: "Nội dung cũ lưu từ v1.3",
      spans: [],
    };
    const parsedLegacyUnit = documentUnitSchema.parse(legacyUnit);
    expect(parsedLegacyUnit.ocrProcessed).toBeUndefined();
    expect(parsedLegacyUnit.isScanned).toBeUndefined();

    const v14Unit = documentUnitSchema.parse({
      ...legacyUnit,
      ocrProcessed: true,
      isScanned: true,
    });
    expect(v14Unit.ocrProcessed).toBe(true);
    expect(v14Unit.isScanned).toBe(true);

    const legacyDoc = {
      id: "doc_legacy_01",
      title: "Tài liệu cũ",
      fileName: "legacy.pdf",
      format: "pdf" as const,
      mimeType: "application/pdf" as const,
      byteSize: 1024,
      contentHash: "abc123",
      unitCount: 1,
      language: "vi",
      parseStatus: "ready" as const,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      outline: [],
    };
    expect(atlasDocumentSchema.parse(legacyDoc).isScanned).toBeUndefined();
    expect(
      atlasDocumentSchema.parse({
        ...legacyDoc,
        isScanned: true,
        ocrProcessed: true,
      }),
    ).toMatchObject({ isScanned: true, ocrProcessed: true });
  });
});

describe("v1.4 — OCR Zod schemas & 0..1000 -> 0..1 coordinate conversion (convertOcrBlocksToSourceUnit)", () => {
  it("emits a Gemini structuredOutputs-safe flat JSON Schema for ocrPageResultSchema", () => {
    const parsed = ocrPageResultSchema.parse({
      blocks: [
        {
          text: "Chương 1: Tổng quan về Thị giác Máy tính",
          box_2d: [80, 100, 140, 880],
        },
      ],
    });
    expect(parsed.blocks).toHaveLength(1);

    const serialized = JSON.stringify(z.toJSONSchema(ocrPageResultSchema));
    expect(serialized).not.toContain('"$ref"');
    expect(serialized).not.toContain('"prefixItems"');
    expect(serialized).not.toContain('"minLength"');
    expect(serialized).not.toContain('"maxItems"');
    expect(serialized).not.toContain("9007199254740991");
  });

  it("converts box_2d [ymin, xmin, ymax, xmax] (0..1000) into clamped 0..1 spans, filters invalid boxes, and preserves Vietnamese Unicode", () => {
    const baseUnit = makeUnit(2, "", []);
    const converted = convertOcrBlocksToSourceUnit(baseUnit, [
      // Valid Vietnamese heading (normal coordinates)
      {
        text: "Chương 2: Học sâu & Mạng nơ-ron tích chập",
        box_2d: [100, 120, 160, 860],
      },
      // Out-of-bounds coordinates -> must clamp strictly into [0, 1]
      {
        text: "Độ chính xác trích dẫn đạt ngưỡng 98,5% trên tập dữ liệu tiếng Việt.",
        box_2d: [-50, -30, 1080, 1060],
      },
      // Inverted Y box -> MUST be dropped
      {
        text: "Khối đảo trục Y",
        box_2d: [500, 100, 400, 600],
      },
      // Inverted X box -> MUST be dropped
      {
        text: "Khối đảo trục X",
        box_2d: [200, 700, 300, 650],
      },
      // Zero-area box -> MUST be dropped
      {
        text: "Khối diện tích 0",
        box_2d: [300, 200, 300, 500],
      },
      // Completely outside [0, 1000] -> collapses to 0 width/height after clamp -> MUST be dropped
      {
        text: "Ngoài khung ảnh",
        box_2d: [1050, 1020, 1150, 1200],
      },
      // Blank text -> MUST be dropped
      {
        text: "   \n\t  ",
        box_2d: [400, 100, 450, 500],
      },
      // Malformed box_2d (< 4 elements) -> MUST be dropped
      {
        text: "Thiếu tọa độ",
        box_2d: [100, 200, 300],
      },
    ]);

    expect(converted.unitIndex).toBe(2);
    expect(converted.ocrProcessed).toBe(true);
    expect(converted.isScanned).toBe(true);
    expect(converted.spans).toHaveLength(2);

    // First block: clamped [-50, -30, 1080, 1060] has y=0 < 0.1 so reading order places it first OR verify both spans precisely
    const headingSpan = converted.spans.find((s) =>
      s.text.includes("Mạng nơ-ron tích chập"),
    );
    const clampedSpan = converted.spans.find((s) =>
      s.text.includes("98,5% trên tập dữ liệu tiếng Việt"),
    );

    expect(headingSpan).toBeDefined();
    expect(headingSpan?.rect).toEqual({
      x: 0.12,
      y: 0.1,
      w: 0.74,
      h: 0.06,
    });

    expect(clampedSpan).toBeDefined();
    expect(clampedSpan?.rect).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });

    // Every span must satisfy exact plainText offsets and normalized bounds
    for (const span of converted.spans) {
      expect(converted.plainText.slice(span.start, span.end)).toBe(span.text);
      expect(span.rect.x).toBeGreaterThanOrEqual(0);
      expect(span.rect.y).toBeGreaterThanOrEqual(0);
      expect(span.rect.x + span.rect.w).toBeLessThanOrEqual(1);
      expect(span.rect.y + span.rect.h).toBeLessThanOrEqual(1);
    }

    // Must validate cleanly against Dexie documentUnitSchema and support Anchor Aligner
    expect(() => documentUnitSchema.parse(converted)).not.toThrow();
    const alignment = alignQuoteToAnchors(
      converted,
      "Chương 2: Học sâu & Mạng nơ-ron tích chập",
    );
    expect(alignment.rects.length).toBeGreaterThan(0);
    expect(alignment.confidence).toBeGreaterThan(0.8);
  });

  it("rejects > 3 pages and oversized payloads in ocrRequestSchema", () => {
    expect(OCR_MAX_PAGES_PER_REQUEST).toBe(3);

    const tooManyPages = ocrRequestSchema.safeParse({
      pages: [1, 2, 3, 4].map((unitIndex) => ({
        unitIndex,
        mimeType: "image/jpeg",
        dataBase64: SAMPLE_JPEG_BASE64,
      })),
    });
    expect(tooManyPages.success).toBe(false);

    const duplicatePage = ocrRequestSchema.safeParse({
      pages: [
        { unitIndex: 2, mimeType: "image/jpeg", dataBase64: SAMPLE_JPEG_BASE64 },
        { unitIndex: 2, mimeType: "image/jpeg", dataBase64: SAMPLE_JPEG_BASE64 },
      ],
    });
    expect(duplicatePage.success).toBe(false);

    const valid = ocrRequestSchema.safeParse({
      pages: [
        { unitIndex: 1, mimeType: "image/jpeg", dataBase64: SAMPLE_JPEG_BASE64 },
        { unitIndex: 2, mimeType: "image/webp", dataBase64: SAMPLE_JPEG_BASE64 },
      ],
      language: "vi",
    });
    expect(valid.success).toBe(true);

    // Render scale guardrail keeps longest edge <= 1400px for A4 and oversized scans
    const a4Scale = computeOcrRenderScale(595, 842);
    expect(Math.round(842 * a4Scale)).toBeLessThanOrEqual(1400);
    expect(Math.round(595 * a4Scale)).toBeLessThanOrEqual(1400);

    const hugeScanScale = computeOcrRenderScale(3200, 2400);
    expect(Math.round(3200 * hugeScanScale)).toBeLessThanOrEqual(1400);
    expect(hugeScanScale).toBeLessThan(1);
  });
});

describe("v1.4 — POST /api/ocr, Free Trial OCR Quota & Model Security", () => {
  let savedEnv: EnvSnapshot;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    savedEnv = captureEnv();
    originalFetch = globalThis.fetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.FREE_TRIAL_DAILY_OCR_PAGES_LIMIT;
    delete process.env.GEMINI_MODEL_ID;
    resetInMemoryRateLimitStore();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
    resetInMemoryRateLimitStore();
  });

  it("exposes default FREE_TRIAL_DAILY_OCR_PAGES_LIMIT = 10 and blocks requests > 3 pages with HTTP 400", async () => {
    expect(FREE_TRIAL_DAILY_OCR_PAGES_LIMIT).toBe(10);
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerOcrTestKey";

    const res = await ocrPost(
      makeOcrRequest({
        ip: "203.0.113.101",
        pageIndices: [1, 2, 3, 4],
      }),
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("INVALID_REQUEST");
  });

  it("deducts exact page counts from Free Trial OCR quota, returns 429 FREE_QUOTA_EXCEEDED over 10 pages/day, bypasses for BYOK, and blocks x-gemini-model override without BYOK", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerOcrTestKey";
    const ip = "203.0.113.150";
    const capturedUrls: string[] = [];
    const capturedApiKeys: Array<string | null> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedUrls.push(String(input));
      capturedApiKeys.push(headers.get("x-goog-api-key"));
      return makeMockGeminiOcrResponse([
        {
          text: "Văn bản nhận diện từ ảnh scan tiếng Việt",
          box_2d: [120, 80, 180, 900],
        },
      ]);
    }) as typeof fetch;

    // 1) Initial GET /api/quota reflects 10/10 OCR pages available
    const initialQuotaRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": ip },
      }),
    );
    expect(initialQuotaRes.status).toBe(200);
    const initialQuota = freeTrialQuotaSchema.parse(await initialQuotaRes.json());
    expect(initialQuota.remainingOcrPages).toBe(10);
    expect(initialQuota.limitOcrPages).toBe(10);

    // 2) Free Trial request attempts to spoof `x-gemini-model: gemini-2.5-pro`
    //    -> MUST be ignored and forced to DEFAULT_GEMINI_MODEL_ID (`gemini-3.5-flash-lite`)
    const batch1 = await ocrPost(
      makeOcrRequest({
        ip,
        pageIndices: [1, 2, 3],
        modelHeader: "gemini-2.5-pro",
      }),
    );
    expect(batch1.status).toBe(200);
    expect(batch1.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("7");
    const batch1Body = (await batch1.json()) as {
      pages: Array<{ unitIndex: number; blocks: Array<{ text: string; box_2d: number[] }> }>;
    };
    expect(batch1Body.pages).toHaveLength(3);
    expect(batch1Body.pages[0]?.unitIndex).toBe(1);
    expect(capturedUrls[0]).toContain(DEFAULT_GEMINI_MODEL_ID);
    expect(capturedUrls[0]).not.toContain("gemini-2.5-pro");
    expect(capturedApiKeys[0]).toBe("AIzaSyServerOcrTestKey");

    // 3) Consume 3 + 3 = 6 more pages -> total 9 used, 1 remaining
    const batch2 = await ocrPost(makeOcrRequest({ ip, pageIndices: [4, 5, 6] }));
    expect(batch2.status).toBe(200);
    expect(batch2.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("4");

    const batch3 = await ocrPost(makeOcrRequest({ ip, pageIndices: [7, 8, 9] }));
    expect(batch3.status).toBe(200);
    expect(batch3.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("1");

    // 4) Request 2 pages when only 1 remains -> MUST return 429 FREE_QUOTA_EXCEEDED without draining the last 1 page
    const overLimitBatch = await ocrPost(
      makeOcrRequest({ ip, pageIndices: [10, 11] }),
    );
    expect(overLimitBatch.status).toBe(429);
    const overBody = (await overLimitBatch.json()) as {
      code: string;
      status: number;
      resetAt?: string;
    };
    expect(overBody.code).toBe("FREE_QUOTA_EXCEEDED");
    expect(overBody.status).toBe(429);
    expect(overBody.resetAt).toBeTruthy();

    // 5) Final 1-page request still succeeds -> 10/10 used, 0 remaining
    const lastFreePage = await ocrPost(makeOcrRequest({ ip, pageIndices: [10] }));
    expect(lastFreePage.status).toBe(200);
    expect(lastFreePage.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("0");

    // 6) Next 1-page request -> MUST fail with 429 FREE_QUOTA_EXCEEDED
    const exhaustedRes = await ocrPost(makeOcrRequest({ ip, pageIndices: [11] }));
    expect(exhaustedRes.status).toBe(429);
    expect(exhaustedRes.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBe("0");
    const exhaustedBody = (await exhaustedRes.json()) as { code: string };
    expect(exhaustedBody.code).toBe("FREE_QUOTA_EXCEEDED");

    // 7) GET /api/quota shows 0/10 remainingOcrPages
    const afterQuotaRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": ip },
      }),
    );
    const afterQuota = freeTrialQuotaSchema.parse(await afterQuotaRes.json());
    expect(afterQuota.remainingOcrPages).toBe(0);
    expect(afterQuota.limitOcrPages).toBe(10);

    // 8) BYOK request from the SAME exhausted IP -> bypasses Free Trial limit AND honors custom `x-gemini-model`
    const byokKey = "AQ.UserPersonalByokOcrKey_445566";
    const countBeforeByok = capturedUrls.length;
    const byokRes = await ocrPost(
      makeOcrRequest({
        ip,
        byokKey,
        pageIndices: [11, 12],
        modelHeader: "gemini-2.5-pro",
      }),
    );
    expect(byokRes.status).toBe(200);
    expect(byokRes.headers.get("X-MindAtlas-Ocr-Quota-Remaining")).toBeNull();
    expect(capturedApiKeys[countBeforeByok]).toBe(byokKey);
    expect(capturedUrls[countBeforeByok]).toContain("gemini-2.5-pro");
  });

  it("supports Upstash Redis INCRBY/DECRBY rollback for OCR quota when configured", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerOcrTestKey";
    process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.upstash.io/";
    process.env.UPSTASH_REDIS_REST_TOKEN = "upstash_ocr_token";

    const store = new Map<string, number>();
    const mockFetch: typeof fetch = (async (_input, init) => {
      const commands = JSON.parse(String(init?.body)) as unknown[][];
      const results = commands.map((cmd) => {
        const op = String(cmd[0]).toUpperCase();
        const key = String(cmd[1]);
        if (op === "INCRBY") {
          const next = (store.get(key) ?? 0) + Number(cmd[2]);
          store.set(key, next);
          return { result: next };
        }
        if (op === "DECRBY") {
          const next = Math.max(0, (store.get(key) ?? 0) - Number(cmd[2]));
          store.set(key, next);
          return { result: next };
        }
        if (op === "EXPIRE") {
          return { result: 1 };
        }
        if (op === "GET") {
          const val = store.get(key);
          return { result: val === undefined ? null : String(val) };
        }
        return { result: null };
      });
      return new Response(JSON.stringify(results), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const clock = () => new Date("2026-12-21T15:00:00.000Z");
    const ip = "198.51.100.77";

    const ok = await consumeFreeTrialOcrQuota(ip, 9, { now: clock, fetchImpl: mockFetch });
    expect(ok).toMatchObject({ allowed: true, used: 9, remaining: 1, backend: "upstash" });

    // Requesting 2 pages when only 1 left -> blocked and rolled back so remaining stays 1
    const denied = await consumeFreeTrialOcrQuota(ip, 2, { now: clock, fetchImpl: mockFetch });
    expect(denied).toMatchObject({ allowed: false, used: 9, remaining: 1, backend: "upstash" });

    const snap = await getFreeTrialQuota(ip, { now: clock, fetchImpl: mockFetch });
    expect(snap.remainingOcrPages).toBe(1);
    expect(snap.limitOcrPages).toBe(10);
  });
});
