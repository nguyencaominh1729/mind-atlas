import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { AtlasFlowEdge, AtlasFlowNode, AtlasNodeKind } from "@/types/atlas";

/**
 * Default debounce window (ms) while applying ELK auto-layout during NDJSON
 * AI streaming so canvas interactions stay locked at 60fps.
 */
export const LAYOUT_STREAM_DEBOUNCE_MS = 180;

export interface NodeBoxDimensions {
  width: number;
  height: number;
}

export interface AtlasLayoutOptions {
  /** Hierarchical flow axis; defaults to left-to-right ("RIGHT") */
  direction?: "RIGHT" | "DOWN";
  /** Ignore existing `pinnedPosition: true` flags and clear them ("Re-layout All") */
  resetPinned?: boolean;
  /** Minimum sibling spacing along the cross-axis (px) */
  nodeSpacing?: number;
  /** Minimum spacing between hierarchy layers (px) */
  layerSpacing?: number;
}

export interface AtlasLayoutResult {
  nodes: AtlasFlowNode[];
  width: number;
  height: number;
  elapsedMs: number;
}

export interface DebouncedLayoutScheduler {
  schedule: (task: () => Promise<void> | void) => void;
  flush: (task: () => Promise<void> | void) => void;
  cancel: () => void;
}

const DEFAULT_WIDTH_BY_KIND: Record<AtlasNodeKind, number> = {
  root: 340,
  section: 312,
  concept: 296,
  evidence: 308,
  question: 296,
};

const MIN_HEIGHT_BY_KIND: Record<AtlasNodeKind, number> = {
  root: 224,
  section: 212,
  concept: 216,
  evidence: 236,
  question: 224,
};

interface PlacedBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

let elkInstance: InstanceType<typeof ELK> | null = null;

function getElkInstance(): InstanceType<typeof ELK> {
  if (!elkInstance) {
    elkInstance = new ELK();
  }
  return elkInstance;
}

/**
 * Deterministic nominal card footprint synced between the ELK layout engine
 * and `AtlasNode` CSS width/height budgets so cards never overlap across LODs.
 */
export function estimateNodeDimensions(node: AtlasFlowNode): NodeBoxDimensions {
  const { kind, title, summary, anchors, tags, keyPoints, verbatimExcerpt } =
    node.data;

  const nominalWidth = DEFAULT_WIDTH_BY_KIND[kind] ?? 296;
  const measuredW = node.measured?.width;
  const measuredH = node.measured?.height;

  const width =
    typeof measuredW === "number" && Number.isFinite(measuredW) && measuredW >= 220
      ? Math.round(Math.max(nominalWidth, Math.min(measuredW, 380)))
      : nominalWidth;

  const titleCharsPerLine = kind === "root" ? 24 : kind === "section" ? 28 : 31;
  const titleLines = Math.max(
    1,
    Math.min(3, Math.ceil((title?.trim().length || 1) / titleCharsPerLine)),
  );
  const titleLineHeight = kind === "root" ? 26 : kind === "section" ? 22 : 20;

  const summaryTrimmed = summary?.trim() ?? "";
  const summaryLines =
    summaryTrimmed.length > 0
      ? Math.max(1, Math.min(3, Math.ceil(summaryTrimmed.length / 38)))
      : 0;
  const summaryHeight = summaryLines > 0 ? summaryLines * 20 + 8 : 0;

  const hasFooter = anchors.length > 0 || tags.length > 0;
  const footerHeight = hasFooter ? 36 : 0;

  // Reserve full Micro card budget (<= 276px with internal scroll) so Macro/Meso/Micro never collide
  const hasRichMicro = Boolean(verbatimExcerpt) || keyPoints.length > 0;
  const microBonus = hasRichMicro
    ? 44 + (verbatimExcerpt ? 24 : 0) + Math.min(keyPoints.length, 3) * 12
    : 0;

  const estimatedHeight = Math.round(
    Math.min(
      284,
      Math.max(
        MIN_HEIGHT_BY_KIND[kind] ?? 216,
        40 + titleLines * titleLineHeight + summaryHeight + footerHeight + microBonus + 28,
      ),
    ),
  );

  const height =
    typeof measuredH === "number" && Number.isFinite(measuredH) && measuredH >= 96
      ? Math.round(Math.max(estimatedHeight, Math.min(measuredH, 320)))
      : estimatedHeight;

  return { width, height };
}

function boxesOverlapWithGap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gap: number,
): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

/**
 * Selects structural edges for ELK layering:
 * 1. Always includes `hierarchy` edges between existing distinct nodes.
 * 2. Includes non-hierarchy edges only when the target has no incoming
 *    `hierarchy` edge and the edge flows forward in depth (prevents cross-links
 *    like `references` from inverting chapter layers).
 */
