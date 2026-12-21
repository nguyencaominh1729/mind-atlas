import { formatCrossNodeCitations } from "@/lib/ai/cross-atlas";
import { estimateNodeDimensions } from "@/lib/layout/elk-layout";
import type { ZoomTier } from "@/lib/layout/semantic-zoom";
import { computeVisibleGraph } from "@/lib/layout/subtree";
import type {
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  DocumentFormat,
  WorkspaceKind,
} from "@/types/atlas";

export interface AtlasExportDocumentMeta {
  title: string;
  format: DocumentFormat;
  fileName?: string;
  workspaceKind?: WorkspaceKind;
  sourceDocumentTitles?: readonly string[];
}

export interface RenderAtlasToSvgOptions {
  /** Detail level rendered inside exported cards. Defaults to `"meso"`. */
  zoomTier?: ZoomTier;
  /** Outer margin around visible nodes in pixels. Defaults to `48`. */
  padding?: number;
  /** When true, exports all nodes including collapsed subtrees. Defaults to `false`. */
  includeCollapsed?: boolean;
  /** Optional explicit override for collapsed node IDs. */
  collapsedNodeIds?: readonly string[];
  /** Render subtle 24px drafting dot grid in SVG background. Defaults to `true`. */
  showGrid?: boolean;
  /** Render subtle editorial attribution footer bar. Defaults to `true`. */
  showFooter?: boolean;
}

export interface PngTargetDimensions {
  width: number;
  height: number;
  scale: number;
}

/**
 * Editorial Knowledge Studio SVG export palette (docs/DESIGN.md).
 */
const STUDIO_PALETTE = {
  background: "#121110",
  dotGrid: "#262421",
  cardFill: "#1A1917",
  cardBorder: "#2B2926",
  chipFill: "#24221F",
  chipBorder: "#34312D",
  footerFill: "#161513",
  textPrimary: "#EDEAE2",
  textSecondary: "#B0AEA8",
  textTertiary: "#8C8A84",
  textQuote: "#D0CCC2",
  accentAmber: "#E59A3C",
} as const;

const KIND_META: Record<
  AtlasNodeKind,
  { color: string; eyebrow: string; accentSide: "left" | "top" }
> = {
  root: { color: "#E59A3C", eyebrow: "ROOT", accentSide: "left" },
  section: { color: "#C8C4BA", eyebrow: "SECTION", accentSide: "top" },
  concept: { color: "#D4B483", eyebrow: "CONCEPT", accentSide: "left" },
  evidence: { color: "#7FA896", eyebrow: "EVIDENCE", accentSide: "left" },
  question: { color: "#D97757", eyebrow: "QUESTION", accentSide: "left" },
};

const EDGE_META: Record<
  AtlasEdgeRelation,
  {
    color: string;
    strokeWidth: number;
    dashArray?: string;
    opacity: number;
    markerId?: string;
    fallbackLabel: string;
  }
> = {
  hierarchy: {
    color: "#54504A",
    strokeWidth: 1.5,
    opacity: 0.95,
    fallbackLabel: "",
  },
  supports: {
    color: "#7FA896",
    strokeWidth: 1.5,
    opacity: 0.95,
    markerId: "atlas-arrow-supports",
    fallbackLabel: "SUPPORTS",
  },
  contrasts: {
    color: "#D97757",
    strokeWidth: 1.5,
    dashArray: "5 4",
    opacity: 0.95,
    markerId: "atlas-arrow-contrasts",
    fallbackLabel: "CONTRASTS",
  },
  references: {
    color: "#E59A3C",
    strokeWidth: 1.5,
    dashArray: "2 3",
    opacity: 0.85,
    markerId: "atlas-arrow-references",
    fallbackLabel: "REFERENCES",
  },
};

const FONT_SANS =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
const FONT_EDITORIAL =
  "'Newsreader', 'Cambria', 'Times New Roman', Georgia, serif";
const FONT_MONO =
  "'JetBrains Mono', ui-monospace, 'Cascadia Code', Consolas, monospace";

const DEFAULT_PNG_MAX_DIMENSION = 8192;

