import { mergeLineRects, normalizeRect } from "@/lib/parsers/geometry";
import { normalizeVietnameseText } from "@/lib/search/node-search";
import type {
  DocumentUnit,
  NormalizedRect,
  TextSpanGeometry,
} from "@/types/atlas";

export interface InDocSearchMatch {
  /** Deterministic unique match ID (`match_u<unitIndex>_<matchIndexInUnit>`) */
  id: string;
  /** 1-based page or slide number */
  unitIndex: number;
  /** 0-based match ordinal within the unit */
  matchIndexInUnit: number;
  /** Contextual snippet preserving original casing and Vietnamese diacritics */
  snippet: string;
  /** Normalized 0..1 highlight rectangles mapped from unit spans */
  rects: NormalizedRect[];
}

interface FoldedCharMapEntry {
  origStart: number;
  origEnd: number;
}

const COMBINING_MARK_SINGLE_RE = /^[\u0300-\u036f]$/;
const WHITESPACE_SINGLE_RE = /^\s$/;
const SINGLE_LINE_SPAN_MAX_HEIGHT = 0.055;
const MIN_SUBSPAN_WIDTH = 0.012;
const SNIPPET_CONTEXT_RADIUS = 38;

/**
 * Builds a Vietnamese NFD-folded lowercase string (matching `normalizeVietnameseText`)
 * while retaining exact UTF-16 character bounds back into `source`.
 */
function buildIndexedFoldedText(source: string): {
  folded: string;
  charMap: FoldedCharMapEntry[];
} {
  const foldedChars: string[] = [];
  const charMap: FoldedCharMapEntry[] = [];
  let lastWasSpace = false;
  let i = 0;

  while (i < source.length) {
    const codePoint = source.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    const step = ch.length;
    const nextIdx = i + step;

    if (COMBINING_MARK_SINGLE_RE.test(ch)) {
      if (charMap.length > 0) {
        charMap[charMap.length - 1].origEnd = nextIdx;
      }
      i = nextIdx;
      continue;
    }

    if (WHITESPACE_SINGLE_RE.test(ch)) {
      if (foldedChars.length > 0) {
        if (!lastWasSpace) {
          foldedChars.push(" ");
          charMap.push({ origStart: i, origEnd: nextIdx });
          lastWasSpace = true;
        } else if (charMap.length > 0) {
          charMap[charMap.length - 1].origEnd = nextIdx;
        }
      }
      i = nextIdx;
      continue;
    }

    const foldedPiece = normalizeVietnameseText(ch);
    if (foldedPiece.length > 0) {
      for (let k = 0; k < foldedPiece.length; k++) {
        foldedChars.push(foldedPiece[k]);
        charMap.push({ origStart: i, origEnd: nextIdx });
      }
      lastWasSpace = false;
    }

    i = nextIdx;
  }

  // Strip trailing space to stay identical to normalizeVietnameseText(source)
  if (lastWasSpace && foldedChars.length > 0) {
    foldedChars.pop();
    charMap.pop();
  }

  return {
    folded: foldedChars.join(""),
    charMap,
  };
}

function buildMatchSnippet(
  plainText: string,
  origStart: number,
  origEnd: number,
): string {
  const sliceStart = Math.max(0, origStart - SNIPPET_CONTEXT_RADIUS);
  const sliceEnd = Math.min(plainText.length, origEnd + SNIPPET_CONTEXT_RADIUS);
  const core = plainText
    .slice(sliceStart, sliceEnd)
    .replace(/\s+/g, " ")
    .trim();
  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < plainText.length ? "…" : "";
  return `${prefix}${core}${suffix}`;
}

function computeMatchRectsFromSpans(
  spans: readonly TextSpanGeometry[],
  origStart: number,
  origEnd: number,
): NormalizedRect[] {
  if (spans.length === 0 || origEnd <= origStart) return [];

  const rawRects: NormalizedRect[] = [];

  for (const span of spans) {
    if (span.end <= origStart || span.start >= origEnd) continue;

    const spanLen = span.end - span.start;
    const isSingleLineSpan =
      spanLen > 0 &&
      span.rect.h <= SINGLE_LINE_SPAN_MAX_HEIGHT &&
      !span.text.includes("\n");

    if (isSingleLineSpan) {
      const overlapStart = Math.max(origStart, span.start);
      const overlapEnd = Math.min(origEnd, span.end);
      const startRatio = (overlapStart - span.start) / spanLen;
      const endRatio = (overlapEnd - span.start) / spanLen;
      const subWidth = Math.max(
        span.rect.w * (endRatio - startRatio),
        Math.min(span.rect.w, MIN_SUBSPAN_WIDTH),
      );

      const subRect = normalizeRect({
        x: span.rect.x + span.rect.w * startRatio,
        y: span.rect.y,
        w: subWidth,
        h: span.rect.h,
      });

      if (subRect.w > 0 && subRect.h > 0) {
        rawRects.push(subRect);
      }
    } else {
      const fullRect = normalizeRect(span.rect);
      if (fullRect.w > 0 && fullRect.h > 0) {
        rawRects.push(fullRect);
      }
    }
  }

  return mergeLineRects(rawRects);
}

/**
 * Searches across all DocumentUnits (native PDF text layer, OCR'd scanned PDF,
 * and PPTX slides) with case-insensitive & Vietnamese diacritic-insensitive
 * matching (reusing NFD normalization from `src/lib/search/node-search.ts`).
 * Safe with arbitrary regex metacharacters (`[`, `(`, `*`, `?`, `\`).
 */
export function searchDocumentUnits(
  units: readonly DocumentUnit[],
  rawQuery: string,
): InDocSearchMatch[] {
  const normalizedQuery = normalizeVietnameseText(rawQuery);
  if (normalizedQuery.length === 0 || units.length === 0) {
    return [];
  }

  const matches: InDocSearchMatch[] = [];

  for (const unit of units) {
    const sourceText =
      unit.plainText.length > 0
        ? unit.plainText
        : unit.spans.map((s) => s.text).join(" ");
    if (sourceText.length === 0) continue;

    const { folded, charMap } = buildIndexedFoldedText(sourceText);
    if (folded.length < normalizedQuery.length) continue;

    let searchFrom = 0;
    let matchIndexInUnit = 0;

    while (searchFrom <= folded.length - normalizedQuery.length) {
      const foundAt = folded.indexOf(normalizedQuery, searchFrom);
      if (foundAt === -1) break;

      const lastCharIdx = foundAt + normalizedQuery.length - 1;
      const startEntry = charMap[foundAt];
      const endEntry = charMap[lastCharIdx];
      if (!startEntry || !endEntry) break;

      const origStart = startEntry.origStart;
      const origEnd = endEntry.origEnd;
      const snippet = buildMatchSnippet(sourceText, origStart, origEnd);
      const rects = computeMatchRectsFromSpans(unit.spans, origStart, origEnd);

      matches.push({
        id: `match_u${unit.unitIndex}_${matchIndexInUnit}`,
        unitIndex: unit.unitIndex,
        matchIndexInUnit,
        snippet,
        rects,
      });

      matchIndexInUnit++;
      searchFrom = foundAt + Math.max(1, normalizedQuery.length);
    }
  }

  return matches;
}
