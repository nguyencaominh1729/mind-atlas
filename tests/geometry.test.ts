import { describe, expect, it } from "vitest";
import { alignQuoteToAnchors } from "@/lib/parsers/anchor-aligner";
import {
  buildUnitPlainTextAndSpans,
  clamp01,
  composeGroupTransform,
  emuRectToNormalizedRect,
  filterRepeatedHeaderFooter,
  IDENTITY_GROUP_TRANSFORM,
  mergeLineRects,
  normalizeRect,
  pdfItemToNormalizedRect,
  sortPdfItemsReadingOrder,
  type PositionedTextFragment,
} from "@/lib/parsers/geometry";
import type { DocumentUnit } from "@/types/atlas";

function makeTwoColumnUnit(): DocumentUnit {
  // Deliberately interleaved in raw PDF extraction order (left and right lines mixed)
  const rawItems: PositionedTextFragment[] = [
    // Full-width title
    {
      text: "Spatial Knowledge Synthesis in Long Documents",
      rect: normalizeRect({ x: 0.12, y: 0.08, w: 0.76, h: 0.032 }),
    },
    // Row 1: left then right
    {
      text: "Column one introduces the",
      rect: normalizeRect({ x: 0.06, y: 0.18, w: 0.36, h: 0.022 }),
    },
    {
      text: "Column two explains how the",
      rect: normalizeRect({ x: 0.54, y: 0.18, w: 0.36, h: 0.022 }),
    },
    // Row 2: left then right
    {
      text: "foundational parsing algo-",
      rect: normalizeRect({ x: 0.06, y: 0.22, w: 0.36, h: 0.022 }),
    },
    {
      text: "bidirectional anchor system",
      rect: normalizeRect({ x: 0.54, y: 0.22, w: 0.36, h: 0.022 }),
    },
    // Row 3: left then right
    {
      text: "rithm for structured notes.",
      rect: normalizeRect({ x: 0.06, y: 0.26, w: 0.35, h: 0.022 }),
    },
    {
      text: "maps quotes to normalized boxes.",
      rect: normalizeRect({ x: 0.54, y: 0.26, w: 0.38, h: 0.022 }),
    },
    // Row 4: Vietnamese text in left, more English in right
    {
      text: "Hệ thống lập bản đồ tri thức",
      rect: normalizeRect({ x: 0.06, y: 0.32, w: 0.37, h: 0.022 }),
    },
    {
      text: "Precise citation verification",
      rect: normalizeRect({ x: 0.54, y: 0.32, w: 0.36, h: 0.022 }),
    },
    {
      text: "giữ nguyên dấu tiếng Việt chuẩn xác.",
      rect: normalizeRect({ x: 0.06, y: 0.36, w: 0.38, h: 0.022 }),
    },
    {
      text: "eliminates hallucinated pages.",
      rect: normalizeRect({ x: 0.54, y: 0.36, w: 0.35, h: 0.022 }),
    },
  ];

  const ordered = sortPdfItemsReadingOrder(rawItems);
  const { plainText, spans } = buildUnitPlainTextAndSpans(ordered);

  return {
    unitIndex: 1,
    aspectRatio: 8.5 / 11,
    heading: "Spatial Knowledge Synthesis in Long Documents",
    plainText,
    spans,
  };
}

