import {
  normalizeVietnameseText,
  searchAtlasNodes,
} from "@/lib/search/node-search";
import type {
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  NodeReviewStatus,
} from "@/types/atlas";

export type MobileTab = "explore" | "reader" | "review" | "more";
export type MobileExploreMode = "cards" | "graph";
export type MobileSheetDetent = "peek" | "expanded";
export type MobileReviewFilter = "all" | "unreviewed" | "attention" | "verified";

export interface MobileReturnContext {
  fromTab: "explore" | "review";
  nodeId: string;
  nodeTitle: string;
}

export type MobileGraphInput =
  | Pick<AtlasGraphRecord, "nodes" | "edges" | "documentId">
  | null
  | undefined;

export interface MobileDrilldownView {
  focusNode: AtlasFlowNode | null;
  breadcrumbs: AtlasFlowNode[];
  children: AtlasFlowNode[];
  orphanNodes: AtlasFlowNode[];
  descendantCountById: Record<string, number>;
}

export interface MobileNodeFilterOptions {
  query?: string;
  reviewFilter?: MobileReviewFilter;
  duplicateWarningsByNodeId?: Readonly<Record<string, unknown>>;
}

export interface MobileLateralLink {
  edge: AtlasFlowEdge;
  relation: Exclude<AtlasEdgeRelation, "hierarchy">;
  direction: "outgoing" | "incoming";
  otherNode: AtlasFlowNode;
  isCrossSource: boolean;
}

export interface MobileNodeNeighborSummary {
  parents: AtlasFlowNode[];
  children: AtlasFlowNode[];
  lateralLinks: MobileLateralLink[];
}

function getEdgeRelation(edge: AtlasFlowEdge): AtlasEdgeRelation {
  return edge.data?.relation ?? "hierarchy";
}

function resolveRootNode(nodes: readonly AtlasFlowNode[]): AtlasFlowNode | null {
  if (nodes.length === 0) return null;
  const explicitRoot = nodes.find((n) => n.data.kind === "root");
  if (explicitRoot) return explicitRoot;

  let shallowest = nodes[0];
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i].data.depth < shallowest.data.depth) {
      shallowest = nodes[i];
    }
  }
  return shallowest;
}

function resolveNodeSourceDocumentId(node: AtlasFlowNode): string | null {
  for (const anchor of node.data.anchors) {
    const docId = anchor.documentId?.trim();
    if (docId) return docId;
  }
  const nodeDocId = node.data.documentId?.trim();
  return nodeDocId || null;
}

function matchesReviewFilter(
  node: AtlasFlowNode,
  reviewFilter: MobileReviewFilter,
  duplicateWarningsByNodeId?: Readonly<Record<string, unknown>>,
): boolean {
  const status: NodeReviewStatus = node.data.reviewStatus ?? "unreviewed";
  if (reviewFilter === "all") return true;
  if (reviewFilter === "unreviewed") return status === "unreviewed";
  if (reviewFilter === "verified") return status === "verified";

  const hasPotentialDuplicate =
    Boolean(duplicateWarningsByNodeId?.[node.id]) && status !== "verified";
  return (
    status === "needs_edit" ||
    status === "unsupported" ||
    status === "duplicate" ||
    hasPotentialDuplicate
  );
}

function getReviewPriority(
  node: AtlasFlowNode,
  duplicateWarningsByNodeId?: Readonly<Record<string, unknown>>,
): number {
  const status: NodeReviewStatus = node.data.reviewStatus ?? "unreviewed";
  if (status === "unreviewed") {
    return 0;
  }
  if (
    status === "needs_edit" ||
    status === "unsupported" ||
    status === "duplicate" ||
    Boolean(duplicateWarningsByNodeId?.[node.id])
  ) {
    return status === "verified" ? 2 : 1;
  }
  return 2;
}

/**
 * Builds the cycle-safe hierarchical drill-down view for Mobile Cards mode.
 *
 * - Walks `hierarchy` edges from the root node with a `visited` guard so malformed
 *   cycles can never trigger infinite loops.
 * - Falls back safely to the root node when `focusNodeId` is missing or invalid.
 * - At root level, exposes `orphanNodes` (nodes unreachable from root via `hierarchy`
 *   edges) so no user or AI node is ever hidden.
 */
