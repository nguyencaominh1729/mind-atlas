import type { NormalizedRect, TextSpanGeometry } from "@/types/atlas";

export interface PositionedTextFragment {
  text: string;
  rect: NormalizedRect;
}

export interface GroupTransform {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

export interface GroupFrameEmu {
  offX: number;
  offY: number;
  extCx: number;
  extCy: number;
  chOffX: number;
  chOffY: number;
  chExtCx: number;
  chExtCy: number;
}

export const IDENTITY_GROUP_TRANSFORM: GroupTransform = {
  scaleX: 1,
  scaleY: 1,
  offsetX: 0,
  offsetY: 0,
};

const PRECISION_FACTOR = 1_000_000;

function roundCoord(value: number): number {
  return Math.round(value * PRECISION_FACTOR) / PRECISION_FACTOR;
}

/**
 * Clamps any numeric value safely into the closed unit interval [0, 1].
 */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Normalizes and clips a bounding box strictly into unit space [0, 1],
 * guaranteeing 0 <= x, y, w, h <= 1, x + w <= 1, and y + h <= 1.
 */
export function normalizeRect(raw: {
  x: number;
  y: number;
  w: number;
  h: number;
}): NormalizedRect {
  const safeX = Number.isFinite(raw.x) ? raw.x : 0;
  const safeY = Number.isFinite(raw.y) ? raw.y : 0;
  const safeW = Number.isFinite(raw.w) ? Math.max(0, raw.w) : 0;
  const safeH = Number.isFinite(raw.h) ? Math.max(0, raw.h) : 0;

  const x1 = clamp01(safeX);
  const y1 = clamp01(safeY);
  const x2 = clamp01(safeX + safeW);
  const y2 = clamp01(safeY + safeH);

  const rx = roundCoord(x1);
  const ry = roundCoord(y1);
  const rw = Math.min(roundCoord(Math.max(0, x2 - x1)), roundCoord(1 - rx));
  const rh = Math.min(roundCoord(Math.max(0, y2 - y1)), roundCoord(1 - ry));

  return {
    x: rx,
    y: ry,
    w: Math.max(0, rw),
    h: Math.max(0, rh),
  };
}

/**
 * Multiplies two 2D affine transformation matrices [a, b, c, d, e, f].
 * Equivalent to pdfjs.Util.transform(m1, m2) without importing pdfjs-dist.
 */
export function multiplyTransform(
  m1: readonly number[],
  m2: readonly number[],
): [number, number, number, number, number, number] {
  const a1 = m1[0] ?? 1;
  const b1 = m1[1] ?? 0;
  const c1 = m1[2] ?? 0;
  const d1 = m1[3] ?? 1;
  const e1 = m1[4] ?? 0;
  const f1 = m1[5] ?? 0;

  const a2 = m2[0] ?? 1;
  const b2 = m2[1] ?? 0;
  const c2 = m2[2] ?? 0;
  const d2 = m2[3] ?? 1;
  const e2 = m2[4] ?? 0;
  const f2 = m2[5] ?? 0;

  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/**
 * Maps a PDF TextItem's user-space transform and dimensions into top-left
 * normalized [0, 1] viewport coordinates.
 */
export function pdfItemToNormalizedRect(
  viewportTransform: readonly number[],
  itemTransform: readonly number[],
  itemWidth: number,
  itemHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): NormalizedRect {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }

  const txm = multiplyTransform(viewportTransform, itemTransform);
  const vpScaleX = Math.hypot(viewportTransform[0] ?? 1, viewportTransform[1] ?? 0);
  const vpScaleY = Math.hypot(viewportTransform[2] ?? 0, viewportTransform[3] ?? 1);

  const fontHeight =
    Math.hypot(txm[2], txm[3]) ||
    Math.hypot(txm[0], txm[1]) ||
    Math.abs(itemHeight) * vpScaleY;

  const pxWidth = Math.max(0, Math.abs(itemWidth) * vpScaleX);
  const pxHeight = Math.max(0, fontHeight);

  const pxX = txm[4];
  const pxY = txm[5] - pxHeight;

  return normalizeRect({
    x: pxX / viewportWidth,
    y: pxY / viewportHeight,
    w: pxWidth / viewportWidth,
    h: pxHeight / viewportHeight,
  });
}

/**
 * Composes a nested OOXML <p:grpSp> child coordinate transform with its parent.
 */
export function composeGroupTransform(
  parent: GroupTransform,
  frame: GroupFrameEmu,
): GroupTransform {
  const localScaleX = frame.chExtCx > 0 ? frame.extCx / frame.chExtCx : 1;
  const localScaleY = frame.chExtCy > 0 ? frame.extCy / frame.chExtCy : 1;
  const localOffsetX = frame.offX - frame.chOffX * localScaleX;
  const localOffsetY = frame.offY - frame.chOffY * localScaleY;

  return {
    scaleX: parent.scaleX * localScaleX,
    scaleY: parent.scaleY * localScaleY,
    offsetX: parent.offsetX + parent.scaleX * localOffsetX,
    offsetY: parent.offsetY + parent.scaleY * localOffsetY,
  };
}

/**
 * Converts OOXML EMU shape coordinates (optionally inside nested <p:grpSp>)
 * into normalized [0, 1] slide coordinates.
 */
export function emuRectToNormalizedRect(
  offX: number,
  offY: number,
  extCx: number,
  extCy: number,
  slideCx: number,
  slideCy: number,
  groupTransform: GroupTransform = IDENTITY_GROUP_TRANSFORM,
): NormalizedRect {
  if (slideCx <= 0 || slideCy <= 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }

  const mappedX = offX * groupTransform.scaleX + groupTransform.offsetX;
  const mappedY = offY * groupTransform.scaleY + groupTransform.offsetY;
  const mappedCx = extCx * groupTransform.scaleX;
  const mappedCy = extCy * groupTransform.scaleY;

  return normalizeRect({
    x: mappedX / slideCx,
    y: mappedY / slideCy,
    w: mappedCx / slideCx,
    h: mappedCy / slideCy,
  });
}

function centerY(rect: NormalizedRect): number {
  return rect.y + rect.h / 2;
}

function centerX(rect: NormalizedRect): number {
  return rect.x + rect.w / 2;
}

function isSameVisualLine(a: NormalizedRect, b: NormalizedRect): boolean {
  const overlapTop = Math.max(a.y, b.y);
  const overlapBottom = Math.min(a.y + a.h, b.y + b.h);
  const overlap = overlapBottom - overlapTop;
  const minH = Math.min(a.h, b.h);
  if (minH > 0 && overlap >= minH * 0.4) {
    return true;
  }
  const tolerance = Math.max(Math.max(a.h, b.h) * 0.55, 0.008);
  return Math.abs(centerY(a) - centerY(b)) <= tolerance;
}

interface VisualLine {
  y: number;
  h: number;
  items: PositionedTextFragment[];
}

function groupIntoVisualLines(items: readonly PositionedTextFragment[]): VisualLine[] {
  const sorted = [...items].sort((a, b) => {
    const dy = a.rect.y - b.rect.y;
    if (Math.abs(dy) > 0.004) return dy;
    return a.rect.x - b.rect.x;
  });

  const lines: VisualLine[] = [];
  for (const item of sorted) {
    let targetLine: VisualLine | null = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const candidate = lines[i];
      if (isSameVisualLine({ x: 0, y: candidate.y, w: 1, h: candidate.h }, item.rect)) {
        targetLine = candidate;
        break;
      }
      if (item.rect.y - (candidate.y + candidate.h) > 0.04) {
        break;
      }
    }

    if (targetLine) {
      targetLine.items.push(item);
      const minY = Math.min(targetLine.y, item.rect.y);
      const maxBottom = Math.max(targetLine.y + targetLine.h, item.rect.y + item.rect.h);
      targetLine.y = minY;
      targetLine.h = maxBottom - minY;
    } else {
      lines.push({
        y: item.rect.y,
        h: item.rect.h,
        items: [item],
      });
    }
  }