describe("geometry normalization & layout math", () => {
  it("clamps scalars and rects strictly inside [0, 1] with x+w<=1 and y+h<=1", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);

    const overflow = normalizeRect({ x: 0.85, y: 0.9, w: 0.4, h: 0.25 });
    expect(overflow.x).toBe(0.85);
    expect(overflow.y).toBe(0.9);
    expect(overflow.x + overflow.w).toBeLessThanOrEqual(1);
    expect(overflow.y + overflow.h).toBeLessThanOrEqual(1);

    const negativeOrigin = normalizeRect({ x: -0.1, y: -0.05, w: 0.3, h: 0.2 });
    expect(negativeOrigin.x).toBe(0);
    expect(negativeOrigin.y).toBe(0);
    expect(negativeOrigin.w).toBeCloseTo(0.2, 5);
    expect(negativeOrigin.h).toBeCloseTo(0.15, 5);
  });

  it("converts PDF viewport + TextItem transforms to top-left normalized [0, 1] rects", () => {
    // Standard 612 x 792 US Letter viewport (scale = 1, y-axis flipped)
    const viewportTransform = [1, 0, 0, -1, 0, 792];
    // Text baseline at PDF (61.2, 692), font size 12, width 122.4
    const itemTransform = [12, 0, 0, 12, 61.2, 692];

    const rect = pdfItemToNormalizedRect(
      viewportTransform,
      itemTransform,
      122.4,
      12,
      612,
      792,
    );

    expect(rect.x).toBeCloseTo(61.2 / 612, 4);
    // Viewport baseline y = 792 - 692 = 100; top = 100 - 12 = 88
    expect(rect.y).toBeCloseTo(88 / 792, 4);
    expect(rect.w).toBeCloseTo(122.4 / 612, 4);
    expect(rect.h).toBeCloseTo(12 / 792, 4);
    expect(rect.x + rect.w).toBeLessThanOrEqual(1);
    expect(rect.y + rect.h).toBeLessThanOrEqual(1);
  });

  it("converts OOXML EMUs with nested group transforms to normalized [0, 1] rects", () => {
    const slideCx = 12_192_000;
    const slideCy = 6_858_000;

    const outer = composeGroupTransform(IDENTITY_GROUP_TRANSFORM, {
      offX: 1_000_000,
      offY: 500_000,
      extCx: 6_000_000,
      extCy: 3_000_000,
      chOffX: 0,
      chOffY: 0,
      chExtCx: 3_000_000,
      chExtCy: 1_500_000,
    });

    // Shape inside group at child (500_000, 250_000) with size (1_000_000, 500_000)
    // Scale factor is 2x in both axes -> slide coords: x=2_000_000, y=1_000_000, cx=2_000_000, cy=1_000_000
    const rect = emuRectToNormalizedRect(
      500_000,
      250_000,
      1_000_000,
      500_000,
      slideCx,
      slideCy,
      outer,
    );

    expect(rect.x).toBeCloseTo(2_000_000 / slideCx, 5);
    expect(rect.y).toBeCloseTo(1_000_000 / slideCy, 5);
    expect(rect.w).toBeCloseTo(2_000_000 / slideCx, 5);
    expect(rect.h).toBeCloseTo(1_000_000 / slideCy, 5);
  });

  it("orders 2-column PDF fragments without interleaving left and right columns", () => {
    const unit = makeTwoColumnUnit();

    const titlePos = unit.plainText.indexOf("Spatial Knowledge Synthesis");
    const leftStart = unit.plainText.indexOf("Column one introduces");
    const leftEnd = unit.plainText.indexOf("tiếng Việt chuẩn xác.");
    const rightStart = unit.plainText.indexOf("Column two explains");
    const rightEnd = unit.plainText.indexOf("eliminates hallucinated pages.");

    expect(titlePos).toBeGreaterThanOrEqual(0);
    expect(leftStart).toBeGreaterThan(titlePos);
    expect(leftEnd).toBeGreaterThan(leftStart);
    expect(rightStart).toBeGreaterThan(leftEnd);
    expect(rightEnd).toBeGreaterThan(rightStart);
  });

  it("filters repeated running headers and footers across pages while keeping body content", () => {
    const pages: PositionedTextFragment[][] = [1, 2, 3, 4].map((pageNum) => [
      {
        text: "Journal of Cognitive Architecture — 2026",
        rect: normalizeRect({ x: 0.1, y: 0.02, w: 0.6, h: 0.02 }),
      },
      {
        text: `Unique paragraph content for page ${pageNum}.`,
        rect: normalizeRect({ x: 0.1, y: 0.25, w: 0.7, h: 0.025 }),
      },
      {
        text: `Page ${pageNum} of 4`,
        rect: normalizeRect({ x: 0.42, y: 0.95, w: 0.16, h: 0.02 }),
      },
    ]);

    const cleaned = filterRepeatedHeaderFooter(pages);
    expect(cleaned).toHaveLength(4);
    for (let i = 0; i < cleaned.length; i++) {
      expect(cleaned[i]).toHaveLength(1);
      expect(cleaned[i][0].text).toContain(`Unique paragraph content for page ${i + 1}`);
    }
  });

  it("merges adjacent rects on the same visual line while preserving separate lines", () => {
    const merged = mergeLineRects([
      normalizeRect({ x: 0.1, y: 0.2, w: 0.12, h: 0.02 }),
      normalizeRect({ x: 0.23, y: 0.201, w: 0.15, h: 0.02 }),
      normalizeRect({ x: 0.1, y: 0.25, w: 0.2, h: 0.02 }),
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0].x).toBeCloseTo(0.1, 4);
    expect(merged[0].w).toBeCloseTo(0.28, 4);
    expect(merged[1].y).toBeCloseTo(0.25, 4);
  });
});

