import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as analyzePost } from "@/app/api/analyze/route";
import { GET as quotaGet } from "@/app/api/quota/route";
import {
  buildCrossAtlasGraphFromSynthesis,
  buildCrossDocumentPromptPayload,
  resolveCrossDocumentAnchors,
  summarizeCrossAtlasCoverage,
  type CrossDocumentSourceBundle,
} from "@/lib/ai/cross-atlas";
import {
  FREE_TRIAL_MAX_UNITS,
  resetInMemoryRateLimitStore,
} from "@/lib/ai/rate-limit";
import {
  analyzeRequestSchema,
  DEFAULT_GEMINI_MODEL_ID,
  freeTrialQuotaSchema,
  type AtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import { exportAtlasToAnkiCsv } from "@/lib/io/export-anki";
import { exportAtlasToObsidianCanvas } from "@/lib/io/export-canvas";
import {
  exportAtlasToMarkdown,
  parseAtlasBackupJson,
  serializeAtlasBackup,
} from "@/lib/io/export-import";
import { renderAtlasToSvg } from "@/lib/io/export-svg";
import {
  atlasDocumentSchema,
  atlasGraphRecordSchema,
  sourceAnchorSchema,
  type AtlasDocument,
  type DocumentFormat,
  type DocumentUnit,
} from "@/types/atlas";

const ENV_KEYS = [
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GEMINI_MODEL_ID",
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
    GEMINI_MODEL_ID: process.env.GEMINI_MODEL_ID,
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

function makeDoc(params: {
  id: string;
  title: string;
  format?: DocumentFormat;
  unitCount: number;
}): AtlasDocument {
  const format = params.format ?? "pdf";
  return {
    id: params.id,
    title: params.title,
    fileName: `${params.title}.${format}`,
    format,
    mimeType:
      format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    byteSize: 120_000,
    contentHash: `hash_${params.id}`,
    unitCount: params.unitCount,
    language: "vi",
    parseStatus: "ready",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    outline: [],
  };
}

function makeUnitWithSpans(
  unitIndex: number,
  sentences: readonly string[],
  rectBaseY = 0.14,
): DocumentUnit {
  let cursor = 0;
  const spans = sentences.map((sentence, idx) => {
    const start = cursor;
    const end = start + sentence.length;
    cursor = end + 1;
    return {
      text: sentence,
      start,
      end,
      rect: {
        x: 0.08,
        y: Number((rectBaseY + idx * 0.12).toFixed(4)),
        w: 0.78,
        h: 0.07,
      },
    };
  });

  return {
    unitIndex,
    aspectRatio: 16 / 9,
    heading: `Mục ${unitIndex}`,
    plainText: sentences.join(" "),
    spans,
  };
}

function makeBulkSourceBundle(params: {
  id: string;
  title: string;
  format?: DocumentFormat;
  pageCount: number;
  markerPrefix: string;
}): CrossDocumentSourceBundle {
  const units: DocumentUnit[] = Array.from({ length: params.pageCount }, (_, i) =>
    makeUnitWithSpans(i + 1, [
      `${params.markerPrefix}_PAGE_${i + 1}: Nội dung phân tích chuyên sâu tại đơn vị số ${i + 1} của tài liệu ${params.title}.`,
    ]),
  );
  return {
    document: makeDoc({
      id: params.id,
      title: params.title,
      format: params.format,
      unitCount: params.pageCount,
    }),
    units,
  };
}

function makeCrossAnalyzeRequest(options: {
  ip?: string;
  byokKey?: string;
  modelHeader?: string;
  sources: Array<{
    docKey: string;
    documentId: string;
    title: string;
    format: DocumentFormat;
    pageCount: number;
    markerPrefix: string;
  }>;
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

  return new Request("http://localhost:3000/api/analyze", {
    method: "POST",
    headers,
    body: JSON.stringify({
      documentId: "cross_test_workspace",
      documentTitle: "Đối chiếu đa tài liệu",
      format: options.sources[0]?.format ?? "pdf",
      mode: "cross",
      language: "vi",
      crossSources: options.sources.map((src) => ({
        docKey: src.docKey,
        documentId: src.documentId,
        title: src.title,
        format: src.format,
        units: Array.from({ length: src.pageCount }, (_, idx) => ({
          unitIndex: idx + 1,
          text: `${src.markerPrefix}_U${idx + 1}: Luận điểm kiểm chứng từ ${src.title} ở trang ${idx + 1}.`,
        })),
      })),
    }),
  });
}

describe("v2.0 Cross-Atlas — buildCrossDocumentPromptPayload()", () => {
  it("distributes page budget evenly across 2 documents (30 pages each -> 10 each when maxTotalUnits=20) without dropping any document", () => {
    const docA = makeBulkSourceBundle({
      id: "doc_alpha",
      title: "Báo cáo Hiệu năng Q4",
      format: "pdf",
      pageCount: 30,
      markerPrefix: "ALPHA",
    });
    const docB = makeBulkSourceBundle({
      id: "doc_beta",
      title: "Kiến trúc Local-First",
      format: "pptx",
      pageCount: 30,
      markerPrefix: "BETA",
    });

    const payload = buildCrossDocumentPromptPayload([docA, docB], 20);

    expect(payload.sources).toHaveLength(2);
    expect(payload.sources[0].docKey).toBe("DOC_1");
    expect(payload.sources[1].docKey).toBe("DOC_2");
    expect(payload.sources[0].documentId).toBe("doc_alpha");
    expect(payload.sources[1].documentId).toBe("doc_beta");
    expect(payload.sources[0].units).toHaveLength(10);
    expect(payload.sources[1].units).toHaveLength(10);
    expect(payload.totalUnits).toBe(20);
    expect(payload.truncatedByUnitBudget).toBe(true);
    expect(payload.sources[0].truncated).toBe(true);
    expect(payload.sources[1].truncated).toBe(true);
    expect(payload.sources[0].units[9].unitIndex).toBe(10);
    expect(payload.sources[1].units[9].unitIndex).toBe(10);
  });

  it("reclaims unused budget via water-filling (4 pages + 30 pages with maxTotalUnits=20 -> 4 + 16) and supports 3-4 documents fairly", () => {
    const shortDoc = makeBulkSourceBundle({
      id: "doc_short",
      title: "Tóm tắt ngắn",
      pageCount: 4,
      markerPrefix: "SHORT",
    });
    const longDoc = makeBulkSourceBundle({
      id: "doc_long",
      title: "Tài liệu dài",
      pageCount: 30,
      markerPrefix: "LONG",
    });

    const twoMixed = buildCrossDocumentPromptPayload([shortDoc, longDoc], 20);
    expect(twoMixed.sources[0].units).toHaveLength(4);
    expect(twoMixed.sources[0].truncated).toBe(false);
    expect(twoMixed.sources[1].units).toHaveLength(16);
    expect(twoMixed.sources[1].truncated).toBe(true);
    expect(twoMixed.totalUnits).toBe(20);

    const fourDocs = [1, 2, 3, 4].map((n) =>
      makeBulkSourceBundle({
        id: `doc_${n}`,
        title: `Nguồn ${n}`,
        pageCount: 25,
        markerPrefix: `D${n}`,
      }),
    );
    const quadPayload = buildCrossDocumentPromptPayload(fourDocs, 20);
    expect(quadPayload.sources.map((s) => s.docKey)).toEqual([
      "DOC_1",
      "DOC_2",
      "DOC_3",
      "DOC_4",
    ]);
    expect(quadPayload.sources.map((s) => s.units.length)).toEqual([5, 5, 5, 5]);
    expect(quadPayload.totalUnits).toBe(20);
  });

  it("rejects fewer than 2 or more than 4 source documents", () => {
    const single = makeBulkSourceBundle({
      id: "doc_only",
      title: "Một tài liệu",
      pageCount: 3,
      markerPrefix: "ONE",
    });
    expect(() => buildCrossDocumentPromptPayload([single], 20)).toThrow();

    const fiveDocs = [1, 2, 3, 4, 5].map((n) =>
      makeBulkSourceBundle({
        id: `doc_${n}`,
        title: `Tài liệu ${n}`,
        pageCount: 2,
        markerPrefix: `FIVE_${n}`,
      }),
    );
    expect(() => buildCrossDocumentPromptPayload(fiveDocs, 20)).toThrow();
  });
});

describe("v2.0 Cross-Atlas — resolveCrossDocumentAnchors() & summarizeCrossAtlasCoverage()", () => {
  it("maps DOC_1 / DOC_2 quotes accurately to each source document's documentId, documentTitle, unitKind, and 0..1 rects", () => {
    const quoteDoc1 =
      "Hệ thống xử lý PDF cục bộ giảm 68% độ trễ phản hồi và giữ nguyên riêng tư dữ liệu.";
    const quoteDoc2 =
      "Kiến trúc đám mây tập trung cần 420ms trễ mạng khi tải tệp bài giảng lớn lên máy chủ.";

    const source1: CrossDocumentSourceBundle = {
      document: makeDoc({
        id: "doc_local_pdf",
        title: "Nghiên cứu Local-First",
        format: "pdf",
        unitCount: 2,
      }),
      units: [
        makeUnitWithSpans(1, ["Mở đầu nghiên cứu tối ưu hóa trình duyệt."]),
        makeUnitWithSpans(2, ["Kết quả thực nghiệm đo lường:", quoteDoc1], 0.22),
      ],
    };

    const source2: CrossDocumentSourceBundle = {
      document: makeDoc({
        id: "doc_cloud_pptx",
        title: "Slide Đánh giá Cloud",
        format: "pptx",
        unitCount: 3,
      }),
      units: [
        makeUnitWithSpans(1, ["Giới thiệu hạ tầng đám mây."]),
        makeUnitWithSpans(2, ["Chi phí băng thông tải lên."]),
        makeUnitWithSpans(3, ["Độ trễ thực tế:", quoteDoc2], 0.35),
      ],
    };

    const batch: AtlasSynthesisBatch = {
      documentLanguage: "vi",
      nodes: [
        {
          id: "root_cross",
          parentId: null,
          kind: "root",
          title: "So sánh Local-First và Đám mây",
          summary: "Tổng hợp đối chiếu hai kiến trúc xử lý tài liệu.",
          keyPoints: ["Độ trễ thực tế", "Quyền riêng tư"],
          sourceDocKey: "CROSS",
          unitIndex: 1,
          unitEndIndex: 2,
          verbatimQuote: "",
          tags: ["comparison"],
        },
        {
          id: "ev_local",
          parentId: "root_cross",
          kind: "evidence",
          title: "Local-First giảm 68% độ trễ",
          summary: "Xử lý tại trình duyệt tránh vòng khứ hồi mạng.",
          keyPoints: ["Giảm 68% độ trễ"],
          sourceDocKey: "DOC_1",
          unitIndex: 2,
          unitEndIndex: 2,
          verbatimQuote: quoteDoc1,
          tags: ["local-first"],
        },
        {
          id: "ev_cloud",
          parentId: "root_cross",
          kind: "evidence",
          title: "Cloud phát sinh trễ mạng 420ms",
          summary: "Tải tệp lớn lên máy chủ làm tăng độ trễ ban đầu.",
          keyPoints: ["Trễ mạng 420ms"],
          sourceDocKey: "DOC_2",
          unitIndex: 3,
          unitEndIndex: 3,
          verbatimQuote: quoteDoc2,
          tags: ["cloud"],
        },
      ],
      edges: [
        {
          id: "e_hier_1",
          source: "root_cross",
          target: "ev_local",
          relation: "hierarchy",
          label: null,
          confidence: 1,
        },
        {
          id: "e_hier_2",
          source: "root_cross",
          target: "ev_cloud",
          relation: "hierarchy",
          label: null,
          confidence: 1,
        },
        {
          id: "e_contrast_1",
          source: "ev_local",
          target: "ev_cloud",
          relation: "contrasts",
          label: "đối lập độ trễ",
          confidence: 0.92,
        },
      ],
    };

    const resolved = resolveCrossDocumentAnchors(batch, [source1, source2]);

    expect(resolved.ev_local).toHaveLength(1);
    expect(resolved.ev_local[0].documentId).toBe("doc_local_pdf");
    expect(resolved.ev_local[0].documentTitle).toBe("Nghiên cứu Local-First");
    expect(resolved.ev_local[0].unitKind).toBe("pdf-page");
    expect(resolved.ev_local[0].unitIndex).toBe(2);
    expect(resolved.ev_local[0].confidence).toBeGreaterThanOrEqual(0.95);
    expect(resolved.ev_local[0].rects[0].y).toBeCloseTo(0.34, 2);

    expect(resolved.ev_cloud).toHaveLength(1);
    expect(resolved.ev_cloud[0].documentId).toBe("doc_cloud_pptx");
    expect(resolved.ev_cloud[0].documentTitle).toBe("Slide Đánh giá Cloud");
    expect(resolved.ev_cloud[0].unitKind).toBe("pptx-slide");
    expect(resolved.ev_cloud[0].unitIndex).toBe(3);
    expect(resolved.ev_cloud[0].confidence).toBeGreaterThanOrEqual(0.95);
    expect(resolved.ev_cloud[0].rects[0].y).toBeCloseTo(0.47, 2);

    const crossDoc: AtlasDocument = {
      ...makeDoc({
        id: "cross_ws_1",
        title: "So sánh Kiến trúc",
        format: "pdf",
        unitCount: 5,
      }),
      workspaceKind: "cross",
      sourceDocumentIds: [source1.document.id, source2.document.id],
    };

    const graph = buildCrossAtlasGraphFromSynthesis({
      workspaceDocument: crossDoc,
      sources: [source1, source2],
      batch,
      isComplete: true,
    });

    const summary = summarizeCrossAtlasCoverage(graph, [source1, source2]);
    expect(summary.totalNodes).toBe(3);
    expect(summary.sharedOrUnassignedNodeCount).toBe(1);
    expect(summary.perDocument).toEqual([
      expect.objectContaining({
        docKey: "DOC_1",
        documentId: "doc_local_pdf",
        nodeCount: 1,
        anchorCount: 1,
      }),
      expect.objectContaining({
        docKey: "DOC_2",
        documentId: "doc_cloud_pptx",
        nodeCount: 1,
        anchorCount: 1,
      }),
    ]);
    expect(summary.crossDocumentEdgeCounts).toEqual({
      total: 1,
      supports: 0,
      contrasts: 1,
      references: 0,
    });
    expect(summary.crossDocumentEdgeIds).toEqual(["e_contrast_1"]);
    expect(summary.crossLinkedNodeIds).toEqual(
      expect.arrayContaining(["ev_local", "ev_cloud"]),
    );

    // Verify all exporters include clear Cross-Atlas source labels [Title · p./sl. XX]
    const md = exportAtlasToMarkdown({ document: crossDoc, graph });
    expect(md).toContain("[Nghiên cứu Local-First · p. 02]");
    expect(md).toContain("[Slide Đánh giá Cloud · sl. 03]");

    const svg = renderAtlasToSvg(graph, {
      title: crossDoc.title,
      format: crossDoc.format,
      workspaceKind: "cross",
      sourceDocumentTitles: [source1.document.title, source2.document.title],
    });
    expect(svg).toContain("p. 02");
    expect(svg).toContain("sl. 03");
    expect(svg).toContain("Nghiên cứu Local-First");

    const canvasJson = exportAtlasToObsidianCanvas(graph, {
      title: crossDoc.title,
      format: crossDoc.format,
      workspaceKind: "cross",
    });
    expect(canvasJson).toContain("[Nghiên cứu Local-First · p. 02]");
    expect(canvasJson).toContain("[Slide Đánh giá Cloud · sl. 03]");

    const csv = exportAtlasToAnkiCsv(graph, {
      title: crossDoc.title,
      format: crossDoc.format,
      workspaceKind: "cross",
    });
    expect(csv).toContain("[Nghiên cứu Local-First · p. 02]");
    expect(csv).toContain("[Slide Đánh giá Cloud · sl. 03]");

    // Backup roundtrip preserves workspaceKind, sourceDocumentIds, and per-anchor documentId/documentTitle
    const backupJson = serializeAtlasBackup({
      document: crossDoc,
      units: source1.units,
      graph,
    });
    const parsedBackup = parseAtlasBackupJson(backupJson);
    expect(parsedBackup.ok).toBe(true);
    if (parsedBackup.ok) {
      expect(parsedBackup.data.document.workspaceKind).toBe("cross");
      expect(parsedBackup.data.document.sourceDocumentIds).toEqual([
        "doc_local_pdf",
        "doc_cloud_pptx",
      ]);
      const importedEvCloud = parsedBackup.data.graph.nodes.find(
        (n) => n.id === "ev_cloud",
      );
      expect(importedEvCloud?.data.anchors[0]?.documentId).toBe("doc_cloud_pptx");
      expect(importedEvCloud?.data.anchors[0]?.documentTitle).toBe(
        "Slide Đánh giá Cloud",
      );
    }
  });
});

describe("v2.0 Cross-Atlas — POST /api/analyze (mode: 'cross') validation, Free Trial quota, BYOK bypass & model lock", () => {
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
    delete process.env.GEMINI_MODEL_ID;
    resetInMemoryRateLimitStore();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
    resetInMemoryRateLimitStore();
  });

  it("rejects < 2 or > 4 crossSources with HTTP 400 INVALID_REQUEST", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";

    const oneSourceRes = await analyzePost(
      makeCrossAnalyzeRequest({
        ip: "203.0.113.31",
        sources: [
          {
            docKey: "DOC_1",
            documentId: "d1",
            title: "Doc 1",
            format: "pdf",
            pageCount: 2,
            markerPrefix: "D1",
          },
        ],
      }),
    );
    expect(oneSourceRes.status).toBe(400);
    const oneBody = (await oneSourceRes.json()) as { code: string };
    expect(oneBody.code).toBe("INVALID_REQUEST");

    const fiveSourcesRes = await analyzePost(
      makeCrossAnalyzeRequest({
        ip: "203.0.113.31",
        sources: [1, 2, 3, 4, 5].map((n) => ({
          docKey: `DOC_${n}`,
          documentId: `d${n}`,
          title: `Doc ${n}`,
          format: "pdf",
          pageCount: 1,
          markerPrefix: `D${n}`,
        })),
      }),
    );
    expect(fiveSourcesRes.status).toBe(400);
    const fiveBody = (await fiveSourcesRes.json()) as { code: string };
    expect(fiveBody.code).toBe("INVALID_REQUEST");
  });

  it("enforces generate daily quota (3/day/IP), trims cross total units evenly to FREE_TRIAL_MAX_UNITS (20), blocks x-gemini-model without BYOK, and bypasses all limits with BYOK", async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyServerFreeTrialTestKey";
    const ip = "203.0.113.199";
    const capturedUrls: string[] = [];
    const capturedBodies: string[] = [];
    const capturedApiKeys: Array<string | null> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedUrls.push(String(input));
      capturedApiKeys.push(headers.get("x-goog-api-key"));
      capturedBodies.push(String(init?.body ?? ""));
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "Mock upstream termination after cross prompt inspection",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const twoLargeSources = [
      {
        docKey: "DOC_1",
        documentId: "doc_large_1",
        title: "Tài liệu Một",
        format: "pdf" as const,
        pageCount: 30,
        markerPrefix: "CROSSA",
      },
      {
        docKey: "DOC_2",
        documentId: "doc_large_2",
        title: "Tài liệu Hai",
        format: "pptx" as const,
        pageCount: 30,
        markerPrefix: "CROSSB",
      },
    ];

    // 1) Free Trial call with x-gemini-model spoof + 60 total units:
    //    - Must ignore x-gemini-model and use DEFAULT_GEMINI_MODEL_ID
    //    - Must trim evenly to 20 total units (10 from DOC_1 + 10 from DOC_2)
    //    - Must decrement daily `generate` quota (remaining = 2)
    const trial1 = await analyzePost(
      makeCrossAnalyzeRequest({
        ip,
        modelHeader: "gemini-2.5-pro-unauthorized",
        sources: twoLargeSources,
      }),
    );
    expect(trial1.status).toBe(200);
    expect(trial1.headers.get("X-MindAtlas-Quota-Remaining")).toBe("2");
    await trial1.text();

    expect(FREE_TRIAL_MAX_UNITS).toBe(20);
    expect(capturedApiKeys[0]).toBe("AIzaSyServerFreeTrialTestKey");
    expect(capturedUrls[0]).toContain(DEFAULT_GEMINI_MODEL_ID);
    expect(capturedUrls[0]).not.toContain("gemini-2.5-pro-unauthorized");
    expect(capturedBodies[0]).toContain("CROSSA_U10:");
    expect(capturedBodies[0]).not.toContain("CROSSA_U11:");
    expect(capturedBodies[0]).toContain("CROSSB_U10:");
    expect(capturedBodies[0]).not.toContain("CROSSB_U11:");

    // Verify GET /api/quota reflects the cross call against generate quota
    const quotaRes = await quotaGet(
      new Request("http://localhost:3000/api/quota", {
        headers: { "x-forwarded-for": ip },
      }),
    );
    const quotaJson = freeTrialQuotaSchema.parse(await quotaRes.json());
    expect(quotaJson.remainingGenerate).toBe(2);

    // 2) Exhaust remaining 2 trial turns -> 4th must return 429 FREE_QUOTA_EXCEEDED
    const trial2 = await analyzePost(
      makeCrossAnalyzeRequest({
        ip,
        sources: twoLargeSources.map((s) => ({ ...s, pageCount: 2 })),
      }),
    );
    expect(trial2.status).toBe(200);
    expect(trial2.headers.get("X-MindAtlas-Quota-Remaining")).toBe("1");
    await trial2.text();

    const trial3 = await analyzePost(
      makeCrossAnalyzeRequest({
        ip,
        sources: twoLargeSources.map((s) => ({ ...s, pageCount: 2 })),
      }),
    );
    expect(trial3.status).toBe(200);
    expect(trial3.headers.get("X-MindAtlas-Quota-Remaining")).toBe("0");
    await trial3.text();

    const trial4 = await analyzePost(
      makeCrossAnalyzeRequest({
        ip,
        sources: twoLargeSources.map((s) => ({ ...s, pageCount: 2 })),
      }),
    );
    expect(trial4.status).toBe(429);
    const err4 = (await trial4.json()) as { code: string };
    expect(err4.code).toBe("FREE_QUOTA_EXCEEDED");

    // 3) BYOK from the EXACT SAME exhausted IP bypasses quota, keeps all 60 units, AND allows x-gemini-model override!
    const byokKey = "AQ.CrossByokKey_778899";
    const byokRes = await analyzePost(
      makeCrossAnalyzeRequest({
        ip,
        byokKey,
        modelHeader: "gemini-2.5-pro",
        sources: twoLargeSources,
      }),
    );
    expect(byokRes.status).toBe(200);
    expect(byokRes.headers.get("X-MindAtlas-Quota-Remaining")).toBeNull();
    await byokRes.text();

    const lastIdx = capturedBodies.length - 1;
    expect(capturedApiKeys[lastIdx]).toBe(byokKey);
    expect(capturedUrls[lastIdx]).toContain("gemini-2.5-pro");
    expect(capturedBodies[lastIdx]).toContain("CROSSA_U30:");
    expect(capturedBodies[lastIdx]).toContain("CROSSB_U30:");
  });
});

