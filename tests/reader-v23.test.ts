import { describe, expect, it } from "vitest";
import { searchDocumentUnits } from "@/lib/reader/in-doc-search";
import {
  clampPageNumber,
  computeReaderFitScale,
  inverseTransformNormalizedRectFromRotation,
  normalizeRotation,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  READER_ZOOM_PRESETS,
  stepReaderZoom,
  transformNormalizedRectForRotation,
  type ReaderRotation,
  type ReaderZoomMode,
} from "@/lib/reader/reader-controls";
import type { DocumentUnit, NormalizedRect } from "@/types/atlas";

function expectRectCloseTo(
  actual: NormalizedRect,
  expected: NormalizedRect,
  epsilon = 1e-6,
): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(epsilon);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(epsilon);
  expect(Math.abs(actual.w - expected.w)).toBeLessThan(epsilon);
  expect(Math.abs(actual.h - expected.h)).toBeLessThan(epsilon);
}

function expectRectInUnitBounds(rect: NormalizedRect): void {
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.w).toBeGreaterThanOrEqual(0);
  expect(rect.h).toBeGreaterThanOrEqual(0);
  expect(rect.x).toBeLessThanOrEqual(1);
  expect(rect.y).toBeLessThanOrEqual(1);
  expect(rect.x + rect.w).toBeLessThanOrEqual(1 + 1e-9);
  expect(rect.y + rect.h).toBeLessThanOrEqual(1 + 1e-9);
}

describe("v2.3 — reader-controls: pagination & zoom helpers", () => {
  it("clamps 1-based page numbers safely across numbers, strings, and invalid inputs", () => {
    expect(clampPageNumber(1, 12)).toBe(1);
    expect(clampPageNumber(7, 12)).toBe(7);
    expect(clampPageNumber(12, 12)).toBe(12);
    expect(clampPageNumber(0, 12)).toBe(1);
    expect(clampPageNumber(-9, 12)).toBe(1);
    expect(clampPageNumber(99, 12)).toBe(12);
    expect(clampPageNumber(4.9, 12)).toBe(4);

    // String input from jump-to-page input field
    expect(clampPageNumber("5", 12)).toBe(5);
    expect(clampPageNumber("  15 ", 12)).toBe(12);
    expect(clampPageNumber("-3", 12)).toBe(1);
    expect(clampPageNumber("", 12)).toBe(1);
    expect(clampPageNumber("abc", 12)).toBe(1);
    expect(clampPageNumber("abc", 12, 6)).toBe(6);

    // Non-finite and degenerate totals
    expect(clampPageNumber(Number.NaN, 12)).toBe(1);
    expect(clampPageNumber(Number.POSITIVE_INFINITY, 12)).toBe(1);
    expect(clampPageNumber(3, 0)).toBe(1);
    expect(clampPageNumber(3, -5)).toBe(1);
  });

  it("exposes exact zoom presets and steps smoothly within 0.5..3.0", () => {
    expect(READER_ZOOM_PRESETS).toEqual([0.75, 1, 1.25, 1.5, 2]);
    expect(READER_ZOOM_MIN).toBe(0.5);
    expect(READER_ZOOM_MAX).toBe(3.0);

    // Stepping up from 1.0 walks cleanly up to 3.0 and clamps
    let z = 1;
    const walkedUp: number[] = [];
    for (let i = 0; i < 12; i++) {
      const next = stepReaderZoom(z, "in");
      expect(next).toBeGreaterThanOrEqual(z);
      expect(next).toBeLessThanOrEqual(3.0);
      walkedUp.push(next);
      z = next;
    }
    expect(z).toBe(3.0);
    expect(walkedUp).toContain(1.25);
    expect(walkedUp).toContain(1.5);
    expect(walkedUp).toContain(2);
    expect(stepReaderZoom(3.0, "in")).toBe(3.0);

    // Stepping down from 1.0 walks cleanly down to 0.5 and clamps
    let down = 1;
    const walkedDown: number[] = [];
    for (let i = 0; i < 10; i++) {
      const next = stepReaderZoom(down, "out");
      expect(next).toBeLessThanOrEqual(down);
      expect(next).toBeGreaterThanOrEqual(0.5);
      walkedDown.push(next);
      down = next;
    }
    expect(down).toBe(0.5);
    expect(walkedDown).toContain(0.75);
    expect(stepReaderZoom(0.5, "out")).toBe(0.5);

    // Intermediate arbitrary fit scale steps cleanly to neighboring stops
    expect(stepReaderZoom(0.83, "in")).toBe(1);
    expect(stepReaderZoom(0.83, "out")).toBe(0.75);
    expect(stepReaderZoom(Number.NaN, "in")).toBeGreaterThan(1);
  });

  it("computes fit-width and fit-page scales accurately for portrait and landscape pages", () => {
    const modeWidth: ReaderZoomMode = "fit-width";
    const modePage: ReaderZoomMode = "fit-page";

    // Portrait A4 page (600x800) inside 480x700 viewport
    const fitW = computeReaderFitScale(
      modeWidth,
      { width: 480, height: 700 },
      { width: 600, height: 800 },
    );
    expect(fitW).toBeCloseTo(0.8, 3);

    // Portrait A4 (600x800) inside wide but short viewport (900x600): fit-page is height-limited
    const fitPHeightLimited = computeReaderFitScale(
      modePage,
      { width: 900, height: 600 },
      { width: 600, height: 800 },
    );
    expect(fitPHeightLimited).toBeCloseTo(0.75, 3);

    // Landscape 16:9 slide (800x450) inside narrow tall viewport (400x900): fit-page is width-limited
    const fitPWidthLimited = computeReaderFitScale(
      modePage,
      { width: 400, height: 900 },
      { width: 800, height: 450 },
    );
    expect(fitPWidthLimited).toBeCloseTo(0.5, 3);

    // Custom mode & invalid dimensions fall back safely
    expect(
      computeReaderFitScale(
        "custom",
        { width: 500, height: 600 },
        { width: 600, height: 800 },
      ),
    ).toBe(1);
    expect(
      computeReaderFitScale(
        "fit-width",
        { width: 0, height: 600 },
        { width: 600, height: 800 },
      ),
    ).toBe(1);
    expect(
      computeReaderFitScale(
        "fit-page",
        { width: 500, height: 600 },
        { width: 0, height: 800 },
      ),
    ).toBe(1);

    // Clamps extreme enlargement to READER_ZOOM_MAX (3.0)
    expect(
      computeReaderFitScale(
        "fit-width",
        { width: 4000, height: 2000 },
        { width: 400, height: 600 },
      ),
    ).toBe(READER_ZOOM_MAX);
  });
});