function sanitizeFinite(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function round1(value: number): number {
  return Math.round(sanitizeFinite(value, 0) * 10) / 10;
}

/**
 * Safely escapes XML/SVG character data and strips illegal XML 1.0 control chars.
 */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Word-wraps Unicode text (including NFC-normalized Vietnamese diacritics)
 * into lines bounded by `maxCharsPerLine`, cleanly handling explicit line breaks,
 * long unbroken tokens, and optional `maxLines` ellipsis truncation.
 */
export function wrapSvgText(
  text: string,
  maxCharsPerLine: number,
  maxLines?: number,
): string[] {
  const normalized = text.normalize("NFC").trim();
  if (normalized.length === 0) return [];

  const limit = Math.max(4, Math.floor(sanitizeFinite(maxCharsPerLine, 32)));
  const paragraphs = normalized.split(/\r?\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    const words = trimmed.split(/\s+/);
    let current = "";

    for (const word of words) {
      if (word.length > limit) {
        if (current) {
          lines.push(current);
          current = "";
        }
        let cursor = 0;
        while (cursor < word.length) {
          const slice = word.slice(cursor, cursor + limit);
          cursor += limit;
          if (cursor < word.length) {
            lines.push(slice);
          } else {
            current = slice;
          }
        }
        continue;
      }

      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= limit) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }

    if (current) {
      lines.push(current);
    }
  }

  if (
    typeof maxLines === "number" &&
    Number.isFinite(maxLines) &&
    maxLines > 0 &&
    lines.length > maxLines
  ) {
    const clipped = lines.slice(0, maxLines);
    const lastIdx = clipped.length - 1;
    let last = clipped[lastIdx].replace(/[\s.,;:!?-]+$/, "");
    if (last.length >= limit) {
      last = last.slice(0, Math.max(1, limit - 1)).replace(/[\s.,;:!?-]+$/, "");
    }
    clipped[lastIdx] = `${last}…`;
    return clipped;
  }

  return lines;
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

function formatCitationChip(
  format: DocumentFormat,
  node: AtlasFlowNode,
): string {
  const crossCitation = formatCrossNodeCitations(node, {
    maxTitleLen: 24,
    maxCount: 1,
  });
  if (crossCitation) {
    return crossCitation;
  }

  const unitIndices = Array.from(
    new Set(node.data.anchors.map((a) => a.unitIndex)),
  ).sort((a, b) => a - b);

  if (unitIndices.length === 1) {
    const idx = unitIndices[0];
    return format === "pptx"
      ? `[sl. ${String(idx).padStart(2, "0")}]`
      : `[p. ${idx}]`;
  }
  if (unitIndices.length > 1) {
    const first = unitIndices[0];
    const last = unitIndices[unitIndices.length - 1];
    if (format === "pptx") {
      return `[sl. ${String(first).padStart(2, "0")}–${String(last).padStart(2, "0")}]`;
    }
    return `[p. ${first}–${last}]`;
  }

  const [start, end] = node.data.unitRange;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `[sl. ${a}]` : `[sl. ${a}–${b}]`;
  }
  return start === end ? `[p. ${start}]` : `[p. ${start}–${end}]`;
}

interface PositionedSvgCard {
  node: AtlasFlowNode;
  x: number;
  y: number;
  width: number;
  height: number;
  citation: string;
  hiddenCount: number;
  titleLines: string[];
  titleFontSize: number;
  titleLineHeight: number;
  summaryLines: string[];
  keyPointGroups: string[][];
  quoteLines: string[];
  visibleTags: string[];
  extraKeyPointsHint: number;
}

function measureSvgCard(
  node: AtlasFlowNode,
  format: DocumentFormat,
  zoomTier: ZoomTier,
  hiddenCount: number,
): PositionedSvgCard {
  const dims = estimateNodeDimensions(node);
  const width = dims.width;
  const innerWidth = width - 32; // 16px horizontal padding each side
  const kind = node.data.kind;

  const titleFontSize = kind === "root" ? 16 : kind === "section" ? 14.5 : 13.5;
  const titleLineHeight = kind === "root" ? 22 : kind === "section" ? 20 : 19;
  const titleCharWidth = kind === "root" ? 8.6 : kind === "section" ? 7.8 : 7.3;
  const titleMaxChars = Math.max(16, Math.floor(innerWidth / titleCharWidth));
  const titleMaxLines =
    zoomTier === "macro" ? 2 : zoomTier === "meso" ? 3 : undefined;
  const titleLines = wrapSvgText(node.data.title, titleMaxChars, titleMaxLines);

  const summaryMaxChars = Math.max(20, Math.floor(innerWidth / 6.5));
  const summaryLines =
    zoomTier === "macro"
      ? []
      : wrapSvgText(
          node.data.summary,
          summaryMaxChars,
          zoomTier === "meso" ? 3 : undefined,
        );

  const nonEmptyPoints = node.data.keyPoints
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const keyPointGroups: string[][] = [];
  if (zoomTier === "micro" && nonEmptyPoints.length > 0) {
    const pointMaxChars = Math.max(18, Math.floor((innerWidth - 14) / 6.3));
    for (const point of nonEmptyPoints) {
      const wrapped = wrapSvgText(point, pointMaxChars);
      if (wrapped.length > 0) keyPointGroups.push(wrapped);
    }
  }

  const quoteText = node.data.verbatimExcerpt?.trim() ?? "";
  const quoteLines =
    zoomTier === "micro" && quoteText.length > 0
      ? wrapSvgText(`“${quoteText}”`, Math.max(18, Math.floor((innerWidth - 14) / 6.6)))
      : [];

  const cleanTags = node.data.tags
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const visibleTags =
    zoomTier === "macro"
      ? []
      : cleanTags.slice(0, zoomTier === "micro" ? 4 : 2);

  const extraKeyPointsHint =
    zoomTier === "meso" ? nonEmptyPoints.length : 0;

  // Calculate exact content height so text never clips outside the card
  let cursorY = 14; // top padding
  cursorY += 20; // header row (dot + eyebrow + citation chip)
  cursorY += 10; // gap below header
  cursorY += Math.max(1, titleLines.length) * titleLineHeight;

  if (zoomTier !== "macro") {
    if (kind === "question" && summaryLines.length > 0) {
      cursorY += 8; // dashed divider spacing
    }
    if (summaryLines.length > 0) {
      cursorY += 8 + summaryLines.length * 18;
    }
    if (keyPointGroups.length > 0) {
      cursorY += 10;
      for (const group of keyPointGroups) {
        cursorY += group.length * 17 + 4;
      }
    }
    if (quoteLines.length > 0) {
      cursorY += 10 + quoteLines.length * 18 + 6;
    }
    if (visibleTags.length > 0 || extraKeyPointsHint > 0) {
      cursorY += 12 + 22; // divider + footer chips row
    }
  } else if (hiddenCount > 0 || node.data.descendantCount > 0) {
    cursorY += 10 + 18;
  }

  const minHeight = zoomTier === "macro" ? 96 : 128;
  const height = Math.max(minHeight, Math.ceil(cursorY + 14));

  return {
    node,
    x: sanitizeFinite(node.position.x, 0),
    y: sanitizeFinite(node.position.y, 0),
    width,
    height,
    citation: formatCitationChip(format, node),
    hiddenCount,
    titleLines,
    titleFontSize,
    titleLineHeight,
    summaryLines,
    keyPointGroups,
    quoteLines,
    visibleTags,
    extraKeyPointsHint,
  };
}

