import { formatCrossNodeCitations } from "@/lib/ai/cross-atlas";
import { computeVisibleGraph } from "@/lib/layout/subtree";
import type {
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  DocumentFormat,
} from "@/types/atlas";
import type { AtlasExportDocumentMeta } from "@/lib/io/export-svg";

export interface AnkiFlashcard {
  nodeId: string;
  front: string;
  back: string;
  tags: string[];
}

export interface ExportAnkiOptions {
  /** When true, exports flashcards from collapsed/hidden subtrees too. Defaults to `false`. */
  includeCollapsed?: boolean;
  /** Optional explicit override for collapsed node IDs. */
  collapsedNodeIds?: readonly string[];
}

/**
 * Normalizes an arbitrary tag into a valid whitespace-free Anki tag token.
 */
export function normalizeAnkiTag(raw: string): string {
  return raw
    .normalize("NFC")
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "_")
    .replace(/[,"'\r\n]+/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

/**
 * Strict RFC 4180 CSV field escaper.
 * Wraps fields containing commas, quotes, CR/LF, or leading/trailing whitespace
 * in double quotes and doubles internal double-quote characters.
 */
export function escapeCsvField(value: string): string {
  const normalized = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const needsQuotes =
    /[",\n]/.test(normalized) ||
    normalized.startsWith(" ") ||
    normalized.endsWith(" ");
  if (!needsQuotes) return normalized;
  return `"${normalized.replace(/"/g, '""')}"`;
}

function resolveCollapsedIds(
  graph: AtlasGraphRecord,
  override?: readonly string[],
): string[] {
  if (override !== undefined) {
    return Array.from(new Set(override));
  }
  if (Array.isArray(graph.collapsedNodeIds)) {
    return Array.from(new Set(graph.collapsedNodeIds));
  }
  const inferred: string[] = [];
  for (const node of graph.nodes) {
    if (node.data.collapsed) inferred.push(node.id);
  }
  return inferred;
}

function formatAnkiCitation(
  format: DocumentFormat,
  node: AtlasFlowNode,
): string {
  const crossCitations = formatCrossNodeCitations(node);
  if (crossCitations) {
    return crossCitations;
  }

  const unitIndices = Array.from(
    new Set(node.data.anchors.map((a) => a.unitIndex)),
  ).sort((a, b) => a - b);

  if (unitIndices.length > 0) {
    return unitIndices
      .map((idx) =>
        format === "pptx"
          ? `[sl. ${String(idx).padStart(2, "0")}]`
          : `[p. ${idx}]`,
      )
      .join(" ");
  }

  const [start, end] = node.data.unitRange;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `[sl. ${a}]` : `[sl. ${a}–${b}]`;
  }
  return start === end ? `[p. ${start}]` : `[p. ${start}–${end}]`;
}

function isStudyWorthyNode(node: AtlasFlowNode): boolean {
  const { kind, summary, keyPoints } = node.data;
  if (kind === "concept" || kind === "evidence" || kind === "question") {
    return true;
  }
  if (kind === "section") {
    const hasSummary = summary.trim().length > 0;
    const hasPoints = keyPoints.some((point) => point.trim().length > 0);
    return hasSummary || hasPoints;
  }
  return false;
}

function orderNodesAndParents(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): {
  ordered: AtlasFlowNode[];
  parentByChild: Map<string, AtlasFlowNode>;
} {
  const nodeById = new Map<string, AtlasFlowNode>(nodes.map((n) => [n.id, n]));
  const childrenByParent = new Map<string, string[]>();
  const parentByChild = new Map<string, AtlasFlowNode>();

  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    const parent = nodeById.get(edge.source);
    const child = nodeById.get(edge.target);
    if (!parent || !child) continue;

    const list = childrenByParent.get(edge.source) ?? [];
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      childrenByParent.set(edge.source, list);
    }
    if (!parentByChild.has(edge.target)) {
      parentByChild.set(edge.target, parent);
    }
  }

  const roots = nodes.filter(
    (node) => node.data.kind === "root" || !parentByChild.has(node.id),
  );

  const ordered: AtlasFlowNode[] = [];
  const visited = new Set<string>();

  const visit = (id: string) => {
    if (visited.has(id)) return;
    const node = nodeById.get(id);
    if (!node) return;
    visited.add(id);
    ordered.push(node);
    for (const childId of childrenByParent.get(id) ?? []) {
      visit(childId);
    }
  };

  for (const root of roots) {
    visit(root.id);
  }
  for (const node of nodes) {
    if (!visited.has(node.id)) {
      visit(node.id);
    }
  }

  return { ordered, parentByChild };
}

