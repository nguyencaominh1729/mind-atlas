import { describe, expect, it } from "vitest";
import { z } from "zod";
import { chunkDocumentUnits, formatUnitTag } from "@/lib/ai/chunker";
import {
  ANALYZE_HARD_LIMITS,
  analyzeRequestSchema,
  atlasSynthesisBatchSchema,
  ndjsonEventSchema,
} from "@/lib/ai/schemas";
import type { DocumentOutlineItem, DocumentUnit } from "@/types/atlas";

function makeUnit(
  unitIndex: number,
  plainText: string,
  extra?: Partial<DocumentUnit>,
): DocumentUnit {
  return {
    unitIndex,
    aspectRatio: 16 / 9,
    plainText,
    spans: [
      {
        text: plainText,
        start: 0,
        end: plainText.length,
        rect: { x: 0.08, y: 0.15, w: 0.8, h: 0.1 },
      },
    ],
    ...extra,
  };
}

describe("AI request & flat structured output Zod v4 schemas", () => {
  it("accepts a valid initial analyze request payload", () => {
    const parsed = analyzeRequestSchema.parse({
      documentId: "doc_arch_01",
      documentTitle: "Kiến trúc Hệ thống Tri thức",
      format: "pdf",
      mode: "initial",
      language: "auto",
      detectedLanguage: "vi",
      outline: [{ title: "Chương 1: Tổng quan", unitIndex: 1, level: 0 }],
      units: [
        {
          unitIndex: 1,
          heading: "Chương 1: Tổng quan",
          text: "Kiến trúc local-first đảm bảo toàn bộ tệp PDF ở lại trình duyệt.",
        },
      ],
    });

    expect(parsed.mode).toBe("initial");
    expect(parsed.language).toBe("auto");
    expect(parsed.units).toHaveLength(1);
  });

  it("enforces focusNode when mode is expand", () => {
    const missingFocus = analyzeRequestSchema.safeParse({
      documentId: "doc_1",
      documentTitle: "Test",
      format: "pptx",
      mode: "expand",
      language: "en",
      units: [{ unitIndex: 2, text: "Slide content" }],
    });
    expect(missingFocus.success).toBe(false);

    const validExpand = analyzeRequestSchema.safeParse({
      documentId: "doc_1",
      documentTitle: "Test",
      format: "pptx",
      mode: "expand",
      language: "en",
      units: [{ unitIndex: 2, text: "Slide content" }],
      focusNode: {
        nodeId: "con_1",
        title: "Core Architecture",
        summary: "Summary of the core concept",
        unitRange: [2, 3],
      },
    });
    expect(validExpand.success).toBe(true);
  });

  it("rejects empty units, too many units, and oversized total character payloads", () => {
    const emptyUnits = analyzeRequestSchema.safeParse({
      documentId: "doc_1",
      documentTitle: "Empty",
      format: "pdf",
      mode: "initial",
      language: "vi",
      units: [],
    });
    expect(emptyUnits.success).toBe(false);

    const tooManyUnits = analyzeRequestSchema.safeParse({
      documentId: "doc_1",
      documentTitle: "Huge PDF",
      format: "pdf",
      mode: "initial",
      language: "auto",
      units: Array.from(
        { length: ANALYZE_HARD_LIMITS.maxUnitsPerRequest + 1 },
        (_, i) => ({
          unitIndex: i + 1,
          text: "Short text",
        }),
      ),
    });
    expect(tooManyUnits.success).toBe(false);

    const oversizedChars = analyzeRequestSchema.safeParse({
      documentId: "doc_1",
      documentTitle: "Dense Text",
      format: "pdf",
      mode: "initial",
      language: "auto",
      units: Array.from({ length: 20 }, (_, i) => ({
        unitIndex: i + 1,
        text: "x".repeat(ANALYZE_HARD_LIMITS.maxUnitTextChars),
      })),
    });
    expect(oversizedChars.success).toBe(false);
  });

  it("validates flat non-recursive AI synthesis output schema and verifies Gemini JSON Schema compatibility", () => {
    const sampleBatch = atlasSynthesisBatchSchema.parse({
      documentLanguage: "vi",
      nodes: [
        {
          id: "root_0",
          parentId: null,
          kind: "root",
          title: "Kiến trúc Tri thức Không gian",
          summary: "Tổng hợp cấu trúc tài liệu và liên kết nguồn chuẩn hóa 0..1.",
          keyPoints: ["Xử lý 100% tại trình duyệt", "Trích dẫn kiểm chứng trực tiếp"],
          unitIndex: 1,
          unitEndIndex: 6,
          verbatimQuote: "Kiến trúc local-first giữ nguyên tệp gốc trên trình duyệt.",
          tags: ["architecture", "local-first"],
        },
        {
          id: "ev_1",
          parentId: "root_0",
          kind: "evidence",
          title: "Bằng chứng tốc độ khôi phục IndexedDB",
          summary: "Khôi phục workspace dưới 500ms khi tải lại trang.",
          keyPoints: ["Lưu trữ bằng Dexie"],
          unitIndex: 2,
          unitEndIndex: 2,
          verbatimQuote: "Khôi phục dữ liệu từ IndexedDB đạt độ trễ dưới 500ms.",
          tags: ["performance"],
        },
      ],
      edges: [
        {
          id: "e_root_ev1",
          source: "root_0",
          target: "ev_1",
          relation: "supports",
          label: "chứng minh",
          confidence: 0.94,
        },
      ],
    });

    expect(sampleBatch.nodes).toHaveLength(2);
    expect(sampleBatch.edges).toHaveLength(1);

    // Ensure JSON Schema emitted by Zod v4 is strictly flat and free of
    // keywords that break or bloat Gemini 3.5 Flash-Lite structuredOutputs
    const jsonSchema = z.toJSONSchema(atlasSynthesisBatchSchema);
    const serialized = JSON.stringify(jsonSchema);
    expect(serialized).not.toContain('"$ref"');
    expect(serialized).not.toContain('"prefixItems"');
    expect(serialized).not.toContain('"minLength"');
    expect(serialized).not.toContain('"maxItems"');
    expect(serialized).not.toContain("9007199254740991");

    // Reject missing required citation fields
    const missingQuote = atlasSynthesisBatchSchema.safeParse({
      documentLanguage: "en",
      nodes: [
        {
          id: "con_1",
          parentId: "root_0",
          kind: "concept",
          title: "Missing Quote",
          summary: "Summary",
          keyPoints: [],
          unitIndex: 1,
          unitEndIndex: 1,
          tags: [],
        },
      ],
      edges: [],
    });
    expect(missingQuote.success).toBe(false);
  });

  it("validates partial, complete, and error NDJSON events", () => {
    expect(
      ndjsonEventSchema.safeParse({
        type: "partial",
        seq: 1,
        elapsedMs: 140,
        data: {
          nodes: [{ id: "root_0", title: "Streaming title" }],
        },
      }).success,
    ).toBe(true);

    expect(
      ndjsonEventSchema.safeParse({
        type: "error",
        code: "INVALID_API_KEY",
        message: "API key không hợp lệ.",
        status: 401,
      }).success,
    ).toBe(true);
  });
});

