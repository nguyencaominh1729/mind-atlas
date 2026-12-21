import { describe, expect, it } from "vitest";
import { POST as analyzePost } from "@/app/api/analyze/route";
import { parseNdjsonByteStream } from "@/lib/ai/client-stream";
import { buildAtlasGraphFromSynthesis } from "@/lib/ai/graph-mapper";
import {
  createAtlasNdjsonStream,
  DEFAULT_PARTIAL_THROTTLE_MS,
  sanitizeAnalyzeError,
} from "@/lib/ai/ndjson-stream";
import type {
  AtlasSynthesisBatch,
  NdjsonEvent,
  PartialAtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import { alignQuoteToAnchors } from "@/lib/parsers/anchor-aligner";
import {
  atlasDocumentSchema,
  atlasGraphRecordSchema,
  documentUnitSchema,
  type AtlasDocument,
  type DocumentUnit,
} from "@/types/atlas";

async function readNdjsonLines(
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

const SAMPLE_FINAL_BATCH: AtlasSynthesisBatch = {
  documentLanguage: "vi",
  nodes: [
    {
      id: "root_0",
      parentId: null,
      kind: "root",
      title: "Kiến trúc Tri thức Không gian",
      summary: "Tài liệu trình bày mô hình xử lý cục bộ và liên kết trích dẫn 0..1.",
      keyPoints: ["100% xử lý tại trình duyệt", "Bản đồ tri thức đồng bộ nguồn"],
      unitIndex: 1,
      unitEndIndex: 2,
      verbatimQuote: "Xử lý tài liệu 100% tại trình duyệt giữ trọn vẹn quyền riêng tư.",
      tags: ["architecture"],
    },
    {
      id: "ev_1",
      parentId: "root_0",
      kind: "evidence",
      title: "Chuẩn hóa tọa độ trích dẫn 0..1",
      summary: "Mọi khung highlight được lưu theo tỉ lệ 0..1 độc lập với độ phóng đại.",
      keyPoints: ["Độc lập độ phóng đại 50%-200%"],
      unitIndex: 2,
      unitEndIndex: 2,
      verbatimQuote: "Tọa độ chuẩn hóa 0..1 đảm bảo độ chính xác ở mọi mức zoom.",
      tags: ["anchors"],
    },
  ],
  edges: [
    {
      id: "e_root_ev1",
      source: "root_0",
      target: "ev_1",
      relation: "hierarchy",
      label: null,
      confidence: 1,
    },
  ],
};

describe("ndjson-stream emitter (throttle >= 120ms, immediate flush on node growth, dedup, complete/error)", () => {
  it("flushes immediately when node count grows, throttles substantive field edits to >= 120ms, skips duplicates, and emits complete", async () => {
    let fakeClock = 1_000;

    async function* partialSource(): AsyncGenerator<PartialAtlasSynthesisBatch> {
      // t = 1000: 1st node arrives -> nodeCount increases 0 -> 1 -> FLUSH immediately
      yield {
        nodes: [{ id: "root_0", kind: "root", title: "Kiến trúc", summary: "Bản nháp 1" }],
      };

      // t = 1020: identical duplicate -> MUST SKIP
      fakeClock = 1_020;
      yield {
        nodes: [{ id: "root_0", kind: "root", title: "Kiến trúc", summary: "Bản nháp 1" }],
      };

      // t = 1050 (only 50ms since emit): substantive summary edit, same node count -> THROTTLED
      fakeClock = 1_050;
      yield {
        nodes: [{ id: "root_0", kind: "root", title: "Kiến trúc", summary: "Bản nháp 2 (bị throttle)" }],
      };

      // t = 1130 (>= 120ms since t=1000): substantive summary edit -> EMIT
      fakeClock = 1_130;
      yield {
        nodes: [{ id: "root_0", kind: "root", title: "Kiến trúc Tri thức", summary: "Bản nháp 3 đủ 120ms" }],
      };

      // t = 1150 (only 20ms since t=1130): 2nd node arrives -> nodeCount increases 1 -> 2 -> FLUSH immediately!
      fakeClock = 1_150;
      yield {
        nodes: [
          { id: "root_0", kind: "root", title: "Kiến trúc Tri thức", summary: "Bản nháp 3 đủ 120ms" },
          { id: "ev_1", kind: "evidence", title: "Chuẩn hóa tọa độ" },
        ],
      };

      // t = 1160: duplicate of 2-node snapshot -> MUST SKIP
      fakeClock = 1_160;
      yield {
        nodes: [
          { id: "root_0", kind: "root", title: "Kiến trúc Tri thức", summary: "Bản nháp 3 đủ 120ms" },
          { id: "ev_1", kind: "evidence", title: "Chuẩn hóa tọa độ" },
        ],
      };
    }

    const stream = createAtlasNdjsonStream(
      {
        partialOutputStream: partialSource(),
        output: Promise.resolve(SAMPLE_FINAL_BATCH),
      },
      {
        throttleMs: DEFAULT_PARTIAL_THROTTLE_MS,
        now: () => fakeClock,
      },
    );

    const events = await readNdjsonLines(stream);
    const partials = events.filter((e) => e.type === "partial");
    const completes = events.filter((e) => e.type === "complete");

    expect(partials).toHaveLength(3);
    expect(partials[0].data.nodes).toHaveLength(1);
    expect(partials[0].data.nodes?.[0]?.summary).toBe("Bản nháp 1");
    expect(partials[1].data.nodes?.[0]?.summary).toBe("Bản nháp 3 đủ 120ms");
    expect(partials[2].data.nodes).toHaveLength(2);

    expect(completes).toHaveLength(1);
    expect(completes[0].data.nodes).toHaveLength(2);
    expect(completes[0].data.edges).toHaveLength(1);
  });

  it("emits sanitized error event on provider failures and never leaks API keys", async () => {
    async function* failingSource(): AsyncGenerator<PartialAtlasSynthesisBatch> {
      yield { nodes: [{ id: "root_0", title: "Start" }] };
      const err = Object.assign(
        new Error("API_KEY_INVALID for key AIzaSySecretKey1234567890abcdef"),
        { statusCode: 401 },
      );
      throw err;
    }

    const stream = createAtlasNdjsonStream({
      partialOutputStream: failingSource(),
      output: Promise.reject(new Error("should not reach")),
    });

    const events = await readNdjsonLines(stream);
    const errEvent = events.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    expect(errEvent?.type).toBe("error");
    if (errEvent?.type === "error") {
      expect(errEvent.code).toBe("INVALID_API_KEY");
      expect(errEvent.status).toBe(401);
      expect(errEvent.message).not.toContain("AIzaSySecretKey");
    }

    const rateLimit = sanitizeAnalyzeError(
      Object.assign(new Error("RESOURCE_EXHAUSTED: quota exceeded"), { statusCode: 429 }),
    );
    expect(rateLimit.code).toBe("RATE_LIMITED");
    expect(rateLimit.status).toBe(429);

    const aborted = sanitizeAnalyzeError(new DOMException("Aborted", "AbortError"));
    expect(aborted.code).toBe("ABORTED");
  });
});

describe("client-stream NDJSON consumer (mid-line & multi-byte Vietnamese UTF-8 chunk boundaries)", () => {
  it("reassembles NDJSON lines split mid-JSON and mid-UTF-8 Vietnamese diacritic sequences", async () => {
    const partialLine =
      JSON.stringify({
        type: "partial",
        seq: 1,
        elapsedMs: 125,
        data: {
          documentLanguage: "vi",
          nodes: [
            {
              id: "root_0",
              kind: "root",
              title: "Nghiên cứu hiệu năng dữ liệu tiếng Việt chuẩn hóa",
              summary: "Độ chính xác trích dẫn chữ Việt có dấu như ệ, ữ, ậ, Đ, ơ, ư.",
            },
          ],
        },
      }) + "\n";

    const completeLine =
      JSON.stringify({
        type: "complete",
        elapsedMs: 420,
        data: SAMPLE_FINAL_BATCH,
      }) + "\n";

    const rawBytes = new TextEncoder().encode(partialLine + completeLine);

    // Slice the UTF-8 byte array into tiny 7-byte chunks so JSON lines AND multi-byte
    // Vietnamese characters (3-byte UTF-8 sequences) are guaranteed to be cut mid-codepoint!
    const chunkedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunkSize = 7;
        for (let offset = 0; offset < rawBytes.length; offset += chunkSize) {
          controller.enqueue(rawBytes.slice(offset, offset + chunkSize));
        }
        controller.close();
      },
    });

    const partials: NdjsonEvent[] = [];
    let completed: NdjsonEvent | null = null;

    await parseNdjsonByteStream(chunkedStream, {
      onPartial: (ev) => partials.push(ev),
      onComplete: (ev) => {
        completed = ev;
      },
      onError: () => {
        throw new Error("Unexpected error event");
      },
    });

    expect(partials).toHaveLength(1);
    expect(partials[0].type).toBe("partial");
    if (partials[0].type === "partial") {
      expect(partials[0].data.nodes?.[0]?.title).toBe(
        "Nghiên cứu hiệu năng dữ liệu tiếng Việt chuẩn hóa",
      );
      expect(partials[0].data.nodes?.[0]?.summary).toContain("ệ, ữ, ậ, Đ, ơ, ư");
    }

    expect(completed).not.toBeNull();
    expect((completed as NdjsonEvent | null)?.type).toBe("complete");
  });

  it("grounds AI synthesis quotes onto local DocumentUnit spans with real 0..1 SourceAnchors", () => {
    const doc: AtlasDocument = {
      id: "doc_local_1",
      title: "Kiến trúc Tri thức Không gian",
      fileName: "architecture.pptx",
      format: "pptx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      byteSize: 1200,
      contentHash: "a".repeat(64),
      unitCount: 2,
      language: "vi",
      parseStatus: "ready",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      outline: [],
    };

    const u1Text = "Xử lý tài liệu 100% tại trình duyệt giữ trọn vẹn quyền riêng tư.";
    const u2Text = "Tọa độ chuẩn hóa 0..1 đảm bảo độ chính xác ở mọi mức zoom.";

    const units: DocumentUnit[] = [
      {
        unitIndex: 1,
        aspectRatio: 16 / 9,
        plainText: u1Text,
        spans: [
          {
            text: u1Text,
            start: 0,
            end: u1Text.length,
            rect: { x: 0.08, y: 0.25, w: 0.82, h: 0.12 },
          },
        ],
      },
      {
        unitIndex: 2,
        aspectRatio: 16 / 9,
        plainText: u2Text,
        spans: [
          {
            text: u2Text,
            start: 0,
            end: u2Text.length,
            rect: { x: 0.1, y: 0.42, w: 0.78, h: 0.1 },
          },
        ],
      },
    ];

    const graph = buildAtlasGraphFromSynthesis({
      document: doc,
      units,
      batch: SAMPLE_FINAL_BATCH,
      isComplete: true,
    });

    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    const evNode = graph.nodes.find((n) => n.id === "ev_1");
    expect(evNode).toBeDefined();
    expect(evNode?.data.anchors).toHaveLength(1);
    expect(evNode?.data.anchors[0].unitIndex).toBe(2);
    expect(evNode?.data.anchors[0].rects.length).toBeGreaterThan(0);
    expect(evNode?.data.anchors[0].confidence).toBeGreaterThanOrEqual(0.95);
    expect(evNode?.data.status).toBe("ready");
  });
});