interface ComputedEdgeGeometry {
  edge: AtlasFlowEdge;
  relation: AtlasEdgeRelation;
  x1: number;
  y1: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x2: number;
  y2: number;
  labelX: number;
  labelY: number;
  label: string;
}

function computeEdgeGeometry(
  edge: AtlasFlowEdge,
  src: PositionedSvgCard,
  tgt: PositionedSvgCard,
  perpendicularShift: number,
): ComputedEdgeGeometry {
  const relation: AtlasEdgeRelation = edge.data?.relation ?? "hierarchy";
  const scx = src.x + src.width / 2;
  const scy = src.y + src.height / 2;
  const tcx = tgt.x + tgt.width / 2;
  const tcy = tgt.y + tgt.height / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  let cx1: number;
  let cy1: number;
  let cx2: number;
  let cy2: number;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const yShift = perpendicularShift;
    const ctrl = Math.max(36, Math.min(150, Math.abs(dx) * 0.45));
    if (dx >= 0) {
      x1 = src.x + src.width;
      y1 = scy + yShift;
      x2 = tgt.x;
      y2 = tcy + yShift;
      cx1 = x1 + ctrl;
      cy1 = y1;
      cx2 = x2 - ctrl;
      cy2 = y2;
    } else {
      x1 = src.x;
      y1 = scy + yShift;
      x2 = tgt.x + tgt.width;
      y2 = tcy + yShift;
      cx1 = x1 - ctrl;
      cy1 = y1;
      cx2 = x2 + ctrl;
      cy2 = y2;
    }
  } else {
    const xShift = perpendicularShift;
    const ctrl = Math.max(32, Math.min(130, Math.abs(dy) * 0.45));
    if (dy >= 0) {
      x1 = scx + xShift;
      y1 = src.y + src.height;
      x2 = tcx + xShift;
      y2 = tgt.y;
      cx1 = x1;
      cy1 = y1 + ctrl;
      cx2 = x2;
      cy2 = y2 - ctrl;
    } else {
      x1 = scx + xShift;
      y1 = src.y;
      x2 = tcx + xShift;
      y2 = tgt.y + tgt.height;
      cx1 = x1;
      cy1 = y1 - ctrl;
      cx2 = x2;
      cy2 = y2 + ctrl;
    }
  }

  // Cubic Bezier midpoint B(0.5)
  const labelX = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2;
  const labelY = 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2;

  const customLabel = edge.data?.label?.trim() ?? "";
  const label = customLabel || EDGE_META[relation].fallbackLabel;

  return {
    edge,
    relation,
    x1,
    y1,
    cx1,
    cy1,
    cx2,
    cy2,
    x2,
    y2,
    labelX,
    labelY,
    label,
  };
}

/**
 * Pure data-driven SVG renderer for MindAtlas graphs following the
 * Editorial Knowledge Studio design tokens (`docs/DESIGN.md`).
 *
 * - Respects currently open branches via `computeVisibleGraph` by default.
 * - Produces self-contained, XML-safe, zero-NaN SVG with dot grid, Bezier edges,
 *   arrow `<marker>`s, kind accent rules, Vietnamese text wrapping, and footer strip.
 */
