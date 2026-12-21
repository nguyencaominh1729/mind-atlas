import type { AtlasFlowNode } from "@/types/atlas";

const DEFAULT_MAX_EXCERPT_LENGTH = 260;

/**
 * Punctuation characters that leave an excerpt hanging mid-thought when they
 * appear at the trailing boundary (e.g. `…xa lạ —`, `bao gồm:`, `tuy nhiên,`, `(`).
 */
const DANGLING_TRAILING_PUNCT_RE = /[\s\u00A0]*[—–\-:,;(\[{/\\“‘•·]+$/u;
const TRAILING_ELLIPSIS_RE = /[\s\u00A0]*(?:…|\.{2,})$/u;
const COMPLETE_SENTENCE_END_RE = /[.!?][)"”’\]]*$/u;
const WORD_OR_MARK_RE = /[\p{L}\p{N}\p{M}]/u;
const ABBREVIATION_END_RE =
  /(?:^|\s)(?:p|sl|tr|vs|dr|mr|mrs|ms|prof|fig|no|vol|ch|sec|tp|gs|ts|ths|v\.v|e\.g|i\.e|[0-9]+)\.$/iu;

const VIETNAMESE_EN_STOPWORDS = new Set([
  "va",
  "cua",
  "la",
  "cac",
  "nhung",
  "mot",
  "trong",
  "cho",
  "voi",
  "ve",
  "den",
  "tu",
  "tai",
  "theo",
  "khi",
  "nay",
  "do",
  "duoc",
  "tren",
  "bang",
  "nhu",
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "are",
  "was",
  "were",
]);

function stripTrailingDanglingPunctuation(input: string): {
  cleaned: string;
  removedDangling: boolean;
} {
  let current = input.trimEnd();
  let removedDangling = false;

  while (current.length > 0) {
    if (DANGLING_TRAILING_PUNCT_RE.test(current)) {
      current = current.replace(DANGLING_TRAILING_PUNCT_RE, "").trimEnd();
      removedDangling = true;
      continue;
    }

    // Strip stray unmatched opening ASCII quotes or brackets at the very end
    const lastChar = current[current.length - 1];
    if (lastChar === '"' || lastChar === "'") {
      const count = current.split(lastChar).length - 1;
      if (count % 2 === 1) {
        current = current.slice(0, -1).trimEnd();
        removedDangling = true;
        continue;
      }
    }

    break;
  }

  return { cleaned: current, removedDangling };
}

function findBestSentenceBoundary(text: string, maxLength: number): number {
  const windowText = text.slice(0, maxLength);
  const minAcceptedEnd = Math.max(24, Math.floor(maxLength * 0.42));
  let bestEnd = -1;

  for (let i = 0; i < windowText.length; i++) {
    const ch = windowText[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    // Avoid cutting decimal numbers (e.g. `96.4%`, `0.95`)
    if (
      ch === "." &&
      i > 0 &&
      i + 1 < text.length &&
      /[0-9]/.test(text[i - 1]) &&
      /[0-9]/.test(text[i + 1])
    ) {
      continue;
    }

    // Consume immediate closing quote/paren after terminal punctuation
    let endIdx = i + 1;
    while (endIdx < windowText.length && /[)"”’\]]/.test(windowText[endIdx])) {
      endIdx++;
    }

    // Must be followed by whitespace or end of full text
    const nextChar = text[endIdx];
    if (nextChar !== undefined && !/\s/.test(nextChar)) {
      continue;
    }

    const candidate = text.slice(0, endIdx);
    if (ch === "." && ABBREVIATION_END_RE.test(candidate)) {
      continue;
    }

    if (endIdx >= minAcceptedEnd) {
      bestEnd = endIdx;
    }
  }

  return bestEnd;
}

function truncateToWholeWord(text: string, maxBudget: number): string {
  if (text.length <= maxBudget) return text;
  const candidate = text.slice(0, maxBudget);
  const nextChar = text[maxBudget];

  // If the boundary splits a word (including Vietnamese words with diacritics),
  // step back to the nearest whitespace boundary.
  if (nextChar && WORD_OR_MARK_RE.test(nextChar)) {
    const lastSpace = candidate.lastIndexOf(" ");
    if (lastSpace > 0) {
      return candidate.slice(0, lastSpace).trimEnd();
    }
  }

  // Fallback for single unbroken token longer than maxBudget (grapheme-safe)
  const chars = Array.from(candidate);
  while (chars.length > 1 && /\p{M}/u.test(chars[chars.length - 1])) {
    chars.pop();
  }
  return chars.join("").trimEnd();
}

/**
 * Cleans excerpt boundaries so UI cards and AI-mapped quotes never end mid-word
 * or with dangling trailing punctuation (`—`, `–`, `:`, `,`, `;`, `(`).
 *
 * - Preserves already complete sentences unchanged when within `maxLength`.
 * - Prefers the nearest complete sentence boundary when truncating.
 * - Falls back to a whole-word boundary (diacritic-safe for Vietnamese NFC),
 *   strips dangling punctuation, and appends a crisp `…`.
 */
export function cleanExcerptBoundary(
  text: string,
  maxLength = DEFAULT_MAX_EXCERPT_LENGTH,
): string {
  if (typeof text !== "string") return "";
  const normalized = text.normalize("NFC").replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return "";

  const safeMax = Math.max(12, Math.floor(maxLength));

  // Unwrap any trailing ellipsis first so patterns like `…xa lạ —…` are scrubbed cleanly
  let hadTrailingEllipsis = false;
  let core = normalized;
  while (TRAILING_ELLIPSIS_RE.test(core)) {
    hadTrailingEllipsis = true;
    core = core.replace(TRAILING_ELLIPSIS_RE, "").trimEnd();
  }

  if (core.length === 0) return "";

  // Case 1: Fits within maxLength
  if (core.length <= safeMax) {
    const { cleaned, removedDangling } = stripTrailingDanglingPunctuation(core);
    if (cleaned.length === 0) return "";

    if (COMPLETE_SENTENCE_END_RE.test(cleaned)) {
      return cleaned;
    }

    if (removedDangling || hadTrailingEllipsis) {
      // Ensure appending `…` stays within safeMax if needed
      const base =
        cleaned.length + 1 <= safeMax
          ? cleaned
          : stripTrailingDanglingPunctuation(
              truncateToWholeWord(cleaned, safeMax - 1),
            ).cleaned;
      return base.length > 0 ? `${base}…` : "";
    }

    return cleaned;
  }

  // Case 2: Exceeds maxLength -> prefer nearest complete sentence boundary
  const sentenceEnd = findBestSentenceBoundary(core, safeMax);
  if (sentenceEnd > 0) {
    const sentenceSlice = core.slice(0, sentenceEnd).trimEnd();
    const { cleaned } = stripTrailingDanglingPunctuation(sentenceSlice);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  // Case 3: Must truncate mid-sentence -> retreat to whole word, strip dangling punct, add `…`
  const budget = Math.max(1, safeMax - 1);
  const wholeWordSlice = truncateToWholeWord(core, budget);
  const { cleaned } = stripTrailingDanglingPunctuation(wholeWordSlice);
  if (cleaned.length === 0) return "";
  if (COMPLETE_SENTENCE_END_RE.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned}…`;
}

export function normalizeVietnameseAscii(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeVietnameseTokens(text: string): string[] {
  const ascii = normalizeVietnameseAscii(text);
  if (!ascii) return [];
  const rawTokens = ascii.split(" ").filter((token) => token.length >= 2);
  const filtered = rawTokens.filter(
    (token) => !VIETNAMESE_EN_STOPWORDS.has(token),
  );
  return filtered.length > 0 ? filtered : rawTokens;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateNodePair {
  nodeIdA: string;
  nodeIdB: string;
  similarity: number;
  reason: "title" | "content";
}

export interface DuplicateNodeWarning {
  matchedNodeIds: string[];
  matchedTitles: string[];
  maxSimilarity: number;
}

export interface DuplicateDetectionResult {
  pairs: DuplicateNodePair[];
  duplicateNodeIds: string[];
  byNodeId: Record<string, DuplicateNodeWarning>;
}

/**
 * Detects potential duplicate nodes via diacritic-stripped Vietnamese normalization
 * and Jaccard token similarity across titles and summaries.
 *
 * Strictly non-destructive: returns lightweight warnings for user review without
 * removing or mutating any user node.
 */
export function detectDuplicateNodes(
  nodes: readonly AtlasFlowNode[],
): DuplicateDetectionResult {
  if (nodes.length < 2) {
    return { pairs: [], duplicateNodeIds: [], byNodeId: {} };
  }

  const prepared = nodes.map((node) => {
    const titleAscii = normalizeVietnameseAscii(node.data.title);
    const titleTokens = new Set(normalizeVietnameseTokens(node.data.title));
    const combinedTokens = new Set(
      normalizeVietnameseTokens(`${node.data.title} ${node.data.summary ?? ""}`),
    );
    return {
      id: node.id,
      title: node.data.title,
      titleAscii,
      titleTokens,
      combinedTokens,
    };
  });

  const pairs: DuplicateNodePair[] = [];
  const byNodeId: Record<string, DuplicateNodeWarning> = {};

  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i];
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];

      const exactTitleMatch =
        a.titleAscii.length >= 4 && a.titleAscii === b.titleAscii;
      const titleSim = exactTitleMatch
        ? 1
        : jaccardSimilarity(a.titleTokens, b.titleTokens);
      const contentSim = jaccardSimilarity(a.combinedTokens, b.combinedTokens);

      const hasEnoughTokens =
        exactTitleMatch ||
        (a.titleTokens.size >= 2 && b.titleTokens.size >= 2) ||
        (a.combinedTokens.size >= 4 && b.combinedTokens.size >= 4);

      if (!hasEnoughTokens) continue;

      const isTitleDup = exactTitleMatch || titleSim >= 0.72;
      const isContentDup =
        contentSim >= 0.65 || (titleSim >= 0.55 && contentSim >= 0.5);

      if (!isTitleDup && !isContentDup) continue;

      const similarity = Number(
        Math.max(titleSim, contentSim).toFixed(3),
      );
      const reason: "title" | "content" = isTitleDup ? "title" : "content";

      pairs.push({
        nodeIdA: a.id,
        nodeIdB: b.id,
        similarity,
        reason,
      });

      const register = (
        targetId: string,
        otherId: string,
        otherTitle: string,
      ) => {
        const existing = byNodeId[targetId];
        if (!existing) {
          byNodeId[targetId] = {
            matchedNodeIds: [otherId],
            matchedTitles: [otherTitle],
            maxSimilarity: similarity,
          };
        } else {
          if (!existing.matchedNodeIds.includes(otherId)) {
            existing.matchedNodeIds.push(otherId);
            existing.matchedTitles.push(otherTitle);
          }
          if (similarity > existing.maxSimilarity) {
            existing.maxSimilarity = similarity;
          }
        }
      };

      register(a.id, b.id, b.title);
      register(b.id, a.id, a.title);
    }
  }

  pairs.sort((x, y) => y.similarity - x.similarity);

  return {
    pairs,
    duplicateNodeIds: Object.keys(byNodeId),
    byNodeId,
  };
}