export function buildMobileDrilldownView(
  graph: MobileGraphInput,
  focusNodeId?: string | null,
): MobileDrilldownView {
  if (!graph || graph.nodes.length === 0) {
    return {
      focusNode: null,
      breadcrumbs: [],
      children: [],
      orphanNodes: [],
      descendantCountById: {},
    };
  }

  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }

  const rootNode = resolveRootNode(graph.nodes);
  if (!rootNode) {
    return {
      focusNode: null,
      breadcrumbs: [],
      children: [],
      orphanNodes: [],
      descendantCountById: {},
    };
  }

  const childrenIdsById = new Map<string, string[]>();
  const parentsIdsById = new Map<string, string[]>();

  for (const edge of graph.edges) {
    if (getEdgeRelation(edge) !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;

    let childList = childrenIdsById.get(edge.source);
    if (!childList) {
      childList = [];
      childrenIdsById.set(edge.source, childList);
    }
    if (!childList.includes(edge.target)) {
      childList.push(edge.target);
    }

    let parentList = parentsIdsById.get(edge.target);
    if (!parentList) {
      parentList = [];
      parentsIdsById.set(edge.target, parentList);
    }
    if (!parentList.includes(edge.source)) {
      parentList.push(edge.source);
    }
  }

  // BFS from root with visited set to build cycle-free spanning tree & reachability
  const reachableFromRoot = new Set<string>([rootNode.id]);
  const treeParentById = new Map<string, string>();
  const bfsQueue: string[] = [rootNode.id];
  let head = 0;

  while (head < bfsQueue.length) {
    const currentId = bfsQueue[head++];
    const childIds = childrenIdsById.get(currentId);
    if (!childIds) continue;
    for (const childId of childIds) {
      if (reachableFromRoot.has(childId)) continue;
      reachableFromRoot.add(childId);
      treeParentById.set(childId, currentId);
      bfsQueue.push(childId);
    }
  }

  const buildPathIds = (targetId: string): string[] => {
    if (targetId === rootNode.id) return [rootNode.id];

    if (reachableFromRoot.has(targetId)) {
      const reversed: string[] = [];
      const visited = new Set<string>();
      let cursor: string | undefined = targetId;
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor);
        reversed.push(cursor);
        if (cursor === rootNode.id) break;
        cursor = treeParentById.get(cursor);
      }
      reversed.reverse();
      if (reversed[0] !== rootNode.id) {
        reversed.unshift(rootNode.id);
      }
      return reversed;
    }

    // Orphan branch: walk upward through first available hierarchy parent safely
    const reversed: string[] = [];
    const visited = new Set<string>();
    let cursor: string | undefined = targetId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      reversed.push(cursor);
      const parents = parentsIdsById.get(cursor);
      cursor = parents?.find((pid) => !visited.has(pid));
    }
    reversed.reverse();
    if (reversed[0] !== rootNode.id) {
      reversed.unshift(rootNode.id);
    }
    return reversed;
  };

  // Compute cycle-safe unique descendant counts for every node
  const descendantCountById: Record<string, number> = {};
  for (const node of graph.nodes) {
    const pathIds = buildPathIds(node.id);
    const visited = new Set<string>(pathIds);
    visited.add(node.id);
    const queue: string[] = [node.id];
    let qHead = 0;
    let count = 0;

    while (qHead < queue.length) {
      const curr = queue[qHead++];
      const nextIds = childrenIdsById.get(curr);
      if (!nextIds) continue;
      for (const nextId of nextIds) {
        if (visited.has(nextId)) continue;
        visited.add(nextId);
        count++;
        queue.push(nextId);
      }
    }
    descendantCountById[node.id] = count;
  }

  const focusNode =
    focusNodeId && nodeById.has(focusNodeId)
      ? (nodeById.get(focusNodeId) as AtlasFlowNode)
      : rootNode;

  const breadcrumbIds = buildPathIds(focusNode.id);
  const breadcrumbs: AtlasFlowNode[] = [];
  for (const id of breadcrumbIds) {
    const found = nodeById.get(id);
    if (found) breadcrumbs.push(found);
  }

  const ancestorSet = new Set<string>(breadcrumbIds);
  const rawChildrenIds = childrenIdsById.get(focusNode.id) ?? [];
  const children: AtlasFlowNode[] = [];
  for (const childId of rawChildrenIds) {
    if (ancestorSet.has(childId)) continue;
    const childNode = nodeById.get(childId);
    if (childNode) children.push(childNode);
  }

  const orphanNodes: AtlasFlowNode[] =
    focusNode.id === rootNode.id
      ? graph.nodes.filter((n) => !reachableFromRoot.has(n.id))
      : [];

  return {
    focusNode,
    breadcrumbs,
    children,
    orphanNodes,
    descendantCountById,
  };
}

/**
 * Flat filter across all graph nodes using Vietnamese NFD diacritic-insensitive
 * search (`normalizeVietnameseText`) and review status filters.
 */