  lines.sort((a, b) => a.y - b.y);
  for (const line of lines) {
    line.items.sort((a, b) => a.rect.x - b.rect.x);
  }
  return lines;
}

function sortSingleColumn(items: readonly PositionedTextFragment[]): PositionedTextFragment[] {
  return groupIntoVisualLines(items).flatMap((line) => line.items);
}

function detectTwoColumnGutter(items: readonly PositionedTextFragment[]): number | null {
  if (items.length < 4) return null;

  const candidateGutters = [0.44, 0.46, 0.48, 0.5, 0.52, 0.54, 0.56];
  let bestGutter: number | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const gutter of candidateGutters) {
    let leftCount = 0;
    let rightCount = 0;
    let crossingCount = 0;

    for (const item of items) {
      const rightEdge = item.rect.x + item.rect.w;
      if (rightEdge <= gutter + 0.025) {
        leftCount++;
      } else if (item.rect.x >= gutter - 0.025) {
        rightCount++;
      } else {
        crossingCount++;
      }
    }

    const maxCrossing = Math.max(1, Math.floor(items.length * 0.15));
    if (leftCount >= 2 && rightCount >= 2 && crossingCount <= maxCrossing) {
      const score = Math.min(leftCount, rightCount) - crossingCount * 3;
      if (score > bestScore) {
        bestScore = score;
        bestGutter = gutter;
      }
    }
  }

  return bestGutter;
}