describe("anchor-aligner quote matching", () => {
  it("case 1: joins hyphenated line-break words (algo-\\nrithm) and highlights both lines", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "foundational parsing algorithm for structured notes",
    );

    expect(res.rects.length).toBeGreaterThanOrEqual(2);
    expect(res.confidence).toBeGreaterThanOrEqual(0.9);
    for (const r of res.rects) {
      expect(r.x).toBeLessThan(0.5);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
    }
  });

  it("case 2: matches quotes with minor punctuation or whitespace discrepancies via fuzzy token window", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "Column two explains: how the bidirectional anchor system — maps quotes to normalized boxes!",
    );

    expect(res.rects.length).toBeGreaterThan(0);
    expect(res.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it("case 3: preserves Vietnamese diacritics and highlights exact accented lines", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "Hệ thống lập bản đồ tri thức giữ nguyên dấu tiếng Việt chuẩn xác",
    );

    expect(res.rects.length).toBe(2);
    expect(res.confidence).toBeGreaterThanOrEqual(0.92);
    expect(res.rects[0].y).toBeCloseTo(0.32, 2);
    expect(res.rects[1].y).toBeCloseTo(0.36, 2);
  });

  it("case 4: locates a quote in column 2 exclusively in the right-hand x >= 0.5 region", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "Precise citation verification eliminates hallucinated pages.",
    );

    expect(res.rects.length).toBe(2);
    expect(res.confidence).toBeGreaterThanOrEqual(0.95);
    for (const r of res.rects) {
      expect(r.x).toBeGreaterThanOrEqual(0.5);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
    }
  });

  it("case 5: returns empty rects and zero confidence for non-existent quotes (no random highlighting)", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "Quantum thermodynamics of submarine volcanic vents in Europa",
    );

    expect(res.rects).toEqual([]);
    expect(res.confidence).toBe(0);
  });

  it("case 6: merges adjacent spans on the same line into a single clean highlight box", () => {
    const fragments: PositionedTextFragment[] = [
      { text: "MindAtlas", rect: normalizeRect({ x: 0.1, y: 0.4, w: 0.12, h: 0.024 }) },
      { text: "grounds", rect: normalizeRect({ x: 0.23, y: 0.4, w: 0.1, h: 0.024 }) },
      { text: "every", rect: normalizeRect({ x: 0.34, y: 0.4, w: 0.07, h: 0.024 }) },
      { text: "citation.", rect: normalizeRect({ x: 0.42, y: 0.4, w: 0.1, h: 0.024 }) },
    ];
    const { plainText, spans } = buildUnitPlainTextAndSpans(fragments);
    const unit: DocumentUnit = {
      unitIndex: 2,
      aspectRatio: 16 / 9,
      plainText,
      spans,
    };

    const res = alignQuoteToAnchors(unit, "MindAtlas grounds every citation.");
    expect(res.rects).toHaveLength(1);
    expect(res.rects[0].x).toBeCloseTo(0.1, 3);
    expect(res.rects[0].x + res.rects[0].w).toBeCloseTo(0.52, 3);
    expect(res.confidence).toBe(1);
  });

  it("case 7: falls back to fuzzy token window when a word is slightly altered or omitted", () => {
    const unit = makeTwoColumnUnit();
    const res = alignQuoteToAnchors(
      unit,
      "bidirectional anchor system maps quote into normalized boxes",
    );

    expect(res.rects.length).toBeGreaterThanOrEqual(2);
    expect(res.confidence).toBeGreaterThanOrEqual(0.72);
    expect(res.confidence).toBeLessThan(1);
    for (const r of res.rects) {
      expect(r.x).toBeGreaterThanOrEqual(0.5);
    }
  });
});