describe("v2.3 — reader-controls: PDF rotation & 0..1 rect transforms", () => {
  it("normalizes arbitrary positive, negative, and non-finite rotation degrees to 0|90|180|270", () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(90)).toBe(90);
    expect(normalizeRotation(180)).toBe(180);
    expect(normalizeRotation(270)).toBe(270);
    expect(normalizeRotation(360)).toBe(0);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(-180)).toBe(180);
    expect(normalizeRotation(-270)).toBe(90);
    expect(normalizeRotation(-360)).toBe(0);
    expect(normalizeRotation(Number.NaN)).toBe(0);
  });

  it("maps top-left normalized rects accurately across 0 / 90 / 180 / 270 clockwise rotations", () => {
    const headerRect: NormalizedRect = { x: 0.1, y: 0.05, w: 0.6, h: 0.08 };

    expectRectCloseTo(
      transformNormalizedRectForRotation(headerRect, 0),
      headerRect,
    );
    // 90° CW: old top edge becomes right edge, old left becomes top
    expectRectCloseTo(transformNormalizedRectForRotation(headerRect, 90), {
      x: 0.87,
      y: 0.1,
      w: 0.08,
      h: 0.6,
    });
    // 180° CW: mirrored across both axes
    expectRectCloseTo(transformNormalizedRectForRotation(headerRect, 180), {
      x: 0.3,
      y: 0.87,
      w: 0.6,
      h: 0.08,
    });
    // 270° CW: old top edge becomes left edge, old left becomes bottom
    expectRectCloseTo(transformNormalizedRectForRotation(headerRect, 270), {
      x: 0.05,
      y: 0.3,
      w: 0.08,
      h: 0.6,
    });
  });

  it("returns exact original rect after 4× 90° rotations and satisfies inverse(transform(r, deg), deg) === r", () => {
    const sampleRects: NormalizedRect[] = [
      { x: 0.123456, y: 0.234567, w: 0.345678, h: 0.089012 },
      { x: 0, y: 0, w: 0.25, h: 0.1 },
      { x: 0.72, y: 0.81, w: 0.28, h: 0.19 },
      { x: 0.45, y: 0.5, w: 0.04, h: 0.02 },
    ];
    const angles: readonly ReaderRotation[] = [0, 90, 180, 270];

    for (const rect of sampleRects) {
      // 4 consecutive 90° CW rotations return to original rect
      let cursor = rect;
      for (let step = 0; step < 4; step++) {
        cursor = transformNormalizedRectForRotation(cursor, 90);
        expectRectInUnitBounds(cursor);
      }
      expectRectCloseTo(cursor, rect, 1e-6);

      // inverse(transform(r, deg), deg) matches r within < 1e-6 for every angle
      for (const deg of angles) {
        const rotated = transformNormalizedRectForRotation(rect, deg);
        expectRectInUnitBounds(rotated);

        const restored = inverseTransformNormalizedRectFromRotation(rotated, deg);
        expectRectInUnitBounds(restored);
        expectRectCloseTo(restored, rect, 1e-6);
      }
    }
  });

  it("clamps out-of-range rect inputs safely inside [0, 1] at every rotation", () => {
    const messy: NormalizedRect = { x: -0.2, y: 0.9, w: 0.5, h: 0.3 };
    for (const deg of [0, 90, 180, 270] as const) {
      const transformed = transformNormalizedRectForRotation(messy, deg);
      expectRectInUnitBounds(transformed);
      const inverted = inverseTransformNormalizedRectFromRotation(messy, deg);
      expectRectInUnitBounds(inverted);
    }
  });
});

