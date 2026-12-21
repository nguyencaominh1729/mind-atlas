import type { AtlasFlowNode } from "@/types/atlas";

export type NodeSearchMatchedField =
  | "title"
  | "tags"
  | "summary"
  | "keyPoints"
  | "quote"
  | "unit";

export interface NodeSearchResult {
  node: AtlasFlowNode;
  score: number;
  matchedField: NodeSearchMatchedField;
}

const COMBINING_MARKS_REGEX = /[\u0300-\u036f]/g;
const WHITESPACE_REGEX = /\s+/g;

/**
 * Case-insensitive Vietnamese-safe Unicode NFD normalization.
 * Strips combining diacritical marks AND maps `đ`/`Đ` -> `d`.
 */
export function normalizeVietnameseText(input: string): string {
  return input
    .normalize("NFD")
    .replace(COMBINING_MARKS_REGEX, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(WHITESPACE_REGEX, " ")
    .trim();
}

function buildUnitSearchString(node: AtlasFlowNode): string {
  const [start, end] = node.data.unitRange;
  const parts: string[] = [
    `p.${start}`,
    `p ${start}`,
    `sl.${String(start).padStart(2, "0")}`,
    `sl ${String(start).padStart(2, "0")}`,
    `sl.${start}`,
    `sl ${start}`,
    `trang ${start}`,
    `slide ${start}`,
    String(start),
  ];
  if (end !== start) {
    parts.push(`p.${end}`, `sl.${end}`, String(end));
  }
  for (const anchor of node.data.anchors) {
    parts.push(
      `p.${anchor.unitIndex}`,
      `sl.${String(anchor.unitIndex).padStart(2, "0")}`,
      String(anchor.unitIndex),
    );
  }
  return normalizeVietnameseText(parts.join(" "));
}

/**
 * Instant diacritic-insensitive search over Atlas knowledge nodes.
 * Supports multi-token Vietnamese queries (e.g. `"tien xu ly"` -> `"Tiền xử lý dữ liệu"`),
 * quote snippets, tags, and page/slide indices.
 */
export function searchAtlasNodes(
  nodes: readonly AtlasFlowNode[],
  rawQuery: string,
): NodeSearchResult[] {
  const normalizedQuery = normalizeVietnameseText(rawQuery);
  if (!normalizedQuery) {
    return nodes.map((node) => ({
      node,
      score: 1,
      matchedField: "title",
    }));
  }

  const tokens = normalizedQuery.split(" ").filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return nodes.map((node) => ({
      node,
      score: 1,
      matchedField: "title",
    }));
  }

  const results: NodeSearchResult[] = [];

  for (const node of nodes) {
    const titleNorm = normalizeVietnameseText(node.data.title);
    const tagsNorm = normalizeVietnameseText(node.data.tags.join(" "));
    const summaryNorm = normalizeVietnameseText(node.data.summary);
    const keyPointsNorm = normalizeVietnameseText(node.data.keyPoints.join(" "));
    const quoteNorm = normalizeVietnameseText(
      [
        node.data.verbatimExcerpt ?? "",
        ...node.data.anchors.map((a) => a.quote),
      ].join(" "),
    );
    const unitNorm = buildUnitSearchString(node);

    const combined = `${titleNorm} ${tagsNorm} ${summaryNorm} ${keyPointsNorm} ${quoteNorm} ${unitNorm}`;

    // Every query token must appear somewhere in the node's searchable fields
    let allTokensMatch = true;
    for (const token of tokens) {
      if (!combined.includes(token)) {
        allTokensMatch = false;
        break;
      }
    }
    if (!allTokensMatch) continue;

    let score = 0;
    let matchedField: NodeSearchMatchedField = "summary";

    if (titleNorm === normalizedQuery) {
      score += 120;
      matchedField = "title";
    } else if (titleNorm.startsWith(normalizedQuery)) {
      score += 95;
      matchedField = "title";
    } else if (titleNorm.includes(normalizedQuery)) {
      score += 80;
      matchedField = "title";
    } else if (tokens.every((t) => titleNorm.includes(t))) {
      score += 65;
      matchedField = "title";
    } else if (tagsNorm.includes(normalizedQuery) || tokens.every((t) => tagsNorm.includes(t))) {
      score += 55;
      matchedField = "tags";
    } else if (summaryNorm.includes(normalizedQuery) || tokens.every((t) => summaryNorm.includes(t))) {
      score += 45;
      matchedField = "summary";
    } else if (
      keyPointsNorm.includes(normalizedQuery) ||
      tokens.every((t) => keyPointsNorm.includes(t))
    ) {
      score += 38;
      matchedField = "keyPoints";
    } else if (quoteNorm.includes(normalizedQuery) || tokens.every((t) => quoteNorm.includes(t))) {
      score += 32;
      matchedField = "quote";
    } else if (unitNorm.includes(normalizedQuery) || tokens.every((t) => unitNorm.includes(t))) {
      score += 28;
      matchedField = "unit";
    } else {
      // Cross-field match (tokens split across title + summary/tags)
      score += 24;
      matchedField = tokens.some((t) => titleNorm.includes(t))
        ? "title"
        : "summary";
    }

    // Small per-token title bonus for tie-breaking
    for (const token of tokens) {
      if (titleNorm.includes(token)) score += 4;
    }

    results.push({ node, score, matchedField });
  }

  results.sort(
    (a, b) =>
      b.score - a.score ||
      a.node.data.depth - b.node.data.depth ||
      a.node.data.title.localeCompare(b.node.data.title, "vi"),
  );

  return results;
}