/**
 * Extracts study-worthy flashcards (`concept`, `evidence`, `question`, and
 * populated `section` nodes) in hierarchical document reading order.
 */
export function buildAnkiFlashcards(
  graph: AtlasGraphRecord,
  documentMeta: AtlasExportDocumentMeta,
  options: ExportAnkiOptions = {},
): AnkiFlashcard[] {
  let visibleNodes: AtlasFlowNode[];
  let visibleEdges: AtlasFlowEdge[];

  if (options.includeCollapsed) {
    const idSet = new Set(graph.nodes.map((n) => n.id));
    visibleNodes = [...graph.nodes];
    visibleEdges = graph.edges.filter(
      (e) => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target,
    );
  } else {
    const collapsedIds = resolveCollapsedIds(graph, options.collapsedNodeIds);
    const visible = computeVisibleGraph(graph.nodes, graph.edges, collapsedIds);
    visibleNodes = visible.nodes;
    visibleEdges = visible.edges.filter((e) => e.source !== e.target);
  }

  const { ordered, parentByChild } = orderNodesAndParents(
    visibleNodes,
    visibleEdges,
  );

  const cards: AnkiFlashcard[] = [];

  for (const node of ordered) {
    if (!isStudyWorthyNode(node)) continue;

    const title = node.data.title.trim();
    const parent = parentByChild.get(node.id);
    const parentTitle = parent?.data.title.trim();

    const front =
      parentTitle && parentTitle.length > 0 && parentTitle !== title
        ? `[${parentTitle}] ${title}`
        : title;

    const backSections: string[] = [];
    const summary = node.data.summary.trim();
    if (summary.length > 0) {
      backSections.push(summary);
    }

    const points = node.data.keyPoints
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (points.length > 0) {
      backSections.push(points.map((p) => `- ${p}`).join("\n"));
    }

    const excerpt = node.data.verbatimExcerpt?.trim() ?? "";
    if (excerpt.length > 0) {
      backSections.push(`“${excerpt}”`);
    }

    const citation = formatAnkiCitation(documentMeta.format, node);
    backSections.push(`Nguồn: ${citation}`);

    const tagSet = new Set<string>();
    tagSet.add("mindatlas");
    if (documentMeta.workspaceKind === "cross") {
      tagSet.add("cross_atlas");
    }
    const kindTag = normalizeAnkiTag(node.data.kind);
    if (kindTag) tagSet.add(kindTag);
    for (const rawTag of node.data.tags) {
      const normalized = normalizeAnkiTag(rawTag);
      if (normalized) tagSet.add(normalized);
    }

    cards.push({
      nodeId: node.id,
      front,
      back: backSections.join("\n\n"),
      tags: Array.from(tagSet),
    });
  }

  return cards;
}

/**
 * Exports study-worthy MindAtlas nodes as an Anki-ready UTF-8 BOM CSV string
 * (`Front,Back,Tags`) strictly escaped according to RFC 4180.
 */
export function exportAtlasToAnkiCsv(
  graph: AtlasGraphRecord,
  documentMeta: AtlasExportDocumentMeta,
  options: ExportAnkiOptions = {},
): string {
  const cards = buildAnkiFlashcards(graph, documentMeta, options);
  const rows: string[] = ["Front,Back,Tags"];

  for (const card of cards) {
    rows.push(
      [
        escapeCsvField(card.front),
        escapeCsvField(card.back),
        escapeCsvField(card.tags.join(" ")),
      ].join(","),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
