import type {
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  SourceAnchor,
} from "@/types/atlas";

export const MAX_GRAPH_HISTORY = 50;

export interface GraphHistorySnapshot {
  nodes: AtlasFlowNode[];
  edges: AtlasFlowEdge[];
  collapsedNodeIds: string[];
}

export interface GraphHistoryState {
  past: GraphHistorySnapshot[];
  future: GraphHistorySnapshot[];
  maxEntries: number;
}

export interface HistoryTransitionResult {
  history: GraphHistoryState;
  snapshot: GraphHistorySnapshot;
}

function cloneAnchor(anchor: SourceAnchor): SourceAnchor {
  return {
    ...anchor,
    rects: anchor.rects.map((r) => ({ ...r })),
    ...(anchor.charRange ? { charRange: { ...anchor.charRange } } : {}),
  };
}

function cloneNode(node: AtlasFlowNode): AtlasFlowNode {
  return {
    id: node.id,
    type: "atlas",
    position: {
      x: node.position.x,
      y: node.position.y,
    },
    data: {
      ...node.data,
      keyPoints: [...node.data.keyPoints],
      unitRange: [node.data.unitRange[0], node.data.unitRange[1]],
      anchors: node.data.anchors.map(cloneAnchor),
      tags: [...node.data.tags],
    },
  };
}

function cloneEdge(edge: AtlasFlowEdge): AtlasFlowEdge {
  return {
    id: edge.id,
    type: "semantic",
    source: edge.source,
    target: edge.target,
    ...(edge.data ? { data: { ...edge.data } } : {}),
  };
}

function extractSnapshotCollapsedIds(
  source: Pick<AtlasGraphRecord, "nodes" | "collapsedNodeIds">,
): string[] {
  if (Array.isArray(source.collapsedNodeIds)) {
    return Array.from(new Set(source.collapsedNodeIds));
  }
  const inferred: string[] = [];
  for (const node of source.nodes) {
    if (node.data.collapsed) inferred.push(node.id);
  }
  return inferred;
}

/**
 * Produces a deeply cloned immutable snapshot of the editable graph state
 * (nodes, edges, collapsedNodeIds) independent of viewport coordinates.
 */
export function cloneGraphSnapshot(
  source: Pick<AtlasGraphRecord, "nodes" | "edges" | "collapsedNodeIds">,
): GraphHistorySnapshot {
  return {
    nodes: source.nodes.map(cloneNode),
    edges: source.edges.map(cloneEdge),
    collapsedNodeIds: extractSnapshotCollapsedIds(source),
  };
}

export function createGraphHistory(
  maxEntries = MAX_GRAPH_HISTORY,
): GraphHistoryState {
  const safeMax = Math.max(1, Math.floor(maxEntries));
  return {
    past: [],
    future: [],
    maxEntries: safeMax,
  };
}

export function canUndoHistory(history: GraphHistoryState): boolean {
  return history.past.length > 0;
}

export function canRedoHistory(history: GraphHistoryState): boolean {
  return history.future.length > 0;
}

/**
 * Records the pre-mutation snapshot onto the `past` stack, trims oldest entries
 * beyond `maxEntries` (default 50), and clears `future` because a new edit branch starts.
 */
export function pushGraphHistory(
  history: GraphHistoryState,
  previousSnapshot: GraphHistorySnapshot,
): GraphHistoryState {
  const nextPast = [...history.past, cloneGraphSnapshot(previousSnapshot)];
  const trimmedPast =
    nextPast.length > history.maxEntries
      ? nextPast.slice(nextPast.length - history.maxEntries)
      : nextPast;

  return {
    past: trimmedPast,
    future: [],
    maxEntries: history.maxEntries,
  };
}

/**
 * Steps backward one entry in graph history, moving `currentSnapshot` onto `future`.
 */
export function undoGraphHistory(
  history: GraphHistoryState,
  currentSnapshot: GraphHistorySnapshot,
): HistoryTransitionResult | null {
  if (history.past.length === 0) return null;

  const target = history.past[history.past.length - 1];
  const nextPast = history.past.slice(0, -1);
  const nextFutureRaw = [...history.future, cloneGraphSnapshot(currentSnapshot)];
  const nextFuture =
    nextFutureRaw.length > history.maxEntries
      ? nextFutureRaw.slice(nextFutureRaw.length - history.maxEntries)
      : nextFutureRaw;

  return {
    history: {
      past: nextPast,
      future: nextFuture,
      maxEntries: history.maxEntries,
    },
    snapshot: cloneGraphSnapshot(target),
  };
}

/**
 * Steps forward one entry in graph history, moving `currentSnapshot` back onto `past`.
 */
export function redoGraphHistory(
  history: GraphHistoryState,
  currentSnapshot: GraphHistorySnapshot,
): HistoryTransitionResult | null {
  if (history.future.length === 0) return null;

  const target = history.future[history.future.length - 1];
  const nextFuture = history.future.slice(0, -1);
  const nextPastRaw = [...history.past, cloneGraphSnapshot(currentSnapshot)];
  const nextPast =
    nextPastRaw.length > history.maxEntries
      ? nextPastRaw.slice(nextPastRaw.length - history.maxEntries)
      : nextPastRaw;

  return {
    history: {
      past: nextPast,
      future: nextFuture,
      maxEntries: history.maxEntries,
    },
    snapshot: cloneGraphSnapshot(target),
  };
}

/**
 * Applies a restored history snapshot onto an AtlasGraphRecord while preserving
 * document identity, version, and current viewport pan/zoom.
 */
export function applySnapshotToGraph(
  graph: AtlasGraphRecord,
  snapshot: GraphHistorySnapshot,
  now = Date.now(),
): AtlasGraphRecord {
  const cloned = cloneGraphSnapshot(snapshot);
  const collapsedSet = new Set(cloned.collapsedNodeIds);

  return {
    ...graph,
    nodes: cloned.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        collapsed: collapsedSet.has(node.id),
      },
    })),
    edges: cloned.edges,
    collapsedNodeIds: cloned.collapsedNodeIds,
    updatedAt: now,
  };
}