describe("Instant Demo 0-API-Call bundle integrity", () => {
  it("provides valid schemas, all 5 AtlasNodeKind types, and 100% alignQuoteToAnchors verified anchors (>= 0.85)", () => {
    const demo = createInstantDemoBundle();

    expect(() => atlasDocumentSchema.parse(demo.document)).not.toThrow();
    expect(demo.units.length).toBeGreaterThanOrEqual(5);
    for (const unit of demo.units) {
      expect(() => documentUnitSchema.parse(unit)).not.toThrow();
      expect(unit.spans.length).toBeGreaterThan(0);
    }
    expect(() => atlasGraphRecordSchema.parse(demo.graph)).not.toThrow();

    // Must cover all 5 canonical node kinds
    const kinds = new Set(demo.graph.nodes.map((node) => node.data.kind));
    expect(kinds).toEqual(
      new Set(["root", "section", "concept", "evidence", "question"]),
    );

    const unitsByIndex = new Map(demo.units.map((u) => [u.unitIndex, u]));
    let totalVerifiedAnchors = 0;

    for (const node of demo.graph.nodes) {
      for (const anchor of node.data.anchors) {
        totalVerifiedAnchors += 1;
        const unit = unitsByIndex.get(anchor.unitIndex);
        expect(unit).toBeDefined();

        const aligned = alignQuoteToAnchors(unit!, anchor.quote);
        expect(aligned.rects.length).toBeGreaterThan(0);
        expect(aligned.confidence).toBeGreaterThanOrEqual(0.85);
        expect(anchor.rects.length).toBeGreaterThan(0);
        expect(anchor.confidence).toBeGreaterThanOrEqual(0.85);
      }
    }

    expect(totalVerifiedAnchors).toBeGreaterThanOrEqual(8);
  });
});

