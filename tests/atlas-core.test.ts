import { describe, expect, it } from "vitest";
import {
  computeContentHash,
  detectFileFormat,
  evaluateSoftLimits,
} from "@/lib/db/atlas-repository";
import {
  atlasDocumentSchema,
  atlasGraphRecordSchema,
  documentUnitSchema,
  normalizedRectSchema,
  V1_SOFT_LIMITS,
} from "@/types/atlas";

describe("atlas-core schemas, hashing, and V1 soft limits", () => {
  it("validates NormalizedRect bounds strictly with Zod v4", () => {
    expect(normalizedRectSchema.safeParse({ x: 0.2, y: 0.3, w: 0.5, h: 0.4 }).success).toBe(
      true,
    );
    expect(normalizedRectSchema.safeParse({ x: 0.8, y: 0.1, w: 0.3, h: 0.2 }).success).toBe(
      false,
    );
    expect(normalizedRectSchema.safeParse({ x: 0.1, y: 0.9, w: 0.2, h: 0.2 }).success).toBe(
      false,
    );
  });

  it("validates canonical AtlasDocument, DocumentUnit, and AtlasGraphRecord schemas", () => {
    const doc = atlasDocumentSchema.parse({
      id: "doc_1",
      title: "Sample Lecture",
      fileName: "sample.pdf",
      format: "pdf",
      mimeType: "application/pdf",
      byteSize: 4096,
      contentHash: "a".repeat(64),
      unitCount: 1,
      language: "vi",
      parseStatus: "ready",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      outline: [{ title: "Chương 1", unitIndex: 1, level: 0 }],
    });
    expect(doc.format).toBe("pdf");

    const unit = documentUnitSchema.parse({
      unitIndex: 1,
      aspectRatio: 16 / 9,
      heading: "Chương 1",
      plainText: "Nội dung mẫu",
      spans: [
        {
          text: "Nội dung mẫu",
          start: 0,
          end: 12,
          rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.05 },
        },
      ],
    });
    expect(unit.spans).toHaveLength(1);

    const graph = atlasGraphRecordSchema.parse({
      documentId: "doc_1",
      version: 1,
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      updatedAt: 1700000000000,
    });
    expect(graph.version).toBe(1);
  });

  it("computes deterministic SHA-256 hex digest for deduplication", async () => {
    const bytesA = new TextEncoder().encode("MindAtlas content payload");
    const bytesB = new TextEncoder().encode("MindAtlas content payload");
    const bytesC = new TextEncoder().encode("MindAtlas different payload");

    const hashA = await computeContentHash(bytesA);
    const hashB = await computeContentHash(bytesB);
    const hashC = await computeContentHash(bytesC);

    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
  });

  it("detects supported PDF/PPTX file formats and rejects unsupported extensions", () => {
    expect(detectFileFormat("lecture.PDF")).toEqual({
      format: "pdf",
      mimeType: "application/pdf",
    });
    expect(detectFileFormat("deck.pptx")).toEqual({
      format: "pptx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    expect(detectFileFormat("notes.docx")).toBeNull();
  });

  it("enforces V1 soft limits (100 PDF pages / 80 PPTX slides / 25 MB)", () => {
    const okPdf = evaluateSoftLimits({
      format: "pdf",
      byteSize: 10 * 1024 * 1024,
      unitCount: 100,
    });
    expect(okPdf.exceeded).toBe(false);

    const largePdf = evaluateSoftLimits({
      format: "pdf",
      byteSize: V1_SOFT_LIMITS.maxFileBytes + 1,
      unitCount: 145,
    });
    expect(largePdf.exceeded).toBe(true);
    expect(largePdf.reasons.length).toBe(2);
    expect(largePdf.defaultRange).toEqual([1, 100]);

    const largePptx = evaluateSoftLimits({
      format: "pptx",
      byteSize: 5 * 1024 * 1024,
      unitCount: 95,
    });
    expect(largePptx.exceeded).toBe(true);
    expect(largePptx.reasons.length).toBe(1);
    expect(largePptx.defaultRange).toEqual([1, 80]);
  });
});