describe("v2.0 Cross-Atlas — 100% Zod v4 backward compatibility with v1.0–v1.4 records", () => {
  it("parses legacy v1.0–v1.4 documents and graphs omitting workspaceKind, sourceDocumentIds, and anchor documentId/documentTitle", () => {
    const legacyDoc = {
      id: "doc_v10_legacy",
      title: "Tài liệu v1.0",
      fileName: "legacy-v10.pdf",
      format: "pdf",
      mimeType: "application/pdf",
      byteSize: 45_000,
      contentHash: "abcdef0123456789",
      unitCount: 4,
      language: "vi",
      parseStatus: "ready",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      outline: [],
    };
    const parsedDoc = atlasDocumentSchema.safeParse(legacyDoc);
    expect(parsedDoc.success).toBe(true);

    const legacyAnchorWithoutDocId = {
      id: "anc_v10_01",
      unitKind: "pdf-page",
      unitIndex: 2,
      rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.08 }],
      quote: "Trích dẫn cũ không có trường documentId hay documentTitle.",
      confidence: 0.96,
    };
    const parsedAnchor = sourceAnchorSchema.safeParse(legacyAnchorWithoutDocId);
    expect(parsedAnchor.success).toBe(true);

    const legacyGraph = {
      documentId: "doc_v10_legacy",
      version: 1,
      nodes: [
        {
          id: "root_0",
          type: "atlas",
          position: { x: 0, y: 0 },
          data: {
            nodeId: "root_0",
            documentId: "doc_v10_legacy",
            kind: "root",
            title: "Nút gốc v1.0",
            summary: "Tóm tắt",
            keyPoints: ["Điểm 1"],
            depth: 0,
            unitRange: [1, 4],
            anchors: [legacyAnchorWithoutDocId],
            tags: ["legacy"],
            collapsed: false,
            descendantCount: 0,
            status: "ready",
          },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 0.85 },
      updatedAt: 1_700_000_000_000,
    };
    const parsedGraph = atlasGraphRecordSchema.safeParse(legacyGraph);
    expect(parsedGraph.success).toBe(true);

    // Ensure single-doc analyzeRequestSchema still requires units for mode: "initial"
    expect(
      analyzeRequestSchema.safeParse({
        documentId: "doc_1",
        documentTitle: "Empty",
        format: "pdf",
        mode: "initial",
        language: "vi",
        units: [],
      }).success,
    ).toBe(false);
  });
});
