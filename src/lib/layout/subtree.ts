import type { AtlasFlowEdge, AtlasFlowNode } from "@/types/atlas";

export interface VisibleGraphResult {
  nodes: AtlasFlowNode[];
  edges: AtlasFlowEdge[];
  hiddenNodeIds: Set<string>;
  hiddenCountByParent: Map<string, number>;
  directChildrenCountByNode: Map<string, number>;
  collapsibleNodeIds: Set<string>;
}

export type CanvasNavDirection = "up" | "down" | "left" | "right";

function buildHierarchyMaps(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): {
  nodeIds: Set<string>;
  childrenByParent: Map<string, string[]>;
  parentByChild: Map<string, string>;
} {
  const nodeIds = new Set<string>();
  for (const node of nodes) {
    nodeIds.add(node.id);
  }

  const childrenByParent = new Map<string, string[]>();
  const parentByChild = new Map<string, string>();

  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;

    const list = childrenByParent.get(edge.source) ?? [];
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      childrenByParent.set(edge.source, list);
    }
    if (!parentByChild.has(edge.target)) {
      parentByChild.set(edge.target, edge.source);
    }
  }

  return { nodeIds, childrenByParent, parentByChild };
}

/**
 * Computes the visible subgraph after applying `collapsedNodeIds`.
 *
 * - Hides all descendants reachable via `hierarchy` edges from any collapsed node.
 * - Guards safely against cyclic hierarchy edges (a collapsed parent never hides itself).
 * - Preserves exact coordinates and `pinnedPosition` on every node without mutating inputs.
 * - Reports hidden descendant count per collapsed parent for UI badges.
 */
export function computeVisibleGraph(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
  collapsedNodeIds: readonly string[] | ReadonlySet<string>,
): VisibleGraphResult {
  const { nodeIds, childrenByParent } = buildHierarchyMaps(nodes, edges);

  const directChildrenCountByNode = new Map<string, number>();
  const collapsibleNodeIds = new Set<string>();
  for (const [parentId, children] of childrenByParent.entries()) {
    if (children.length > 0) {
      directChildrenCountByNode.set(parentId, children.length);
      collapsibleNodeIds.add(parentId);
    }
  }

  const collapsedSet = new Set<string>();
  for (const id of collapsedNodeIds) {
    if (nodeIds.has(id) && collapsibleNodeIds.has(id)) {
      collapsedSet.add(id);
    }
  }

  const hiddenNodeIds = new Set<string>();
  const hiddenCountByParent = new Map<string, number>();

  for (const parentId of collapsedSet) {
    const subtreeVisited = new Set<string>([parentId]);
    const descendants = new Set<string>();
    const stack = [...(childrenByParent.get(parentId) ?? [])];

    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (subtreeVisited.has(curr)) continue;
      subtreeVisited.add(curr);
      descendants.add(curr);
      hiddenNodeIds.add(curr);

      const children = childrenByParent.get(curr);
      if (children) {
        for (const childId of children) {
          if (!subtreeVisited.has(childId)) {
            stack.push(childId);
          }
        }
      }
    }

    if (descendants.size > 0) {
      hiddenCountByParent.set(parentId, descendants.size);
    }
  }

  const visibleNodes: AtlasFlowNode[] = [];
  const visibleNodeIds = new Set<string>();

  for (const node of nodes) {
    if (hiddenNodeIds.has(node.id)) continue;
    visibleNodeIds.add(node.id);
    const isCollapsed = collapsedSet.has(node.id);
    if (node.data.collapsed === isCollapsed) {
      visibleNodes.push(node);
    } else {
      visibleNodes.push({
        ...node,
        data: {
          ...node.data,
          collapsed: isCollapsed,
        },
      });
    }
  }

  const visibleEdges = edges.filter(
    (edge) =>
      visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target),
  );

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    hiddenNodeIds,
    hiddenCountByParent,
    directChildrenCountByNode,
    collapsibleNodeIds,
  };
}

/**
 * Pure immutable toggle helper for persisted `collapsedNodeIds`.
 */