describe("v2.3 — in-doc-search: Vietnamese NFD search & 0..1 rect mapping", () => {
  const sampleUnits: DocumentUnit[] = [
    {
      unitIndex: 1,
      aspectRatio: 0.77,
      heading: "Tiền xử lý dữ liệu",
      plainText:
        "Tiền xử lý dữ liệu và Đường ống Tổng hợp [v2.3] (AI*)\nTiền xử lý giúp sạch hóa nguồn PDF.",
      spans: [
        {
          text: "Tiền xử lý dữ liệu và Đường ống Tổng hợp [v2.3] (AI*)",
          start: 0,
          end: 53,
          rect: { x: 0.08, y: 0.12, w: 0.82, h: 0.03 },
        },
        {
          text: "Tiền xử lý giúp sạch hóa nguồn PDF.",
          start: 54,
          end: 89,
          rect: { x: 0.08, y: 0.18, w: 0.64, h: 0.03 },
        },
      ],
    },
    {
      unitIndex: 2,
      aspectRatio: 0.77,
      heading: "Trang PDF scan đã OCR",
      plainText: "Bản quét OCR xác nhận đường ống tổng hợp hoạt động với ký tự ? và \\.",
      ocrProcessed: true,
      spans: [
        {
          text: "Bản quét OCR xác nhận đường ống tổng hợp hoạt động với ký tự ? và \\.",
          start: 0,
          end: 68,
          rect: { x: 0.1, y: 0.35, w: 0.78, h: 0.04 },
        },
      ],
    },
    {
      unitIndex: 3,
      aspectRatio: 16 / 9,
      heading: "Slide PPTX",
      plainText:
        "Kiến trúc Tri thức Không gian\nTài liệu PowerPoint áp dụng tiền xử lý cục bộ và đối chiếu nhiều nguồn.",
      spans: [
        {
          text: "Kiến trúc Tri thức Không gian",
          start: 0,
          end: 29,
          rect: { x: 0.06, y: 0.08, w: 0.88, h: 0.14 },
        },
        {
          text: "Tài liệu PowerPoint áp dụng tiền xử lý cục bộ và đối chiếu nhiều nguồn.",
          start: 30,
          end: 101,
          rect: { x: 0.06, y: 0.3, w: 0.88, h: 0.22 },
        },
      ],
    },
  ];

  it("matches Vietnamese text case-insensitively with and without diacritics across multiple units", () => {
    const matches = searchDocumentUnits(sampleUnits, "tien xu ly");
    expect(matches).toHaveLength(3);

    // Two matches on unit 1, one match on unit 3 (PPTX)
    expect(matches[0].unitIndex).toBe(1);
    expect(matches[0].matchIndexInUnit).toBe(0);
    expect(matches[0].snippet).toContain("Tiền xử lý");
    expect(matches[0].rects.length).toBeGreaterThan(0);

    expect(matches[1].unitIndex).toBe(1);
    expect(matches[1].matchIndexInUnit).toBe(1);
    expect(matches[1].rects.length).toBeGreaterThan(0);

    expect(matches[2].unitIndex).toBe(3);
    expect(matches[2].matchIndexInUnit).toBe(0);
    expect(matches[2].snippet).toContain("tiền xử lý");
    expect(matches[2].rects.length).toBeGreaterThan(0);

    // Every id is unique and every rect is normalized inside [0, 1]
    const uniqueIds = new Set(matches.map((m) => m.id));
    expect(uniqueIds.size).toBe(matches.length);
    for (const match of matches) {
      for (const rect of match.rects) {
        expectRectInUnitBounds(rect);
        expect(rect.w).toBeGreaterThan(0);
        expect(rect.h).toBeGreaterThan(0);
      }
    }
  });

  it("maps đ/Đ accurately and works identically on OCR'd PDF units and accented queries", () => {
    const matchesNoDiacritic = searchDocumentUnits(sampleUnits, "duong ong tong hop");
    expect(matchesNoDiacritic).toHaveLength(2);
    expect(matchesNoDiacritic.map((m) => m.unitIndex)).toEqual([1, 2]);
    expect(matchesNoDiacritic[1].rects.length).toBeGreaterThan(0);

    const matchesWithDiacritic = searchDocumentUnits(sampleUnits, "ĐƯỜNG ỐNG TỔNG HỢP");
    expect(matchesWithDiacritic).toHaveLength(2);
    expect(matchesWithDiacritic.map((m) => m.unitIndex)).toEqual([1, 2]);
  });

  it("handles NFD-decomposed Vietnamese text and matches spanning multiple PDF spans", () => {
    const nfdText = "Kiến trúc".normalize("NFD") + " " + "tri thức".normalize("NFD");
    const splitSpanUnit: DocumentUnit = {
      unitIndex: 4,
      aspectRatio: 0.77,
      plainText: nfdText,
      spans: [
        {
          text: "Kiến trúc".normalize("NFD"),
          start: 0,
          end: "Kiến trúc".normalize("NFD").length,
          rect: { x: 0.1, y: 0.2, w: 0.2, h: 0.03 },
        },
        {
          text: "tri thức".normalize("NFD"),
          start: "Kiến trúc".normalize("NFD").length + 1,
          end: nfdText.length,
          rect: { x: 0.31, y: 0.2, w: 0.18, h: 0.03 },
        },
      ],
    };

    const hits = searchDocumentUnits([splitSpanUnit], "kien truc tri thuc");
    expect(hits).toHaveLength(1);
    expect(hits[0].rects.length).toBeGreaterThan(0);
    // Adjacent spans on the same line should merge cleanly across both spans
    const merged = hits[0].rects[0];
    expectRectInUnitBounds(merged);
    expect(merged.x).toBeCloseTo(0.1, 2);
    expect(merged.x + merged.w).toBeCloseTo(0.49, 2);
  });

  it("handles empty queries and regex metacharacters safely without throwing", () => {
    expect(searchDocumentUnits(sampleUnits, "")).toEqual([]);
    expect(searchDocumentUnits(sampleUnits, "   \t\n  ")).toEqual([]);
    expect(searchDocumentUnits([], "tien xu ly")).toEqual([]);

    const bracketHits = searchDocumentUnits(sampleUnits, "[v2.3] (AI*)");
    expect(bracketHits).toHaveLength(1);
    expect(bracketHits[0].unitIndex).toBe(1);

    const backslashHits = searchDocumentUnits(sampleUnits, "? va \\");
    expect(backslashHits).toHaveLength(1);
    expect(backslashHits[0].unitIndex).toBe(2);

    // Unbalanced regex brackets/escapes must never throw
    expect(() => searchDocumentUnits(sampleUnits, "[(*?\\")).not.toThrow();
    expect(searchDocumentUnits(sampleUnits, "[(*?\\")).toEqual([]);
  });
});