export function renderAtlasToSvg(
  graph: AtlasGraphRecord,
  documentMeta: AtlasExportDocumentMeta,
  options: RenderAtlasToSvgOptions = {},
): string {
  const zoomTier: ZoomTier = options.zoomTier ?? "meso";
  const padding = Math.max(16, Math.round(sanitizeFinite(options.padding, 48)));
  const showGrid = options.showGrid ?? true;
  const showFooter = options.showFooter ?? true;
  const footerHeight = showFooter ? 40 : 0;

  let visibleNodes: AtlasFlowNode[];
  let visibleEdges: AtlasFlowEdge[];
  let hiddenCountByParent: Map<string, number>;

  if (options.includeCollapsed) {
    const idSet = new Set(graph.nodes.map((n) => n.id));
    visibleNodes = [...graph.nodes];
    visibleEdges = graph.edges.filter(
      (e) => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target,
    );
    hiddenCountByParent = new Map();
  } else {
    const collapsedIds = resolveCollapsedIds(graph, options.collapsedNodeIds);
    const visible = computeVisibleGraph(graph.nodes, graph.edges, collapsedIds);
    visibleNodes = visible.nodes;
    visibleEdges = visible.edges.filter((e) => e.source !== e.target);
    hiddenCountByParent = visible.hiddenCountByParent;
  }

  const docTitle = documentMeta.title.trim() || "MindAtlas";
  const safeDocTitle = escapeXml(docTitle);

  if (visibleNodes.length === 0) {
    const emptyW = 720;
    const emptyH = 280 + footerHeight;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${emptyW} ${emptyH}" width="${emptyW}" height="${emptyH}" role="img" aria-label="MindAtlas — ${safeDocTitle}">`,
      `  <title>${safeDocTitle}</title>`,
      `  <defs>`,
      `    <pattern id="atlas-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
      `      <circle cx="1" cy="1" r="1" fill="${STUDIO_PALETTE.dotGrid}" />`,
      `    </pattern>`,
      `  </defs>`,
      `  <rect x="0" y="0" width="${emptyW}" height="${emptyH}" fill="${STUDIO_PALETTE.background}" />`,
      showGrid
        ? `  <rect x="0" y="0" width="${emptyW}" height="${emptyH}" fill="url(#atlas-dot-grid)" />`
        : "",
      `  <text x="${emptyW / 2}" y="${(emptyH - footerHeight) / 2}" text-anchor="middle" fill="${STUDIO_PALETTE.textSecondary}" font-family="${FONT_SANS}" font-size="14">Chưa có nút tri thức hiển thị để xuất</text>`,
      showFooter
        ? renderFooterBar(emptyW, emptyH, footerHeight, docTitle, 0, documentMeta.format, zoomTier)
        : "",
      `</svg>`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const cards = visibleNodes.map((node) =>
    measureSvgCard(
      node,
      documentMeta.format,
      zoomTier,
      hiddenCountByParent.get(node.id) ?? 0,
    ),
  );
  const cardById = new Map<string, PositionedSvgCard>(
    cards.map((card) => [card.node.id, card]),
  );

  // Detect parallel/bidirectional node pairs so overlapping edges separate gently
  const pairCount = new Map<string, number>();
  const pairSeen = new Map<string, number>();
  for (const edge of visibleEdges) {
    if (!cardById.has(edge.source) || !cardById.has(edge.target)) continue;
    const pairKey =
      edge.source < edge.target
        ? `${edge.source}::${edge.target}`
        : `${edge.target}::${edge.source}`;
    pairCount.set(pairKey, (pairCount.get(pairKey) ?? 0) + 1);
  }

  const edgeGeometries: ComputedEdgeGeometry[] = [];
  for (const edge of visibleEdges) {
    const src = cardById.get(edge.source);
    const tgt = cardById.get(edge.target);
    if (!src || !tgt) continue;

    const pairKey =
      edge.source < edge.target
        ? `${edge.source}::${edge.target}`
        : `${edge.target}::${edge.source}`;
    const totalForPair = pairCount.get(pairKey) ?? 1;
    const idxForPair = pairSeen.get(pairKey) ?? 0;
    pairSeen.set(pairKey, idxForPair + 1);

    const shift =
      totalForPair > 1
        ? (idxForPair - (totalForPair - 1) / 2) * 18
        : 0;

    edgeGeometries.push(computeEdgeGeometry(edge, src, tgt, shift));
  }

  // Exact bounding box across all cards and edge curves
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const card of cards) {
    minX = Math.min(minX, card.x);
    minY = Math.min(minY, card.y);
    maxX = Math.max(maxX, card.x + card.width);
    maxY = Math.max(maxY, card.y + card.height);
  }

  for (const eg of edgeGeometries) {
    minX = Math.min(minX, eg.x1, eg.x2, eg.cx1, eg.cx2, eg.labelX - 48);
    minY = Math.min(minY, eg.y1, eg.y2, eg.cy1, eg.cy2, eg.labelY - 16);
    maxX = Math.max(maxX, eg.x1, eg.x2, eg.cx1, eg.cx2, eg.labelX + 48);
    maxY = Math.max(maxY, eg.y1, eg.y2, eg.cy1, eg.cy2, eg.labelY + 16);
  }

  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const totalWidth = Math.max(480, Math.ceil(contentW + padding * 2));
  const totalHeight = Math.ceil(contentH + padding * 2 + footerHeight);

  // Center horizontally if graph is narrower than minimum canvas width
  const extraX = Math.max(0, (totalWidth - (contentW + padding * 2)) / 2);
  const offsetX = padding + extraX - minX;
  const offsetY = padding - minY;

  const clipDefs: string[] = [];
  const edgeElements: string[] = [];
  const labelElements: string[] = [];
  const nodeElements: string[] = [];

  for (const eg of edgeGeometries) {
    const style = EDGE_META[eg.relation];
    const x1 = round1(eg.x1 + offsetX);
    const y1 = round1(eg.y1 + offsetY);
    const cx1 = round1(eg.cx1 + offsetX);
    const cy1 = round1(eg.cy1 + offsetY);
    const cx2 = round1(eg.cx2 + offsetX);
    const cy2 = round1(eg.cy2 + offsetY);
    const x2 = round1(eg.x2 + offsetX);
    const y2 = round1(eg.y2 + offsetY);

    const attrs: string[] = [
      `d="M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}"`,
      `fill="none"`,
      `stroke="${style.color}"`,
      `stroke-width="${style.strokeWidth}"`,
      `stroke-linecap="round"`,
    ];
    if (style.dashArray) attrs.push(`stroke-dasharray="${style.dashArray}"`);
    if (style.opacity < 1) attrs.push(`opacity="${style.opacity}"`);
    if (style.markerId) attrs.push(`marker-end="url(#${style.markerId})"`);

    edgeElements.push(
      `    <path data-edge-id="${escapeXml(eg.edge.id)}" data-edge-relation="${eg.relation}" ${attrs.join(" ")} />`,
    );

    const shouldRenderLabel =
      zoomTier !== "macro" &&
      eg.label.length > 0 &&
      (eg.relation !== "hierarchy" || Boolean(eg.edge.data?.label?.trim()));

    if (shouldRenderLabel) {
      const displayLabel =
        eg.label.length > 26 ? `${eg.label.slice(0, 25).trimEnd()}…` : eg.label;
      const pillW = Math.max(54, Math.round(displayLabel.length * 6.4 + 14));
      const pillH = 20;
      const lx = round1(eg.labelX + offsetX);
      const ly = round1(eg.labelY + offsetY);
      const rx = round1(lx - pillW / 2);
      const ry = round1(ly - pillH / 2);

      labelElements.push(
        `    <g class="atlas-edge-label">`,
        `      <rect x="${rx}" y="${ry}" width="${pillW}" height="${pillH}" rx="4" fill="${STUDIO_PALETTE.cardFill}" stroke="${style.color}" stroke-opacity="0.55" stroke-width="1" />`,
        `      <text x="${lx}" y="${round1(ly + 3.5)}" text-anchor="middle" fill="${style.color}" font-family="${FONT_MONO}" font-size="9.5" font-weight="500" letter-spacing="0.5">${escapeXml(displayLabel.toUpperCase())}</text>`,
        `    </g>`,
      );
    }
  }

  cards.forEach((card, index) => {
    const kindInfo = KIND_META[card.node.data.kind];
    const x = round1(card.x + offsetX);
    const y = round1(card.y + offsetY);
    const w = card.width;
    const h = card.height;
    const clipId = `atlas-card-clip-${index}`;

    clipDefs.push(
      `    <clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" /></clipPath>`,
    );

    const lines: string[] = [];
    lines.push(
      `    <g data-node-id="${escapeXml(card.node.id)}" data-node-kind="${card.node.data.kind}">`,
    );

    // Card surface & 1px border
    const borderStroke =
      card.node.data.kind === "root"
        ? STUDIO_PALETTE.accentAmber
        : STUDIO_PALETTE.cardBorder;
    const borderOpacity = card.node.data.kind === "root" ? ` stroke-opacity="0.55"` : "";
    lines.push(
      `      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${STUDIO_PALETTE.cardFill}" stroke="${borderStroke}"${borderOpacity} stroke-width="1" />`,
    );

    // Crisp 3px kind accent rule clipped to card corners
    if (kindInfo.accentSide === "top") {
      lines.push(
        `      <rect x="${x}" y="${y}" width="${w}" height="3" fill="${kindInfo.color}" clip-path="url(#${clipId})" />`,
      );
    } else {
      lines.push(
        `      <rect x="${x}" y="${y}" width="3" height="${h}" fill="${kindInfo.color}" clip-path="url(#${clipId})" />`,
      );
    }

    // Header: kind dot + mono eyebrow + right-aligned citation chip (+ collapsed badge if any)
    const headerCenterY = round1(y + 24);
    lines.push(
      `      <circle cx="${round1(x + 20)}" cy="${round1(headerCenterY - 3)}" r="3.2" fill="${kindInfo.color}" />`,
      `      <text x="${round1(x + 29)}" y="${headerCenterY}" fill="${kindInfo.color}" font-family="${FONT_MONO}" font-size="10" font-weight="600" letter-spacing="0.8">${kindInfo.eyebrow}</text>`,
    );

    // Citation chip (clamped to never collide with left kind eyebrow)
    const citText = card.citation;
    const maxCitW = Math.max(88, w - 106);
    const citW = Math.min(maxCitW, Math.max(46, Math.round(citText.length * 6.0 + 12)));
    const citX = round1(x + w - 14 - citW);
    const citY = round1(y + 13);
    lines.push(
      `      <rect x="${citX}" y="${citY}" width="${citW}" height="18" rx="4" fill="${STUDIO_PALETTE.chipFill}" stroke="${STUDIO_PALETTE.chipBorder}" stroke-width="1" />`,
      `      <text x="${round1(citX + citW / 2)}" y="${round1(citY + 12.5)}" text-anchor="middle" fill="${STUDIO_PALETTE.textSecondary}" font-family="${FONT_MONO}" font-size="9.5" font-weight="500">${escapeXml(citText)}</text>`,
    );

    // Collapsed hidden-descendants badge
    if (card.hiddenCount > 0) {
      const badgeText = `+${card.hiddenCount}`;
      const badgeW = Math.max(28, Math.round(badgeText.length * 6.5 + 10));
      const badgeX = round1(citX - badgeW - 6);
      lines.push(
        `      <rect x="${badgeX}" y="${citY}" width="${badgeW}" height="18" rx="4" fill="#2A2116" stroke="${STUDIO_PALETTE.accentAmber}" stroke-opacity="0.55" stroke-width="1" />`,
        `      <text x="${round1(badgeX + badgeW / 2)}" y="${round1(citY + 12.5)}" text-anchor="middle" fill="${STUDIO_PALETTE.accentAmber}" font-family="${FONT_MONO}" font-size="10" font-weight="600">${escapeXml(badgeText)}</text>`,
      );
    }

    // Title block
    let cursorY = y + 44;
    const titleFont =
      card.node.data.kind === "root" ? FONT_EDITORIAL : FONT_SANS;
    const titleWeight = card.node.data.kind === "root" ? "600" : "600";
    for (const line of card.titleLines) {
      cursorY += card.titleLineHeight - 4;
      lines.push(
        `      <text x="${round1(x + 16)}" y="${round1(cursorY)}" fill="${STUDIO_PALETTE.textPrimary}" font-family="${titleFont}" font-size="${card.titleFontSize}" font-weight="${titleWeight}">${escapeXml(line)}</text>`,
      );
      cursorY += 4;
    }

    if (zoomTier === "macro") {
      const count = card.hiddenCount || card.node.data.descendantCount;
      if (count > 0) {
        const metaY = round1(cursorY + 18);
        lines.push(
          `      <text x="${round1(x + 16)}" y="${metaY}" fill="${STUDIO_PALETTE.textTertiary}" font-family="${FONT_MONO}" font-size="10">${count} nhánh con</text>`,
        );
      }
    } else {
      // Question subtle dashed divider
      if (card.node.data.kind === "question" && card.summaryLines.length > 0) {
        const divY = round1(cursorY + 5);
        lines.push(
          `      <line x1="${round1(x + 16)}" y1="${divY}" x2="${round1(x + w - 16)}" y2="${divY}" stroke="${STUDIO_PALETTE.cardBorder}" stroke-dasharray="3 3" stroke-width="1" />`,
        );
        cursorY += 8;
      }

      // Summary block
      if (card.summaryLines.length > 0) {
        cursorY += 8;
        for (const line of card.summaryLines) {
          cursorY += 14;
          lines.push(
            `      <text x="${round1(x + 16)}" y="${round1(cursorY)}" fill="${STUDIO_PALETTE.textSecondary}" font-family="${FONT_SANS}" font-size="12" font-weight="400">${escapeXml(line)}</text>`,
          );
          cursorY += 4;
        }
      }

      // Micro: KeyPoints bullet list
      if (card.keyPointGroups.length > 0) {
        cursorY += 10;
        for (const group of card.keyPointGroups) {
          const dotY = round1(cursorY + 9);
          lines.push(
            `      <circle cx="${round1(x + 20)}" cy="${dotY}" r="2.2" fill="${kindInfo.color}" />`,
          );
          for (const line of group) {
            cursorY += 13;
            lines.push(
              `      <text x="${round1(x + 29)}" y="${round1(cursorY)}" fill="${STUDIO_PALETTE.textPrimary}" font-family="${FONT_SANS}" font-size="11.5" font-weight="400">${escapeXml(line)}</text>`,
            );
            cursorY += 4;
          }
          cursorY += 4;
        }
      }

      // Micro: Verbatim Excerpt with editorial left rule
      if (card.quoteLines.length > 0) {
        cursorY += 10;
        const quoteStartY = cursorY;
        const quoteBlockH = card.quoteLines.length * 18 + 4;
        const quoteRuleColor =
          card.node.data.kind === "evidence"
            ? KIND_META.evidence.color
            : STUDIO_PALETTE.accentAmber;
        lines.push(
          `      <rect x="${round1(x + 16)}" y="${round1(quoteStartY)}" width="2" height="${quoteBlockH}" rx="1" fill="${quoteRuleColor}" />`,
        );
        cursorY += 2;
        for (const line of card.quoteLines) {
          cursorY += 14;
          lines.push(
            `      <text x="${round1(x + 26)}" y="${round1(cursorY)}" fill="${STUDIO_PALETTE.textQuote}" font-family="${FONT_EDITORIAL}" font-size="12" font-style="italic">${escapeXml(line)}</text>`,
          );
          cursorY += 4;
        }
        cursorY += 4;
      }

      // Footer row: tags + meso keyPoints count indicator
      if (card.visibleTags.length > 0 || card.extraKeyPointsHint > 0) {
        const ruleY = round1(cursorY + 10);
        lines.push(
          `      <line x1="${round1(x + 16)}" y1="${ruleY}" x2="${round1(x + w - 16)}" y2="${ruleY}" stroke="${STUDIO_PALETTE.cardBorder}" stroke-width="1" />`,
        );
        let tagX = x + 16;
        const tagY = round1(ruleY + 7);
        const maxTagRight = x + w - 16 - (card.extraKeyPointsHint > 0 ? 58 : 0);

        for (const tag of card.visibleTags) {
          const shortTag = tag.length > 16 ? `${tag.slice(0, 15)}…` : tag;
          const label = `#${shortTag}`;
          const pillW = Math.round(label.length * 5.8 + 10);
          if (tagX + pillW > maxTagRight) break;
          lines.push(
            `      <rect x="${round1(tagX)}" y="${tagY}" width="${pillW}" height="17" rx="4" fill="${STUDIO_PALETTE.chipFill}" />`,
            `      <text x="${round1(tagX + 5)}" y="${round1(tagY + 12)}" fill="${STUDIO_PALETTE.textTertiary}" font-family="${FONT_MONO}" font-size="9.5">${escapeXml(label)}</text>`,
          );
          tagX += pillW + 5;
        }

        if (card.extraKeyPointsHint > 0) {
          lines.push(
            `      <text x="${round1(x + w - 16)}" y="${round1(tagY + 12)}" text-anchor="end" fill="${STUDIO_PALETTE.textTertiary}" font-family="${FONT_MONO}" font-size="9.5">${card.extraKeyPointsHint} điểm</text>`,
          );
        }
      }
    }

    lines.push(`    </g>`);
    nodeElements.push(lines.join("\n"));
  });

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" width="${totalWidth}" height="${totalHeight}" role="img" aria-label="MindAtlas — ${safeDocTitle}">`,
    `  <title>${safeDocTitle}</title>`,
    `  <defs>`,
    `    <pattern id="atlas-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
    `      <circle cx="1" cy="1" r="1" fill="${STUDIO_PALETTE.dotGrid}" />`,
    `    </pattern>`,
    `    <marker id="atlas-arrow-supports" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">`,
    `      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${EDGE_META.supports.color}" />`,
    `    </marker>`,
    `    <marker id="atlas-arrow-contrasts" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">`,
    `      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${EDGE_META.contrasts.color}" />`,
    `    </marker>`,
    `    <marker id="atlas-arrow-references" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">`,
    `      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${EDGE_META.references.color}" />`,
    `    </marker>`,
    ...clipDefs,
    `  </defs>`,
    `  <rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${STUDIO_PALETTE.background}" />`,
    showGrid
      ? `  <rect x="0" y="0" width="${totalWidth}" height="${totalHeight - footerHeight}" fill="url(#atlas-dot-grid)" />`
      : "",
    `  <g id="atlas-edges">`,
    ...edgeElements,
    `  </g>`,
    `  <g id="atlas-nodes">`,
    ...nodeElements,
    `  </g>`,
    labelElements.length > 0
      ? [`  <g id="atlas-edge-labels">`, ...labelElements, `  </g>`].join("\n")
      : "",
    showFooter
      ? renderFooterBar(
          totalWidth,
          totalHeight,
          footerHeight,
          docTitle,
          cards.length,
          documentMeta.format,
          zoomTier,
          documentMeta.workspaceKind,
          documentMeta.sourceDocumentTitles,
        )
      : "",
    `</svg>`,
  ].filter(Boolean);

  return svgParts.join("\n");
}