describe("chunkDocumentUnits hierarchical document chunker", () => {
  it("groups PDF units by outline chapters and formats [UNIT p.N] headers", () => {
    const units: DocumentUnit[] = [
      makeUnit(1, "Nội dung giới thiệu tổng quan hệ thống.", { heading: "Giới thiệu" }),
      makeUnit(2, "Chi tiết bài toán phân tích tài liệu dài."),
      makeUnit(3, "Kiến trúc đồng bộ tọa độ chuẩn hóa 0..1.", { heading: "Kiến trúc lõi" }),
      makeUnit(4, "Thuật toán căn chỉnh trích dẫn fuzzy token window."),
      makeUnit(5, "Đánh giá hiệu năng trên tập tài liệu thực tế.", { heading: "Đánh giá" }),
    ];
    const outline: DocumentOutlineItem[] = [
      { title: "Phần 1: Giới thiệu", unitIndex: 1, level: 0 },
      { title: "Phần 2: Kiến trúc lõi", unitIndex: 3, level: 0 },
      { title: "Phần 3: Đánh giá", unitIndex: 5, level: 0 },
    ];

    const result = chunkDocumentUnits(units, {
      format: "pdf",
      outline,
    });

    expect(result.chunks).toHaveLength(3);
    expect(result.chunks[0].sectionTitle).toBe("Phần 1: Giới thiệu");
    expect(result.chunks[0].unitRange).toEqual([1, 2]);
    expect(result.chunks[1].sectionTitle).toBe("Phần 2: Kiến trúc lõi");
    expect(result.chunks[1].unitRange).toEqual([3, 4]);
    expect(result.chunks[2].sectionTitle).toBe("Phần 3: Đánh giá");
    expect(result.chunks[2].unitRange).toEqual([5, 5]);
    expect(result.chunks[0].formattedPromptBlock).toContain("[UNIT p.1]");
    expect(result.chunks[1].formattedPromptBlock).toContain("[UNIT p.3]");
    expect(formatUnitTag("pdf", 14)).toBe("[UNIT p.14]");
    expect(formatUnitTag("pptx", 8)).toBe("[UNIT sl.08]");
  });

  it("formats PPTX slides as [UNIT sl.XX] including Speaker Notes", () => {
    const units: DocumentUnit[] = [
      makeUnit(1, "Tóm tắt mục tiêu quý 4.", {
        heading: "Tổng quan Q4",
        speakerNotes: "Nhấn mạnh chỉ số giữ chân người dùng tăng 18%.",
      }),
      makeUnit(8, "Kiến trúc đường ống streaming NDJSON.", {
        heading: "Streaming Pipeline",
        speakerNotes: "Giải thích ngưỡng throttle 120ms giúp giảm re-render.",
      }),
    ];

    const result = chunkDocumentUnits(units, { format: "pptx" });
    expect(result.chunks).toHaveLength(1);
    const block = result.chunks[0].formattedPromptBlock;
    expect(block).toContain("[UNIT sl.01]");
    expect(block).toContain("[UNIT sl.08]");
    expect(block).toContain("Speaker Notes");
    expect(block).toContain("ngưỡng throttle 120ms");
    expect(result.selectedUnits[1].speakerNotes).toContain("ngưỡng throttle 120ms");
  });

  it("respects V1 soft caps (100 PDF pages / 80 PPTX slides) and user-selected unitRange", () => {
    const manyPdfPages = Array.from({ length: 120 }, (_, i) =>
      makeUnit(i + 1, `Trang số ${i + 1} có nội dung phân tích ngắn gọn.`),
    );

    const cappedPdf = chunkDocumentUnits(manyPdfPages, { format: "pdf" });
    expect(cappedPdf.truncatedBySoftCap).toBe(true);
    expect(cappedPdf.selectedUnits).toHaveLength(100);
    expect(cappedPdf.appliedUnitRange).toEqual([1, 100]);

    const rangedPdf = chunkDocumentUnits(manyPdfPages, {
      format: "pdf",
      unitRange: [15, 24],
    });
    expect(rangedPdf.truncatedBySoftCap).toBe(false);
    expect(rangedPdf.selectedUnits).toHaveLength(10);
    expect(rangedPdf.appliedUnitRange).toEqual([15, 24]);
    expect(rangedPdf.selectedUnits[0].unitIndex).toBe(15);
    expect(rangedPdf.selectedUnits[9].unitIndex).toBe(24);

    const manySlides = Array.from({ length: 95 }, (_, i) =>
      makeUnit(i + 1, `Slide số ${i + 1} trình bày ý chính.`),
    );
    const cappedPptx = chunkDocumentUnits(manySlides, { format: "pptx" });
    expect(cappedPptx.truncatedBySoftCap).toBe(true);
    expect(cappedPptx.selectedUnits).toHaveLength(80);
  });

  it("sub-splits oversized sections on unit boundaries and enforces total char budget", () => {
    const denseUnits = Array.from({ length: 8 }, (_, i) =>
      makeUnit(i + 1, `Đoạn ${i + 1}: ` + "Kiến thức cốt lõi. ".repeat(150)),
    );

    const result = chunkDocumentUnits(denseUnits, {
      format: "pdf",
      maxChunkChars: 5_000,
      maxTotalChars: 12_000,
    });

    expect(result.chunks.length).toBeGreaterThanOrEqual(2);
    expect(result.truncatedByCharBudget).toBe(true);
    expect(result.totalChars).toBeLessThanOrEqual(12_000);
    for (const chunk of result.chunks) {
      expect(chunk.charCount).toBeLessThanOrEqual(5_500);
    }
  });
});
