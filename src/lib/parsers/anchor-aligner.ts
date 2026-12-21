import { classifyAnchorVerification } from "@/lib/ai/verification";
import { mergeLineRects, normalizeRect } from "@/lib/parsers/geometry";
import type {
  CharRange,
  DocumentUnit,
  NormalizedRect,
  SourceAnchor,
  SourceUnitKind,
  TextSpanGeometry,
} from "@/types/atlas";

export interface AnchorAlignmentOptions {
  /** Minimum similarity score in [0, 1] required to return highlights (default 0.68). */
  minConfidence?: number;
  /** Maximum horizontal gap when merging contiguous bounding boxes on one line. */
  maxHorizontalGap?: number;
}

export interface AnchorAlignmentResult {
  rects: NormalizedRect[];
  confidence: number;
  charRange?: CharRange;
  matchedText?: string;
}

interface OffsetToken {
  /** Lowercased NFC word token (preserving Vietnamese diacritics). */
  norm: string;
  /** Diacritic-stripped fallback key used only as a weaker secondary similarity signal. */
  ascii: string;
  /** Start offset in original plainText (inclusive). */
  start: number;
  /** End offset in original plainText (exclusive). */
  end: number;
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const COMBINING_MARK_RE = /\p{M}/u;
const HYPHEN_BREAK_RE = /[-‐‑\u00AD][ \t]*\r?\n[ \t]*/g;

function stripDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d");
}

/**
 * Normalizes a string for punctuation-preserving comparison while joining
 * hyphenated line-breaks (e.g. "algo-\nrithm" -> "algorithm") and preserving
 * Vietnamese diacritics.
 */
export function normalizeQuoteStrict(text: string): string {
  return text
    .normalize("NFC")
    .replace(/([\p{L}])[-‐‑\u00AD][ \t]*\r?\n[ \t]*([\p{L}])/gu, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("vi");
}

/**
 * Tokenizes text into NFC lowercased word tokens with exact character offsets
 * in the original string, automatically bridging hyphenated end-of-line splits
 * such as "algo-\nrithm" into a single token "algorithm" spanning both lines.
 */
export function tokenizeWithOffsets(raw: string): OffsetToken[] {
  const tokens: OffsetToken[] = [];
  const len = raw.length;
  let i = 0;

  while (i < len) {
    // Advance until a letter or number
    const codePoint = raw.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    if (!WORD_CHAR_RE.test(ch)) {
      i += ch.length;
      continue;
    }

    const tokenStart = i;
    let tokenEnd = i;
    let built = "";

    while (i < len) {
      const cp = raw.codePointAt(i);
      if (cp === undefined) break;
      const cur = String.fromCodePoint(cp);

      if (WORD_CHAR_RE.test(cur) || COMBINING_MARK_RE.test(cur)) {
        built += cur;
        i += cur.length;
        tokenEnd = i;
        continue;
      }

      // Check for hyphenated line break bridging a word split across two lines
      if (cur === "-" || cur === "‐" || cur === "‑" || cur === "\u00AD") {
        const tail = raw.slice(i);
        const match = HYPHEN_BREAK_RE.exec(tail);
        HYPHEN_BREAK_RE.lastIndex = 0;
        if (match && match.index === 0) {
          const nextIdx = i + match[0].length;
          const nextCp = nextIdx < len ? raw.codePointAt(nextIdx) : undefined;
          const nextChar = nextCp !== undefined ? String.fromCodePoint(nextCp) : "";
          if (nextChar.length > 0 && /\p{L}/u.test(nextChar)) {
            i = nextIdx;
            continue;
          }
        }
      }

      break;
    }

    const norm = built.normalize("NFC").toLocaleLowerCase("vi");
    if (norm.length > 0) {
      tokens.push({
        norm,
        ascii: stripDiacritics(norm),
        start: tokenStart,
        end: tokenEnd,
      });
    }
  }

  return tokens;
}

function boundedEditDistance(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const chA = a[i - 1];
    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    [prev, curr] = [curr, prev];
  }

  return prev[lenB];
}

function tokenSimilarity(q: { norm: string; ascii: string }, d: OffsetToken): number {
  if (q.norm === d.norm) return 1.0;

  // Same base letters but different Vietnamese diacritics -> intentionally penalized
  if (q.ascii === d.ascii && q.norm.length >= 2) {
    return 0.62;
  }

  // Minor single-character typo / OCR variance on longer words
  const maxLen = Math.max(q.norm.length, d.norm.length);
  if (maxLen >= 4) {
    const dist = boundedEditDistance(q.norm, d.norm, 1);
    if (dist === 1) return 0.82;
  }
  if (maxLen >= 7) {
    const dist = boundedEditDistance(q.norm, d.norm, 2);
    if (dist === 2) return 0.72;
  }

  return 0;
}

/**
 * Computes order-preserving weighted alignment between quote tokens and a
 * candidate document token window using dynamic programming (weighted LCS).
 */