/**
 * Sorts PDF text fragments into true human reading order, detecting 2-column
 * layouts from horizontal coordinate distribution so left- and right-column
 * lines are never interleaved while preserving full-width headers/captions.
 */
export function sortPdfItemsReadingOrder(
  items: readonly PositionedTextFragment[],
): PositionedTextFragment[] {
  const nonEmpty = items.filter((item) => item.text.trim().length > 0);
  if (nonEmpty.length <= 1) return [...nonEmpty];

  const fullWidth: PositionedTextFragment[] = [];
  const narrow: PositionedTextFragment[] = [];

  for (const item of nonEmpty) {
    const rightEdge = item.rect.x + item.rect.w;
    const spansCenter = item.rect.x < 0.42 && rightEdge > 0.58;
    if (item.rect.w > 0.54 || spansCenter) {
      fullWidth.push(item);
    } else {
      narrow.push(item);
    }
  }

  const gutter = detectTwoColumnGutter(narrow);
  if (gutter === null) {
    return sortSingleColumn(nonEmpty);
  }

  const fullWidthLines = groupIntoVisualLines(fullWidth);
  const result: PositionedTextFragment[] = [];

  const emitBand = (bandItems: PositionedTextFragment[]) => {
    if (bandItems.length === 0) return;
    const leftCol: PositionedTextFragment[] = [];
    const rightCol: PositionedTextFragment[] = [];
    for (const item of bandItems) {
      if (centerX(item.rect) < gutter) {
        leftCol.push(item);
      } else {
        rightCol.push(item);
      }
    }
    result.push(...sortSingleColumn(leftCol));
    result.push(...sortSingleColumn(rightCol));
  };

  let prevBoundY = -1;
  for (const fwLine of fullWidthLines) {
    const bandItems = narrow.filter((item) => {
      const cy = centerY(item.rect);
      return cy > prevBoundY && cy < fwLine.y;
    });
    emitBand(bandItems);
    result.push(...fwLine.items);
    prevBoundY = fwLine.y + fwLine.h;
  }

  const remainingBand = narrow.filter((item) => centerY(item.rect) >= prevBoundY);
  emitBand(remainingBand);

  return result;
}

function normalizeHeaderFooterTemplate(text: string): string {
  return text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ");
}

/**
 * Detects and filters repeated running headers/footers across pages (e.g.
 * journal running heads or "Page N of M" footers) when a document has >= 3 pages.
 */
export function filterRepeatedHeaderFooter(
  pages: readonly (readonly PositionedTextFragment[])[],
): PositionedTextFragment[][] {
  if (pages.length < 3) {
    return pages.map((p) => [...p]);
  }

  const TOP_BAND_MAX_Y = 0.08;
  const BOTTOM_BAND_MIN_BOTTOM = 0.92;
  const minPageFrequency = Math.max(2, Math.ceil(pages.length * 0.6));

  const templatePageCounts = new Map<string, number>();

  const pageBandLines = pages.map((pageItems) => {
    const topItems = pageItems.filter((it) => it.rect.y < TOP_BAND_MAX_Y);
    const bottomItems = pageItems.filter(
      (it) => it.rect.y + it.rect.h > BOTTOM_BAND_MIN_BOTTOM,
    );

    const topLines = groupIntoVisualLines(topItems);
    const bottomLines = groupIntoVisualLines(bottomItems);

    const seenOnPage = new Set<string>();
    const tagged: Array<{ key: string; items: PositionedTextFragment[] }> = [];

    for (const line of topLines) {
      const tpl = normalizeHeaderFooterTemplate(
        line.items.map((it) => it.text).join(" "),
      );
      if (tpl.length > 0) {
        const key = `top:${tpl}`;
        tagged.push({ key, items: line.items });
        seenOnPage.add(key);
      }
    }

    for (const line of bottomLines) {
      const tpl = normalizeHeaderFooterTemplate(
        line.items.map((it) => it.text).join(" "),
      );
      if (tpl.length > 0) {
        const key = `bottom:${tpl}`;
        tagged.push({ key, items: line.items });
        seenOnPage.add(key);
      }
    }

    for (const key of seenOnPage) {
      templatePageCounts.set(key, (templatePageCounts.get(key) ?? 0) + 1);
    }

    return tagged;
  });

  const noisyKeys = new Set<string>();
  for (const [key, count] of templatePageCounts.entries()) {
    if (count >= minPageFrequency) {
      noisyKeys.add(key);
    }
  }

  if (noisyKeys.size === 0) {
    return pages.map((p) => [...p]);
  }

  return pages.map((pageItems, idx) => {
    const dropSet = new Set<PositionedTextFragment>();
    for (const entry of pageBandLines[idx]) {
      if (noisyKeys.has(entry.key)) {
        for (const item of entry.items) {
          dropSet.add(item);
        }
      }
    }
    return pageItems.filter((item) => !dropSet.has(item));
  });
}

