import { formatCrossNodeCitations } from "@/lib/ai/cross-atlas";
import { estimateNodeDimensions } from "@/lib/layout/elk-layout";
import { computeVisibleGraph } from "@/lib/layout/subtree";
import type {
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  DocumentFormat,
} from "@/types/atlas";
import type { AtlasExportDocumentMeta } from "@/lib/io/export-svg";

/**
 * JSON Canvas Spec 1.0 directional attachment sides.
 * @see https://jsoncanvas.org/spec/1.0/
 */
export type ObsidianCanvasSide = "top" | "right" | "bottom" | "left";

export type ObsidianCanvasEdgeEnd = "none" | "arrow";

export interface ObsidianCanvasTextNode {
  id: string;
  type: "text";
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color?: string;
}

export interface ObsidianCanvasEdge {
  id: string;
  fromNode: string;
  fromSide: ObsidianCanvasSide;
  fromEnd?: ObsidianCanvasEdgeEnd;
  toNode: string;
  toSide: ObsidianCanvasSide;
  toEnd?: ObsidianCanvasEdgeEnd;
  color?: string;
  label?: string;
}

export interface ObsidianCanvasFile {
  nodes: ObsidianCanvasTextNode[];
  edges: ObsidianCanvasEdge[];
}

export interface ExportObsidianCanvasOptions {
  /** When true, exports hidden/collapsed descendants as well. Defaults to `false`. */
  includeCollapsed?: boolean;
  /** Optional explicit override for collapsed node IDs. */
  collapsedNodeIds?: readonly string[];
}

/**
 * JSON Canvas Spec 1.0 `canvasColor` hex tokens matching Editorial Knowledge Studio.
 */
const CANVAS_COLOR_BY_KIND: Record<AtlasNodeKind, string> = {
  root: "#E59A3C",
  section: "#C8C4BA",
  concept: "#D4B483",
  evidence: "#7FA896",
  question: "#D97757",
};

const CANVAS_COLOR_BY_RELATION: Record<AtlasEdgeRelation, string> = {
  hierarchy: "#54504A",
  supports: "#7FA896",
  contrasts: "#D97757",
  references: "#E59A3C",
};

const RELATION_LABEL_FALLBACK: Record<AtlasEdgeRelation, string> = {
  hierarchy: "",
  supports: "SUPPORTS",
  contrasts: "CONTRASTS",
  references: "REFERENCES",
};

function sanitizeInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : Math.round(fallback);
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

function formatCanvasCitation(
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
          ? `sl. ${String(idx).padStart(2, "0")}`
          : `p. ${idx}`,
      )
      .join(", ");
  }

  const [start, end] = node.data.unitRange;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `sl. ${a}` : `sl. ${a}–${b}`;
  }
  return start === end ? `p. ${start}` : `p. ${start}–${end}`;
}

function formatCanvasNodeMarkdown(
  node: AtlasFlowNode,
  format: DocumentFormat,
): string {
  const blocks: string[] = [`### ${node.data.title.trim()}`];

  const summary = node.data.summary.trim();
  if (summary.length > 0) {
    blocks.push(summary);
  }

  const points = node.data.keyPoints
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (points.length > 0) {
    blocks.push(points.map((p) => `- ${p}`).join("\n"));
  }

  const excerpt = node.data.verbatimExcerpt?.trim() ?? "";
  if (excerpt.length > 0) {
    const quotedLines = excerpt
      .split(/\r?\n/)
      .map((line) => `> ${line.trim()}`)
      .join("\n");
    blocks.push(quotedLines);
  }

  const citation = formatCanvasCitation(format, node);
  blocks.push(`*${citation}*`);

  return blocks.join("\n\n");
}

function computeEdgeSides(
  source: Pick<ObsidianCanvasTextNode, "x" | "y" | "width" | "height">,
  target: Pick<ObsidianCanvasTextNode, "x" | "y" | "width" | "height">,
): { fromSide: ObsidianCanvasSide; toSide: ObsidianCanvasSide } {
  const scx = source.x + source.width / 2;
  const scy = source.y + source.height / 2;
  const tcx = target.x + target.width / 2;
  const tcy = target.y + target.height / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

/**
 * Builds a structured JSON Canvas Spec 1.0 object (`{ nodes, edges }`).
 * Respects currently open branches via `computeVisibleGraph` by default.
 */
export function buildObsidianCanvasData(
  graph: AtlasGraphRecord,
  documentMeta: AtlasExportDocumentMeta,
  options: ExportObsidianCanvasOptions = {},
): ObsidianCanvasFile {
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

  const canvasNodes: ObsidianCanvasTextNode[] = visibleNodes.map((node) => {
    const dims = estimateNodeDimensions(node);
    return {
      id: node.id,
      type: "text",
      x: sanitizeInt(node.position.x, 0),
      y: sanitizeInt(node.position.y, 0),
      width: Math.max(120, sanitizeInt(dims.width, 296)),
      height: Math.max(80, sanitizeInt(dims.height, 216)),
      text: formatCanvasNodeMarkdown(node, documentMeta.format),
      color: CANVAS_COLOR_BY_KIND[node.data.kind],
    };
  });

  const nodeById = new Map<string, ObsidianCanvasTextNode>(
    canvasNodes.map((n) => [n.id, n]),
  );

  const canvasEdges: ObsidianCanvasEdge[] = [];
  for (const edge of visibleEdges) {
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;

    const relation: AtlasEdgeRelation = edge.data?.relation ?? "hierarchy";
    const { fromSide, toSide } = computeEdgeSides(src, tgt);
    const label =
      edge.data?.label?.trim() || RELATION_LABEL_FALLBACK[relation];

    const canvasEdge: ObsidianCanvasEdge = {
      id: edge.id,
      fromNode: edge.source,
      fromSide,
      fromEnd: "none",
      toNode: edge.target,
      toSide,
      toEnd: "arrow",
      color: CANVAS_COLOR_BY_RELATION[relation],
      ...(label ? { label } : {}),
    };

    canvasEdges.push(canvasEdge);
  }

  return {
    nodes: canvasNodes,
    edges: canvasEdges,
  };
}

/**
 * Serializes the Atlas graph into an Obsidian `.canvas` JSON string conforming
 * strictly to JSON Canvas Spec 1.0.
 */
export function exportAtlasToObsidianCanvas(
  graph: AtlasGraphRecord,
  documentMeta: AtlasExportDocumentMeta,
  options: ExportObsidianCanvasOptions = {},
): string {
  const payload = buildObsidianCanvasData(graph, documentMeta, options);
  return JSON.stringify(payload, null, 2);
}