export function filterMobileNodes(
  graph: MobileGraphInput,
  options: MobileNodeFilterOptions = {},
): AtlasFlowNode[] {
  if (!graph || graph.nodes.length === 0) return [];

  const reviewFilter = options.reviewFilter ?? "all";
  const statusFiltered = graph.nodes.filter((node) =>
    matchesReviewFilter(node, reviewFilter, options.duplicateWarningsByNodeId),
  );

  const normalizedQuery = normalizeVietnameseText(options.query ?? "");
  if (!normalizedQuery) {
    return statusFiltered;
  }

  return searchAtlasNodes(statusFiltered, normalizedQuery).map(
    (result) => result.node,
  );
}

/**
 * Returns direct hierarchy `parents`, `children`, and lateral semantic links
 * (`supports`, `contrasts`, `references`) with cross-source detection.
 */
export function getNodeNeighborSummary(
  graph: MobileGraphInput,
  nodeId: string,
): MobileNodeNeighborSummary {
  if (!graph || graph.nodes.length === 0) {
    return { parents: [], children: [], lateralLinks: [] };
  }

  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }

  const selfNode = nodeById.get(nodeId);
  if (!selfNode) {
    return { parents: [], children: [], lateralLinks: [] };
  }

  const selfDocId = resolveNodeSourceDocumentId(selfNode);
  const parentIds = new Set<string>();
  const childIds = new Set<string>();
  const parents: AtlasFlowNode[] = [];
  const children: AtlasFlowNode[] = [];
  const lateralLinks: MobileLateralLink[] = [];

  for (const edge of graph.edges) {
    if (edge.source === edge.target) continue;
    const relation = getEdgeRelation(edge);

    if (relation === "hierarchy") {
      if (edge.target === nodeId && !parentIds.has(edge.source)) {
        const parent = nodeById.get(edge.source);
        if (parent) {
          parentIds.add(edge.source);
          parents.push(parent);
        }
      } else if (edge.source === nodeId && !childIds.has(edge.target)) {
        const child = nodeById.get(edge.target);
        if (child) {
          childIds.add(edge.target);
          children.push(child);
        }
      }
      continue;
    }

    if (edge.source === nodeId || edge.target === nodeId) {
      const direction = edge.source === nodeId ? "outgoing" : "incoming";
      const otherId = direction === "outgoing" ? edge.target : edge.source;
      const otherNode = nodeById.get(otherId);
      if (!otherNode) continue;

      const otherDocId = resolveNodeSourceDocumentId(otherNode);
      const isCrossSource = Boolean(
        selfDocId && otherDocId && selfDocId !== otherDocId,
      );

      lateralLinks.push({
        edge,
        relation,
        direction,
        otherNode,
        isCrossSource,
      });
    }
  }

  return { parents, children, lateralLinks };
}

/**
 * Builds the prioritized mobile review queue:
 * `unreviewed` -> `needs_edit` / `unsupported` / `duplicate` -> `verified`.
 */
export function buildMobileReviewQueue(
  graph: MobileGraphInput,
  filter: MobileReviewFilter = "all",
  duplicateWarningsByNodeId?: Readonly<Record<string, unknown>>,
): AtlasFlowNode[] {
  if (!graph || graph.nodes.length === 0) return [];

  const filtered = graph.nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) =>
      matchesReviewFilter(node, filter, duplicateWarningsByNodeId),
    );

  filtered.sort((a, b) => {
    const prioDiff =
      getReviewPriority(a.node, duplicateWarningsByNodeId) -
      getReviewPriority(b.node, duplicateWarningsByNodeId);
    if (prioDiff !== 0) return prioDiff;
    return a.index - b.index;
  });

  return filtered.map((entry) => entry.node);
}

/**
 * Returns sorted, deduplicated 0-based unit indices that have at least one
 * knowledge anchor pointing into `activeDocId` (used for Page Scrubber dots).
 */
export function getAnchoredUnitIndices(
  graph: MobileGraphInput,
  activeDocId?: string | null,
): number[] {
  if (!graph || graph.nodes.length === 0) return [];

  const targetDocId = activeDocId?.trim() || null;
  const zeroBasedIndices = new Set<number>();

  for (const node of graph.nodes) {
    for (const anchor of node.data.anchors) {
      if (!Number.isInteger(anchor.unitIndex) || anchor.unitIndex < 1) continue;

      if (targetDocId) {
        const anchorDocId = anchor.documentId?.trim() || null;
        if (anchorDocId) {
          if (anchorDocId !== targetDocId) continue;
        } else {
          const fallbackDocId =
            node.data.documentId?.trim() || graph.documentId?.trim() || null;
          if (fallbackDocId && fallbackDocId !== targetDocId) continue;
        }
      }

      zeroBasedIndices.add(anchor.unitIndex - 1);
    }
  }

  return Array.from(zeroBasedIndices).sort((a, b) => a - b);
}