function renderFooterBar(
  totalWidth: number,
  totalHeight: number,
  footerHeight: number,
  docTitle: string,
  nodeCount: number,
  format: DocumentFormat,
  zoomTier: ZoomTier,
  workspaceKind?: WorkspaceKind,
  sourceDocumentTitles?: readonly string[],
): string {
  const barY = totalHeight - footerHeight;
  const textY = round1(barY + footerHeight / 2 + 4);
  const maxTitleChars = Math.max(18, Math.floor((totalWidth - 280) / 7));
  const clippedTitle =
    docTitle.length > maxTitleChars
      ? `${docTitle.slice(0, maxTitleChars - 1).trimEnd()}…`
      : docTitle;
  const sourceSuffix =
    workspaceKind === "cross" && sourceDocumentTitles && sourceDocumentTitles.length > 0
      ? ` · ${sourceDocumentTitles.length} nguồn`
      : "";
  const caption = `MindAtlas · ${clippedTitle} · ${nodeCount} nút${sourceSuffix}`;
  const rightMeta =
    workspaceKind === "cross"
      ? `CROSS-ATLAS · ${zoomTier.toUpperCase()}`
      : `${format.toUpperCase()} · ${zoomTier.toUpperCase()}`;

  return [
    `  <g id="atlas-footer">`,
    `    <rect x="0" y="${barY}" width="${totalWidth}" height="${footerHeight}" fill="${STUDIO_PALETTE.footerFill}" />`,
    `    <line x1="0" y1="${barY}" x2="${totalWidth}" y2="${barY}" stroke="${STUDIO_PALETTE.cardBorder}" stroke-width="1" />`,
    `    <rect x="18" y="${round1(barY + footerHeight / 2 - 4)}" width="8" height="8" rx="2" fill="${STUDIO_PALETTE.accentAmber}" />`,
    `    <text x="34" y="${textY}" fill="${STUDIO_PALETTE.textSecondary}" font-family="${FONT_SANS}" font-size="11.5" font-weight="500">${escapeXml(caption)}</text>`,
    `    <text x="${totalWidth - 18}" y="${textY}" text-anchor="end" fill="${STUDIO_PALETTE.textTertiary}" font-family="${FONT_MONO}" font-size="10.5" letter-spacing="0.6">${escapeXml(rightMeta)}</text>`,
    `  </g>`,
  ].join("\n");
}