describe("POST /api/analyze Route Handler auth & Zod validation contracts", () => {
  it("returns HTTP 401 JSON when neither x-gemini-api-key header nor server fallback key is configured", async () => {
    const prevEnv = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    try {
      const request = new Request("http://localhost:3000/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: "doc_1",
          documentTitle: "Test",
          format: "pdf",
          mode: "initial",
          language: "auto",
          units: [{ unitIndex: 1, text: "Sample text" }],
        }),
      });

      const response = await analyzePost(request);
      expect(response.status).toBe(401);
      const body = (await response.json()) as { type: string; code: string; message: string };
      expect(body.type).toBe("error");
      expect(body.code).toBe("MISSING_API_KEY");
      expect(body.message.length).toBeGreaterThan(10);
    } finally {
      if (prevEnv !== undefined) {
        process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevEnv;
      }
    }
  });

  it("returns HTTP 400 JSON when request body fails Zod v4 validation", async () => {
    const request = new Request("http://localhost:3000/api/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "AIzaSyTestValidationKeyOnly",
      },
      body: JSON.stringify({
        documentId: "doc_1",
        documentTitle: "Empty Units",
        format: "pdf",
        mode: "initial",
        language: "auto",
        units: [],
      }),
    });

    const response = await analyzePost(request);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { type: string; code: string; message: string };
    expect(body.type).toBe("error");
    expect(body.code).toBe("INVALID_REQUEST");
    expect(body.message).not.toContain("AIzaSyTestValidationKeyOnly");
  });
});