function scoreTokenWindow(
  quoteTokens: readonly OffsetToken[],
  docTokens: readonly OffsetToken[],
  winStart: number,
  winEnd: number,
): number {
  const qLen = quoteTokens.length;
  const wLen = winEnd - winStart;
  if (qLen === 0 || wLen <= 0) return 0;

  let prev = new Float64Array(wLen + 1);
  let curr = new Float64Array(wLen + 1);

  for (let i = 1; i <= qLen; i++) {
    curr.fill(0);
    const qt = quoteTokens[i - 1];
    for (let j = 1; j <= wLen; j++) {
      const dt = docTokens[winStart + j - 1];
      const sim = tokenSimilarity(qt, dt);
      const diag = prev[j - 1] + sim;
      const up = prev[j];
      const left = curr[j - 1];
      curr[j] = diag >= up ? (diag >= left ? diag : left) : up >= left ? up : left;
    }
    [prev, curr] = [curr, prev];
  }

  const matchedWeight = prev[wLen];
  if (matchedWeight <= 0) return 0;

  const recall = matchedWeight / qLen;
  const precision = matchedWeight / wLen;
  const f1 = (2 * precision * recall) / (precision + recall);

  // Small tie-breaker preferring windows whose boundaries match start/end tokens
  const startEdge = tokenSimilarity(quoteTokens[0], docTokens[winStart]);
  const endEdge = tokenSimilarity(quoteTokens[qLen - 1], docTokens[winEnd - 1]);
  const edgeAdjustment = (startEdge + endEdge) * 0.015 - 0.03;

  return Math.max(0, Math.min(1, f1 + edgeAdjustment));
}

function expandPunctuationBounds(
  plainText: string,
  range: CharRange,
  trimmedQuote: string,
): CharRange {
  let { start, end } = range;
  const leadingPunctMatch = /^[^\p{L}\p{N}\s]+/u.exec(trimmedQuote);
  if (leadingPunctMatch && start > 0) {
    const prefix = leadingPunctMatch[0];
    if (plainText.slice(Math.max(0, start - prefix.length), start) === prefix) {
      start -= prefix.length;
    }
  }
  const trailingPunctMatch = /[^\p{L}\p{N}\s]+$/u.exec(trimmedQuote);
  if (trailingPunctMatch && end < plainText.length) {
    const suffix = trailingPunctMatch[0];
    if (plainText.slice(end, end + suffix.length) === suffix) {
      end += suffix.length;
    }
  }
  return { start, end };
}

function mapRangeToRects(
  spans: readonly TextSpanGeometry[],
  range: CharRange,
  maxHorizontalGap?: number,
): NormalizedRect[] {
  const rawRects: NormalizedRect[] = [];

  for (const span of spans) {
    if (span.end <= range.start || span.start >= range.end) continue;

    const spanLen = span.end - span.start;
    if (spanLen <= 0) continue;

    const overlapStart = Math.max(span.start, range.start);
    const overlapEnd = Math.min(span.end, range.end);

    if (overlapStart === span.start && overlapEnd === span.end) {
      rawRects.push(span.rect);
    } else {
      const fracStart = (overlapStart - span.start) / spanLen;
      const fracEnd = (overlapEnd - span.start) / spanLen;
      rawRects.push(
        normalizeRect({
          x: span.rect.x + span.rect.w * fracStart,
          y: span.rect.y,
          w: span.rect.w * Math.max(0.01, fracEnd - fracStart),
          h: span.rect.h,
        }),
      );
    }
  }

  return mergeLineRects(rawRects, { maxHorizontalGap });
}

/**
 * Aligns a verbatim or slightly perturbed quote against a DocumentUnit's
 * plainText & TextSpanGeometry[], returning merged normalized 0..1 rects and
 * matching confidence (or empty rects with confidence 0 when below threshold).
 */