/**
 * Extracts explicit pixel dimensions from an SVG string (width/height attrs or viewBox).
 */
function extractSvgDimensions(svgString: string): { width: number; height: number } {
  const widthMatch = svgString.match(/\bwidth="(\d+(?:\.\d+)?)"/);
  const heightMatch = svgString.match(/\bheight="(\d+(?:\.\d+)?)"/);
  if (widthMatch && heightMatch) {
    const w = Number(widthMatch[1]);
    const h = Number(heightMatch[1]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  const viewBoxMatch = svgString.match(
    /\bviewBox="[^"]*\s(\d+(?:\.\d+)?)\s(\d+(?:\.\d+)?)"/,
  );
  if (viewBoxMatch) {
    const w = Number(viewBoxMatch[1]);
    const h = Number(viewBoxMatch[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  return { width: 1200, height: 800 };
}

/**
 * Pure helper that computes Retina PNG pixel dimensions clamped safely within
 * `maxDimension` (default 8192px per side) while preserving aspect ratio.
 */
export function computePngTargetDimensions(
  svgWidth: number,
  svgHeight: number,
  scale = 2,
  maxDimension = DEFAULT_PNG_MAX_DIMENSION,
): PngTargetDimensions {
  const safeW = Math.max(1, sanitizeFinite(svgWidth, 1200));
  const safeH = Math.max(1, sanitizeFinite(svgHeight, 800));
  const desiredScale = Math.max(0.25, sanitizeFinite(scale, 2));
  const cap = Math.max(64, Math.floor(sanitizeFinite(maxDimension, DEFAULT_PNG_MAX_DIMENSION)));

  const maxSide = Math.max(safeW, safeH);
  const clampedScale =
    maxSide * desiredScale > cap ? cap / maxSide : desiredScale;

  const width = Math.max(1, Math.min(cap, Math.round(safeW * clampedScale)));
  const height = Math.max(1, Math.min(cap, Math.round(safeH * clampedScale)));

  return { width, height, scale: clampedScale };
}

/**
 * Browser-side rasterizer: loads a self-contained SVG string into an `Image`
 * via Blob URL, draws onto an offscreen `<canvas>` at Retina `scale` (clamped
 * to `maxDimension = 8192px` to prevent GPU/memory OOM), and exports `image/png`.
 */
export async function renderSvgToPngBlob(
  svgString: string,
  scale = 2,
  options?: { maxDimension?: number },
): Promise<Blob> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("renderSvgToPngBlob chỉ hỗ trợ chạy trên trình duyệt.");
  }

  const { width: svgWidth, height: svgHeight } = extractSvgDimensions(svgString);
  const target = computePngTargetDimensions(
    svgWidth,
    svgHeight,
    scale,
    options?.maxDimension ?? DEFAULT_PNG_MAX_DIMENSION,
  );

  // Scale root SVG width/height to target Retina pixels while keeping viewBox
  // intact so the browser rasterizes vector curves & glyphs natively at 2x.
  const scaledSvgString = svgString.replace(
    /<svg\b([^>]*)>/,
    (_match, attrs: string) => {
      let nextAttrs = attrs;
      nextAttrs = /\bwidth="/.test(nextAttrs)
        ? nextAttrs.replace(/\bwidth="[^"]*"/, `width="${target.width}"`)
        : `${nextAttrs} width="${target.width}"`;
      nextAttrs = /\bheight="/.test(nextAttrs)
        ? nextAttrs.replace(/\bheight="[^"]*"/, `height="${target.height}"`)
        : `${nextAttrs} height="${target.height}"`;
      if (!/\bviewBox="/.test(nextAttrs)) {
        nextAttrs = `${nextAttrs} viewBox="0 0 ${svgWidth} ${svgHeight}"`;
      }
      return `<svg${nextAttrs}>`;
    },
  );

  const svgBlob = new Blob([scaledSvgString], {
    type: "image/svg+xml;charset=utf-8",
  });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error("Không thể nạp dữ liệu vector SVG để chuyển sang PNG."));
      image.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Trình duyệt không hỗ trợ ngữ cảnh vẽ Canvas 2D.");
    }

    ctx.fillStyle = STUDIO_PALETTE.background;
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, target.width, target.height);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0) {
            resolve(blob);
          } else {
            reject(new Error("Không thể mã hóa ảnh PNG từ khung vẽ Canvas."));
          }
        },
        "image/png",
      );
    });

    return pngBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