function selectLayoutEdges(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): ElkExtendedEdge[] {
  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const hasHierarchyParent = new Set<string>();
  for (const edge of edges) {
    if (
      edge.source !== edge.target &&
      nodeById.has(edge.source) &&
      nodeById.has(edge.target) &&
      edge.data?.relation === "hierarchy"
    ) {
      hasHierarchyParent.add(edge.target);
    }
  }

  const elkEdges: ElkExtendedEdge[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (edge.source === edge.target) continue;
    const srcNode = nodeById.get(edge.source);
    const tgtNode = nodeById.get(edge.target);
    if (!srcNode || !tgtNode) continue;

    const relation = edge.data?.relation ?? "hierarchy";
    if (relation !== "hierarchy") {
      if (hasHierarchyParent.has(edge.target)) continue;
      if (tgtNode.data.depth < srcNode.data.depth) continue;
    }

    const pairKey = `${edge.source}->${edge.target}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    elkEdges.push({
      id: edge.id || `elk_edge_${i}`,
      sources: [edge.source],
      targets: [edge.target],
    });
  }

  return elkEdges;
}

function sanitizeCoord(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : Math.round(fallback);
}

/**
 * Resolves any residual bounding-box overlaps between unpinned nodes and
 * immovable pinned nodes (or earlier unpinned nodes), never mutating pinned
 * coordinates.
 */
function resolveUnpinnedOverlaps(params: {
  nodes: AtlasFlowNode[];
  dimensions: ReadonlyMap<string, NodeBoxDimensions>;
  pinnedIds: ReadonlySet<string>;
  direction: "RIGHT" | "DOWN";
  clearance: number;
}): AtlasFlowNode[] {
  const { nodes, dimensions, pinnedIds, direction, clearance } = params;

  const placed: PlacedBox[] = [];
  const positionById = new Map<string, { x: number; y: number }>();

  // 1. Seed immovable pinned nodes first with their exact coordinates
  for (const node of nodes) {
    if (!pinnedIds.has(node.id)) continue;
    const dims = dimensions.get(node.id) ?? { width: 296, height: 160 };
    const x = sanitizeCoord(node.position.x, 0);
    const y = sanitizeCoord(node.position.y, 0);
    placed.push({ id: node.id, x, y, width: dims.width, height: dims.height });
    positionById.set(node.id, { x, y });
  }

  // 2. Place unpinned nodes in deterministic spatial order, nudging cleanly past obstacles
  const unpinned = nodes
    .filter((node) => !pinnedIds.has(node.id))
    .sort((a, b) =>
      direction === "RIGHT"
        ? a.position.x - b.position.x || a.position.y - b.position.y
        : a.position.y - b.position.y || a.position.x - b.position.x,
    );

  const maxIterations = Math.max(32, nodes.length * 4);

  for (const node of unpinned) {
    const dims = dimensions.get(node.id) ?? { width: 296, height: 160 };
    let x = sanitizeCoord(node.position.x, 0);
    let y = sanitizeCoord(node.position.y, 0);

    let iterations = 0;
    let shifted = true;
    while (shifted && iterations < maxIterations) {
      shifted = false;
      iterations++;

      for (const obstacle of placed) {
        if (
          boxesOverlapWithGap(
            { x, y, width: dims.width, height: dims.height },
            obstacle,
            clearance,
          )
        ) {
          if (direction === "RIGHT") {
            y = Math.round(obstacle.y + obstacle.height + clearance);
          } else {
            x = Math.round(obstacle.x + obstacle.width + clearance);
          }
          shifted = true;
          break;
        }
      }
    }

    // Hard safety fallback if dense clusters ever exhaust local nudging
    if (shifted) {
      if (direction === "RIGHT") {
        let maxBottom = 0;
        for (const box of placed) {
          maxBottom = Math.max(maxBottom, box.y + box.height);
        }
        y = Math.round(maxBottom + clearance);
      } else {
        let maxRight = 0;
        for (const box of placed) {
          maxRight = Math.max(maxRight, box.x + box.width);
        }
        x = Math.round(maxRight + clearance);
      }
    }

    placed.push({ id: node.id, x, y, width: dims.width, height: dims.height });
    positionById.set(node.id, { x, y });
  }

  return nodes.map((node) => {
    const pos = positionById.get(node.id);
    if (!pos) return node;
    return {
      ...node,
      position: pos,
    };
  });
}

function computeBoundingBox(
  nodes: readonly AtlasFlowNode[],
  dimensions: ReadonlyMap<string, NodeBoxDimensions>,
): { width: number; height: number } {
  if (nodes.length === 0) return { width: 0, height: 0 };

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    const dims = dimensions.get(node.id) ?? { width: 296, height: 160 };
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + dims.width);
    maxY = Math.max(maxY, node.position.y + dims.height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return { width: 0, height: 0 };
  }

  return {
    width: Math.max(0, Math.round(maxX - minX)),
    height: Math.max(0, Math.round(maxY - minY)),
  };
}

/**
 * Computes a deterministic layered layout using `elkjs/lib/elk.bundled.js`
 * (Turbopack-safe, zero `web-worker` dependency).
 *
 * - Estimates content-based bounding boxes so cards never collide.
 * - Preserves exact `{ x, y }` coordinates for `pinnedPosition: true` nodes
 *   unless `options.resetPinned` is enabled ("Re-layout All").
 * - Runs a deterministic AABB post-pass on unpinned nodes so no node ever
 *   overlaps a pinned node or produces `NaN`.
 */
export async function computeAtlasLayout(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
  options: AtlasLayoutOptions = {},
): Promise<AtlasLayoutResult> {
  const start = performance.now();
  if (nodes.length === 0) {
    return { nodes: [], width: 0, height: 0, elapsedMs: 0 };
  }

  const direction = options.direction ?? "RIGHT";
  const resetPinned = options.resetPinned ?? false;
  const nodeSpacing = Math.max(24, Math.round(options.nodeSpacing ?? 48));
  const layerSpacing = Math.max(48, Math.round(options.layerSpacing ?? 92));

  const dimensions = new Map<string, NodeBoxDimensions>();
  const pinnedIds = new Set<string>();

  for (const node of nodes) {
    dimensions.set(node.id, estimateNodeDimensions(node));
    if (
      !resetPinned &&
      node.data.pinnedPosition === true &&
      Number.isFinite(node.position.x) &&
      Number.isFinite(node.position.y)
    ) {
      pinnedIds.add(node.id);
    }
  }

  // Fast-path when every node is already manually pinned and not resetting
  if (!resetPinned && pinnedIds.size === nodes.length) {
    const cloned = nodes.map((node) => ({
      ...node,
      position: {
        x: sanitizeCoord(node.position.x, 0),
        y: sanitizeCoord(node.position.y, 0),
      },
    }));
    const bounds = computeBoundingBox(cloned, dimensions);
    return {
      nodes: cloned,
      width: bounds.width,
      height: bounds.height,
      elapsedMs: Math.max(0, Math.round(performance.now() - start)),
    };
  }

  const elkChildren: ElkNode[] = nodes.map((node) => {
    const dims = dimensions.get(node.id)!;
    return {
      id: node.id,
      width: dims.width,
      height: dims.height,
    };
  });

  const elkEdges = selectLayoutEdges(nodes, edges);

  const elkGraph: ElkNode = {
    id: "mindatlas-root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.spacing.nodeNode": String(nodeSpacing),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(layerSpacing),
      "elk.spacing.componentComponent": String(nodeSpacing + 20),
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.separateConnectedComponents": "true",
      "elk.padding": "[top=24,left=24,bottom=24,right=24]",
    },
    children: elkChildren,
    edges: elkEdges,
  };

  const laidOut = await getElkInstance().layout(elkGraph);
  const elkPosById = new Map<string, { x: number; y: number }>();

  for (const child of laidOut.children ?? []) {
    elkPosById.set(child.id, {
      x: sanitizeCoord(child.x, 0),
      y: sanitizeCoord(child.y, 0),
    });
  }

  const mergedNodes: AtlasFlowNode[] = nodes.map((node, index) => {
    const isPinned = pinnedIds.has(node.id);
    if (isPinned) {
      return {
        ...node,
        position: {
          x: sanitizeCoord(node.position.x, 0),
          y: sanitizeCoord(node.position.y, 0),
        },
        data: {
          ...node.data,
          pinnedPosition: true,
        },
      };
    }

    const elkPos = elkPosById.get(node.id);
    const fallbackX = node.data.depth * (320 + layerSpacing);
    const fallbackY = index * 200;

    return {
      ...node,
      position: {
        x: sanitizeCoord(elkPos?.x, fallbackX),
        y: sanitizeCoord(elkPos?.y, fallbackY),
      },
      data: resetPinned
        ? {
            ...node.data,
            pinnedPosition: false,
          }
        : node.data,
    };
  });

  // Always enforce zero overlap on unpinned nodes (handles pinned collisions + ELK edge cases)
  const clearance = Math.max(16, Math.round(nodeSpacing * 0.55));
  const resolvedNodes = resolveUnpinnedOverlaps({
    nodes: mergedNodes,
    dimensions,
    pinnedIds,
    direction,
    clearance,
  });

  const bounds = computeBoundingBox(resolvedNodes, dimensions);
  return {
    nodes: resolvedNodes,
    width: bounds.width,
    height: bounds.height,
    elapsedMs: Math.max(0, Math.round(performance.now() - start)),
  };
}

/**
 * Pure debounced scheduler used when streaming AI partials arrive over NDJSON,
 * coalescing rapid updates while allowing immediate flush on stream completion.
 */
export function createDebouncedLayoutScheduler(
  delayMs: number = LAYOUT_STREAM_DEBOUNCE_MS,
): DebouncedLayoutScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const safeDelay = Math.max(0, Math.round(delayMs));

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    schedule(task) {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        void task();
      }, safeDelay);
    },
    flush(task) {
      cancel();
      void task();
    },
    cancel,
  };
}