export function toggleCollapsedNodeId(
  currentCollapsedIds: readonly string[],
  nodeId: string,
): string[] {
  const unique = Array.from(new Set(currentCollapsedIds));
  if (unique.includes(nodeId)) {
    return unique.filter((id) => id !== nodeId);
  }
  return [...unique, nodeId];
}

/**
 * Collects all `hierarchy` ancestors of `nodeId` (cycle-safe) so jumping to a
 * hidden node via Command Palette or Source Reader can reveal it automatically.
 */
export function collectHierarchyAncestors(
  edges: readonly AtlasFlowEdge[],
  nodeId: string,
): string[] {
  const parentsByChild = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    const list = parentsByChild.get(edge.target) ?? [];
    if (!list.includes(edge.source)) {
      list.push(edge.source);
      parentsByChild.set(edge.target, list);
    }
  }

  const ancestors: string[] = [];
  const visited = new Set<string>([nodeId]);
  const stack = [...(parentsByChild.get(nodeId) ?? [])];

  while (stack.length > 0) {
    const parentId = stack.pop()!;
    if (visited.has(parentId)) continue;
    visited.add(parentId);
    ancestors.push(parentId);
    const grandParents = parentsByChild.get(parentId);
    if (grandParents) {
      for (const gp of grandParents) {
        if (!visited.has(gp)) stack.push(gp);
      }
    }
  }

  return ancestors;
}

/**
 * Deterministic keyboard arrow-key navigation across visible canvas nodes:
 * prefers semantic hierarchy relations (parent/child/sibling) and falls back
 * to directional spatial nearest-neighbor coordinates.
 */
export function findNextCanvasNode(
  visibleNodes: readonly AtlasFlowNode[],
  visibleEdges: readonly AtlasFlowEdge[],
  currentNodeId: string | null,
  direction: CanvasNavDirection,
): string | null {
  if (visibleNodes.length === 0) return null;
  if (!currentNodeId) {
    return (
      visibleNodes.find((n) => n.data.kind === "root")?.id ?? visibleNodes[0].id
    );
  }

  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of visibleNodes) {
    nodeById.set(node.id, node);
  }

  const current = nodeById.get(currentNodeId);
  if (!current) {
    return visibleNodes[0].id;
  }

  const { childrenByParent, parentByChild } = buildHierarchyMaps(
    visibleNodes,
    visibleEdges,
  );

  const sortByVertical = (ids: readonly string[]) =>
    [...ids].sort((a, b) => {
      const na = nodeById.get(a);
      const nb = nodeById.get(b);
      if (!na || !nb) return 0;
      return na.position.y - nb.position.y || na.position.x - nb.position.x;
    });

  if (direction === "left") {
    const parentId = parentByChild.get(currentNodeId);
    if (parentId && nodeById.has(parentId)) return parentId;
  } else if (direction === "right") {
    const children = childrenByParent.get(currentNodeId);
    if (children && children.length > 0) {
      return sortByVertical(children)[0] ?? null;
    }
  } else if (direction === "up" || direction === "down") {
    const parentId = parentByChild.get(currentNodeId);
    if (parentId) {
      const siblings = sortByVertical(childrenByParent.get(parentId) ?? []);
      const idx = siblings.indexOf(currentNodeId);
      if (idx !== -1) {
        const nextIdx = direction === "up" ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < siblings.length) {
          return siblings[nextIdx];
        }
      }
    }
  }

  // Spatial nearest-neighbor fallback along the pressed arrow direction
  let bestId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of visibleNodes) {
    if (candidate.id === currentNodeId) continue;
    const dx = candidate.position.x - current.position.x;
    const dy = candidate.position.y - current.position.y;

    const inHalfPlane =
      (direction === "right" && dx > 12) ||
      (direction === "left" && dx < -12) ||
      (direction === "down" && dy > 12) ||
      (direction === "up" && dy < -12);

    if (!inHalfPlane) continue;

    const primaryDist =
      direction === "left" || direction === "right" ? Math.abs(dx) : Math.abs(dy);
    const crossDist =
      direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    const score = primaryDist + crossDist * 2.2;

    if (score < bestScore) {
      bestScore = score;
      bestId = candidate.id;
    }
  }

  return bestId;
}