export function alignQuoteToAnchors(
  unit: DocumentUnit,
  quote: string,
  options?: AnchorAlignmentOptions,
): AnchorAlignmentResult {
  const trimmedQuote = quote.trim();
  if (trimmedQuote.length < 2 || unit.spans.length === 0 || unit.plainText.length === 0) {
    return { rects: [], confidence: 0 };
  }

  const quoteTokens = tokenizeWithOffsets(trimmedQuote);
  const docTokens = tokenizeWithOffsets(unit.plainText);
  if (quoteTokens.length === 0 || docTokens.length === 0) {
    return { rects: [], confidence: 0 };
  }

  const qLen = quoteTokens.length;
  const dLen = docTokens.length;

  // 1) Exact contiguous normalized token sequence match (handles hyphenated
  //    line-breaks and preserves Vietnamese diacritics).
  for (let i = 0; i <= dLen - qLen; i++) {
    let allEqual = true;
    for (let j = 0; j < qLen; j++) {
      if (docTokens[i + j].norm !== quoteTokens[j].norm) {
        allEqual = false;
        break;
      }
    }
    if (allEqual) {
      const charRange = expandPunctuationBounds(
        unit.plainText,
        {
          start: docTokens[i].start,
          end: docTokens[i + qLen - 1].end,
        },
        trimmedQuote,
      );
      const matchedText = unit.plainText.slice(charRange.start, charRange.end);
      const exactPunctMatch =
        normalizeQuoteStrict(matchedText) === normalizeQuoteStrict(trimmedQuote);
      const rects = mapRangeToRects(
        unit.spans,
        charRange,
        options?.maxHorizontalGap,
      );
      if (rects.length > 0) {
        return {
          rects,
          confidence: exactPunctMatch ? 1 : 0.96,
          charRange,
          matchedText,
        };
      }
    }
  }

  // 2) Fuzzy Token-Window matching fallback
  const baseThreshold = options?.minConfidence ?? 0.68;
  const effectiveThreshold =
    qLen === 1
      ? Math.max(baseThreshold, 0.9)
      : qLen === 2
        ? Math.max(baseThreshold, 0.8)
        : baseThreshold;

  // Build candidate start indices using an inverted index on ASCII-normalized tokens
  // so long pages align quickly without O(N^2) blowups.
  const tokenPositions = new Map<string, number[]>();
  for (let idx = 0; idx < dLen; idx++) {
    const key = docTokens[idx].ascii;
    const list = tokenPositions.get(key);
    if (list) {
      list.push(idx);
    } else {
      tokenPositions.set(key, [idx]);
    }
  }

  const candidateStarts = new Set<number>();
  for (let qi = 0; qi < qLen; qi++) {
    const hits = tokenPositions.get(quoteTokens[qi].ascii);
    if (!hits) continue;
    for (const pos of hits) {
      const estimatedStart = Math.max(0, pos - qi);
      candidateStarts.add(estimatedStart);
      if (estimatedStart > 0) candidateStarts.add(estimatedStart - 1);
      if (estimatedStart + 1 < dLen) candidateStarts.add(estimatedStart + 1);
    }
  }

  // If no exact/ascii token collided (e.g. typos across short quote), scan short docs directly
  if (candidateStarts.size === 0 && dLen <= 350) {
    for (let idx = 0; idx < dLen; idx++) candidateStarts.add(idx);
  }

  const minWin = Math.max(1, Math.floor(qLen * 0.75));
  const maxWin = Math.min(dLen, Math.max(qLen, Math.ceil(qLen * 1.35)));

  let bestScore = 0;
  let bestStartIdx = -1;
  let bestEndIdx = -1;

  for (const startIdx of candidateStarts) {
    for (let winSize = minWin; winSize <= maxWin; winSize++) {
      const endIdx = startIdx + winSize;
      if (endIdx > dLen) break;

      const score = scoreTokenWindow(quoteTokens, docTokens, startIdx, endIdx);
      if (score > bestScore) {
        bestScore = score;
        bestStartIdx = startIdx;
        bestEndIdx = endIdx;
      }
    }
  }

  if (bestScore < effectiveThreshold || bestStartIdx < 0 || bestEndIdx <= bestStartIdx) {
    return { rects: [], confidence: 0 };
  }

  // Trim leading/trailing unmatched tokens from the winning window to keep highlight tight
  let tightStart = bestStartIdx;
  let tightEnd = bestEndIdx;
  while (
    tightStart < tightEnd - 1 &&
    !quoteTokens.some((qt) => tokenSimilarity(qt, docTokens[tightStart]) >= 0.62)
  ) {
    tightStart++;
  }
  while (
    tightEnd - 1 > tightStart &&
    !quoteTokens.some((qt) => tokenSimilarity(qt, docTokens[tightEnd - 1]) >= 0.62)
  ) {
    tightEnd--;
  }

  const charRange = expandPunctuationBounds(
    unit.plainText,
    {
      start: docTokens[tightStart].start,
      end: docTokens[tightEnd - 1].end,
    },
    trimmedQuote,
  );
  const rects = mapRangeToRects(unit.spans, charRange, options?.maxHorizontalGap);
  if (rects.length === 0) {
    return { rects: [], confidence: 0 };
  }

  return {
    rects,
    confidence: Number(bestScore.toFixed(4)),
    charRange,
    matchedText: unit.plainText.slice(charRange.start, charRange.end),
  };
}

/**
 * Convenience helper to construct a full SourceAnchor when alignment succeeds.
 */
export function buildSourceAnchorFromQuote(params: {
  id: string;
  documentId: string;
  unitKind: SourceUnitKind;
  unit: DocumentUnit;
  quote: string;
  options?: AnchorAlignmentOptions;
}): SourceAnchor | null {
  const result = alignQuoteToAnchors(params.unit, params.quote, params.options);
  if (result.rects.length === 0) return null;

  const anchor: SourceAnchor = {
    id: params.id,
    documentId: params.documentId,
    unitKind: params.unitKind,
    unitIndex: params.unit.unitIndex,
    rects: result.rects,
    quote: params.quote.trim(),
    charRange: result.charRange,
    confidence: result.confidence,
    matchScore: result.confidence,
  };

  return {
    ...anchor,
    verificationTier: classifyAnchorVerification(anchor),
  };
}