/**
 * Merges adjacent normalized bounding boxes that sit on the same visual line
 * without merging separate lines or separate columns.
 */
export function mergeLineRects(
  rects: readonly NormalizedRect[],
  options?: { maxHorizontalGap?: number },
): NormalizedRect[] {
  const valid = rects
    .map((r) => normalizeRect(r))
    .filter((r) => r.w > 0 && r.h > 0);

  if (valid.length <= 1) return valid;

  const maxGap = options?.maxHorizontalGap ?? 0.04;

  // Group into visual lines first
  const sorted = [...valid].sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 0.004) return dy;
    return a.x - b.x;
  });

  const lineGroups: NormalizedRect[][] = [];
  for (const rect of sorted) {
    let matchedGroup: NormalizedRect[] | null = null;
    for (const group of lineGroups) {
      if (isSameVisualLine(group[0], rect)) {
        matchedGroup = group;
        break;
      }
    }
    if (matchedGroup) {
      matchedGroup.push(rect);
    } else {
      lineGroups.push([rect]);
    }
  }

  const merged: NormalizedRect[] = [];
  for (const group of lineGroups) {
    group.sort((a, b) => a.x - b.x);
    let current = group[0];

    for (let i = 1; i < group.length; i++) {
      const next = group[i];
      const gap = next.x - (current.x + current.w);
      if (gap <= maxGap) {
        const minX = Math.min(current.x, next.x);
        const minY = Math.min(current.y, next.y);
        const maxRight = Math.max(current.x + current.w, next.x + next.w);
        const maxBottom = Math.max(current.y + current.h, next.y + next.h);
        current = normalizeRect({
          x: minX,
          y: minY,
          w: maxRight - minX,
          h: maxBottom - minY,
        });
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
  }

  merged.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 0.004) return a.y - b.y;
    return a.x - b.x;
  });

  return merged;
}

/**
 * Joins reading-order positioned fragments into canonical plainText and
 * offset-accurate TextSpanGeometry[] so plainText.slice(span.start, span.end) === span.text.
 */
export function buildUnitPlainTextAndSpans(
  orderedItems: readonly PositionedTextFragment[],
): { plainText: string; spans: TextSpanGeometry[] } {
  const parts: string[] = [];
  const spans: TextSpanGeometry[] = [];
  let cursor = 0;
  let prevRect: NormalizedRect | null = null;
  let prevText = "";

  for (const item of orderedItems) {
    const cleanText = item.text.replace(/\s+/g, " ").trim();
    if (cleanText.length === 0) continue;

    if (prevRect !== null) {
      const sameLine =
        isSameVisualLine(prevRect, item.rect) &&
        item.rect.x >= prevRect.x - 0.02 &&
        item.rect.x - (prevRect.x + prevRect.w) < 0.16;

      let separator: string;
      if (sameLine) {
        const startsPunct = /^[,.;:!?)}\]]/.test(cleanText);
        const endsHyphen = prevText.endsWith("-");
        separator = startsPunct || endsHyphen ? "" : " ";
      } else {
        separator = "\n";
      }

      if (separator.length > 0) {
        parts.push(separator);
        cursor += separator.length;
      }
    }

    const start = cursor;
    parts.push(cleanText);
    cursor += cleanText.length;
    const end = cursor;

    spans.push({
      text: cleanText,
      start,
      end,
      rect: normalizeRect(item.rect),
    });

    prevRect = item.rect;
    prevText = cleanText;
  }

  return {
    plainText: parts.join(""),
    spans,
  };
}

/**
 * Lightweight client-side language tag detector ("vi" vs "en") based on
 * Vietnamese-specific diacritic density.
 */
export function detectDocumentLanguage(sampleText: string): string {
  const vietnameseChars = sampleText.match(
    /[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/g,
  );
  const letterCount = (sampleText.match(/\p{L}/gu) ?? []).length;
  if (letterCount === 0) return "en";
  const ratio = (vietnameseChars?.length ?? 0) / letterCount;
  return ratio >= 0.04 ? "vi" : "en";
}
