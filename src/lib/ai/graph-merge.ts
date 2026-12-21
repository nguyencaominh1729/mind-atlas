import { cleanExcerptBoundary } from "@/lib/ai/excerpt-quality";
import type {
  AtlasSynthesisBatch,
  PartialAiSynthesisEdge,
  PartialAiSynthesisNode,
  PartialAtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import { buildSourceAnchorFromQuote } from "@/lib/parsers/anchor-aligner";
import type {
  AtlasDocument,
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  DocumentUnit,
  SourceAnchor,
  SourceUnitKind,
} from "@/types/atlas";

export interface MergeExpandedSubgraphContext {
  document?: AtlasDocument;
  units?: readonly DocumentUnit[];
  isComplete?: boolean;
  now?: number;
}

export interface MergeExpandedSubgraphResult {
  graph: AtlasGraphRecord;
  addedNodeIds: string[];
  addedEdgeIds: string[];
  idRemap: Record<string, string>;
}

const VALID_KINDS = new Set<AtlasNodeKind>([
  "root",
  "section",
  "concept",
  "evidence",
  "question",
]);

const VALID_RELATIONS = new Set<AtlasEdgeRelation>([
  "hierarchy",
  "supports",
  "contrasts",
  "references",
]);

function normalizeExpandedNodeKind(raw: unknown): AtlasNodeKind {
  if (typeof raw === "string" && VALID_KINDS.has(raw as AtlasNodeKind)) {
    // Never introduce a second root during deep drilldown expansion
    return raw === "root" ? "concept" : (raw as AtlasNodeKind);
  }
  return "concept";
}

function normalizeEdgeRelation(raw: unknown): AtlasEdgeRelation {
  if (typeof raw === "string" && VALID_RELATIONS.has(raw as AtlasEdgeRelation)) {
    return raw as AtlasEdgeRelation;
  }
  return "hierarchy";
}

function inferUnitKind(
  baseGraph: AtlasGraphRecord,
  context?: MergeExpandedSubgraphContext,
): SourceUnitKind {
  if (context?.document) {
    return context.document.format === "pdf" ? "pdf-page" : "pptx-slide";
  }
  for (const node of baseGraph.nodes) {
    const first = node.data.anchors[0];
    if (first) return first.unitKind;
  }
  return "pptx-slide";
}

function groundQuoteAgainstUnits(params: {
  nodeId: string;
  documentId: string;
  unitKind: SourceUnitKind;
  units: readonly DocumentUnit[];
  unitsByIndex: ReadonlyMap<number, DocumentUnit>;
  unitIndex: number;
  unitEndIndex: number;
  quote: string;
}): SourceAnchor[] {
  const trimmed = params.quote.trim();
  if (trimmed.length < 4 || params.units.length === 0) return [];

  const candidates: DocumentUnit[] = [];
  const seen = new Set<number>();
  const pushIfFound = (idx: number) => {
    if (seen.has(idx)) return;
    const found = params.unitsByIndex.get(idx);
    if (found) {
      seen.add(idx);
      candidates.push(found);
    }
  };

  pushIfFound(params.unitIndex);
  for (
    let i = Math.max(1, params.unitIndex - 1);
    i <= Math.min(params.unitEndIndex + 1, params.unitIndex + 3);
    i++
  ) {
    pushIfFound(i);
  }
  if (candidates.length === 0) {
    candidates.push(params.units[0]);
  }

  let bestAnchor: SourceAnchor | null = null;
  for (const unit of candidates) {
    const anchor = buildSourceAnchorFromQuote({
      id: `anc_${params.nodeId}_u${unit.unitIndex}`,
      documentId: params.documentId,
      unitKind: params.unitKind,
      unit,
      quote: trimmed,
    });
    if (!anchor) continue;
    if (!bestAnchor || anchor.confidence > bestAnchor.confidence) {
      bestAnchor = anchor;
      if (unit.unitIndex === params.unitIndex && anchor.confidence >= 0.95) {
        break;
      }
    }
  }

  return bestAnchor ? [bestAnchor] : [];
}

function allocateUniqueId(baseId: string, usedIds: Set<string>): string {
  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }
  let suffix = 1;
  let candidate = `${baseId}_exp_${suffix}`;
  while (usedIds.has(candidate)) {
    suffix += 1;
    candidate = `${baseId}_exp_${suffix}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function recomputeHierarchyMetrics(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): { depthById: Map<string, number>; descendantCountById: Map<string, number> } {
  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, string[]>();
  const parentByChild = new Map<string, string>();

  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;

    const list = childrenByParent.get(edge.source) ?? [];
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      childrenByParent.set(edge.source, list);
    }
    if (!parentByChild.has(edge.target)) {
      parentByChild.set(edge.target, edge.source);
    }
  }

  const depthById = new Map<string, number>();
  const resolveDepth = (id: string, visiting: Set<string>): number => {
    const cached = depthById.get(id);
    if (cached !== undefined) return cached;

    const node = nodeById.get(id);
    if (!node) return 0;
    if (node.data.kind === "root") {
      depthById.set(id, 0);
      return 0;
    }

    const parentId = parentByChild.get(id);
    if (!parentId || visiting.has(parentId)) {
      const fallback = Number.isFinite(node.data.depth) ? node.data.depth : 1;
      depthById.set(id, fallback);
      return fallback;
    }

    visiting.add(id);
    const parentDepth = resolveDepth(parentId, visiting);
    visiting.delete(id);
    const computed = Math.min(10, parentDepth + 1);
    depthById.set(id, computed);
    return computed;
  };

  for (const node of nodes) {
    resolveDepth(node.id, new Set<string>());
  }

  const descendantCountById = new Map<string, number>();
  for (const node of nodes) {
    const descendants = new Set<string>();
    const stack = [...(childrenByParent.get(node.id) ?? [])];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === node.id || descendants.has(curr)) continue;
      descendants.add(curr);
      const children = childrenByParent.get(curr);
      if (children) {
        for (const childId of children) {
          if (childId !== node.id && !descendants.has(childId)) {
            stack.push(childId);
          }
        }
      }
    }
    descendantCountById.set(node.id, descendants.size);
  }

  return { depthById, descendantCountById };
}

/**
 * Pure non-destructive merger for Deep Drilldown (`mode: "expand"`).
 *
 * Guarantees:
 * - Never mutates or drops existing nodes/edges from `baseGraph`.
 * - Preserves exact `position` and `pinnedPosition` on every existing node.
 * - Remaps any colliding incoming node/edge IDs and updates references cleanly.
 * - Wires missing `hierarchy` edges from `focusNodeId` to orphan expanded nodes.
 * - Automatically uncollapses `focusNodeId` and recomputes `depth` & `descendantCount`.
 */
export function mergeExpandedSubgraph(
  baseGraph: AtlasGraphRecord,
  expandedBatch: AtlasSynthesisBatch | PartialAtlasSynthesisBatch,
  focusNodeId: string,
  context?: MergeExpandedSubgraphContext,
): MergeExpandedSubgraphResult {
  const now = context?.now ?? Date.now();
  const isComplete = context?.isComplete ?? true;
  const units = context?.units ?? [];
  const documentId = context?.document?.id ?? baseGraph.documentId;
  const unitKind = inferUnitKind(baseGraph, context);

  const unitsByIndex = new Map<number, DocumentUnit>();
  for (const unit of units) {
    unitsByIndex.set(unit.unitIndex, unit);
  }

  const clonedBaseNodes: AtlasFlowNode[] = baseGraph.nodes.map((node) => ({
    ...node,
    position: { ...node.position },
    data: {
      ...node.data,
      keyPoints: [...node.data.keyPoints],
      anchors: node.data.anchors.map((a) => ({
        ...a,
        rects: a.rects.map((r) => ({ ...r })),
      })),
      tags: [...node.data.tags],
      unitRange: [node.data.unitRange[0], node.data.unitRange[1]] as [number, number],
    },
  }));

  const clonedBaseEdges: AtlasFlowEdge[] = baseGraph.edges.map((edge) => ({
    ...edge,
    data: edge.data ? { ...edge.data } : undefined,
  }));

  const focusNode =
    clonedBaseNodes.find((n) => n.id === focusNodeId) ??
    clonedBaseNodes.find((n) => n.data.kind === "root") ??
    clonedBaseNodes[0];

  if (!focusNode) {
    return {
      graph: {
        ...baseGraph,
        nodes: clonedBaseNodes,
        edges: clonedBaseEdges,
        viewport: { ...baseGraph.viewport },
        collapsedNodeIds: baseGraph.collapsedNodeIds
          ? [...baseGraph.collapsedNodeIds]
          : undefined,
      },
      addedNodeIds: [],
      addedEdgeIds: [],
      idRemap: {},
    };
  }

  const resolvedFocusId = focusNode.id;
  const existingNodeIds = new Set(clonedBaseNodes.map((n) => n.id));
  const usedNodeIds = new Set(existingNodeIds);
  const idRemap: Record<string, string> = {};

  const minUnitIndex = units[0]?.unitIndex ?? focusNode.data.unitRange[0] ?? 1;
  const maxUnitIndex =
    units[units.length - 1]?.unitIndex ??
    Math.max(minUnitIndex, focusNode.data.unitRange[1] ?? minUnitIndex);

  const rawNodes = (expandedBatch.nodes ?? []).filter(
    (n): n is PartialAiSynthesisNode => Boolean(n && typeof n === "object"),
  );
  const rawEdges = (expandedBatch.edges ?? []).filter(
    (e): e is PartialAiSynthesisEdge => Boolean(e && typeof e === "object"),
  );

  interface DraftExpandedNode {
    finalId: string;
    rawParentId: string | null;
    kind: AtlasNodeKind;
    title: string;
    summary: string;
    keyPoints: string[];
    verbatimQuote: string;
    unitRange: [number, number];
    primaryUnitIndex: number;
    tags: string[];
  }

  const seenBatchRawIds = new Set<string>();
  const draftNodes: DraftExpandedNode[] = [];

  for (let i = 0; i < rawNodes.length; i++) {
    const raw = rawNodes[i];
    const title = raw.title?.trim() ?? "";
    const summary = raw.summary?.trim() ?? "";
    if (!title && !summary && !isComplete) continue;

    const rawId = raw.id?.trim() || `exp_node_${i + 1}`;
    if (seenBatchRawIds.has(rawId)) continue;
    seenBatchRawIds.add(rawId);

    const finalId = allocateUniqueId(rawId, usedNodeIds);
    if (finalId !== rawId) {
      idRemap[rawId] = finalId;
    }

    const rawStart =
      typeof raw.unitIndex === "number" && Number.isFinite(raw.unitIndex)
        ? Math.round(raw.unitIndex)
        : focusNode.data.unitRange[0];
    const clampedStart =
      units.length > 0
        ? Math.max(minUnitIndex, Math.min(maxUnitIndex, rawStart))
        : Math.max(1, rawStart);

    const rawEnd =
      typeof raw.unitEndIndex === "number" && Number.isFinite(raw.unitEndIndex)
        ? Math.round(raw.unitEndIndex)
        : clampedStart;
    const clampedEnd =
      units.length > 0
        ? Math.max(clampedStart, Math.min(maxUnitIndex, rawEnd))
        : Math.max(clampedStart, rawEnd);

    const keyPoints = (raw.keyPoints ?? [])
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());

    const tags = (raw.tags ?? [])
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim().toLowerCase())
      .slice(0, 5);

    const verbatimQuote = (raw.verbatimQuote ?? raw.verbatimExcerpt ?? "").trim();

    draftNodes.push({
      finalId,
      rawParentId: raw.parentId?.trim() || null,
      kind: normalizeExpandedNodeKind(raw.kind),
      title: title || "Đang đào sâu…",
      summary,
      keyPoints,
      verbatimQuote,
      unitRange: [clampedStart, clampedEnd],
      primaryUnitIndex: clampedStart,
      tags,
    });
  }

  const resolveRef = (rawRef: string | null | undefined): string | null => {
    const trimmed = rawRef?.trim();
    if (!trimmed) return null;
    if (trimmed === resolvedFocusId) return resolvedFocusId;
    if (idRemap[trimmed]) return idRemap[trimmed];
    if (usedNodeIds.has(trimmed)) return trimmed;
    return null;
  };

  const addedNodeIds: string[] = [];
  const addedNodes: AtlasFlowNode[] = draftNodes.map((draft, index) => {
    addedNodeIds.push(draft.finalId);
    const anchors = groundQuoteAgainstUnits({
      nodeId: draft.finalId,
      documentId,
      unitKind,
      units,
      unitsByIndex,
      unitIndex: draft.primaryUnitIndex,
      unitEndIndex: draft.unitRange[1],
      quote: draft.verbatimQuote,
    });

    return {
      id: draft.finalId,
      type: "atlas" as const,
      position: {
        x: Math.round(focusNode.position.x + 380),
        y: Math.round(focusNode.position.y + index * 230),
      },
      data: {
        nodeId: draft.finalId,
        documentId,
        kind: draft.kind,
        title: draft.title,
        summary: draft.summary,
        keyPoints: draft.keyPoints,
        verbatimExcerpt: draft.verbatimQuote
          ? cleanExcerptBoundary(draft.verbatimQuote) || undefined
          : undefined,
        depth: focusNode.data.depth + 1,
        unitRange: draft.unitRange,
        anchors,
        tags: draft.tags,
        collapsed: false,
        descendantCount: 0,
        status: isComplete ? "ready" : "streaming",
        pinnedPosition: false,
      },
    };
  });

  const mergedEdges: AtlasFlowEdge[] = [...clonedBaseEdges];
  const usedEdgeIds = new Set(mergedEdges.map((e) => e.id));
  const seenEdgeKeys = new Set(
    mergedEdges.map(
      (e) => `${e.source}->${e.target}:${e.data?.relation ?? "hierarchy"}`,
    ),
  );
  const incomingHierarchySet = new Set<string>();
  for (const edge of mergedEdges) {
    if (edge.data?.relation === "hierarchy") {
      incomingHierarchySet.add(edge.target);
    }
  }

  const addedEdgeIds: string[] = [];

  for (let i = 0; i < rawEdges.length; i++) {
    const raw = rawEdges[i];
    const source = resolveRef(raw.source);
    const target = resolveRef(raw.target);
    if (!source || !target || source === target) continue;

    const relation = normalizeEdgeRelation(raw.relation);
    const dedupKey = `${source}->${target}:${relation}`;
    if (seenEdgeKeys.has(dedupKey)) continue;
    seenEdgeKeys.add(dedupKey);

    const rawEdgeId = raw.id?.trim() || `edge_exp_${source}_${target}_${i}`;
    const edgeId = allocateUniqueId(rawEdgeId, usedEdgeIds);

    mergedEdges.push({
      id: edgeId,
      type: "semantic",
      source,
      target,
      data: {
        relation,
        label: raw.label?.trim() || undefined,
        confidence:
          typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
            ? Math.max(0, Math.min(1, raw.confidence))
            : undefined,
      },
    });
    addedEdgeIds.push(edgeId);
    if (relation === "hierarchy") {
      incomingHierarchySet.add(target);
    }
  }

  // Ensure every newly added node has a hierarchy parent edge (via parentId or focusNodeId)
  for (const draft of draftNodes) {
    const resolvedParent = resolveRef(draft.rawParentId);
    const targetParent =
      resolvedParent && resolvedParent !== draft.finalId
        ? resolvedParent
        : resolvedFocusId;

    if (!incomingHierarchySet.has(draft.finalId) && targetParent !== draft.finalId) {
      const dedupKey = `${targetParent}->${draft.finalId}:hierarchy`;
      if (!seenEdgeKeys.has(dedupKey)) {
        seenEdgeKeys.add(dedupKey);
        const edgeId = allocateUniqueId(
          `edge_hier_${targetParent}_${draft.finalId}`,
          usedEdgeIds,
        );
        mergedEdges.push({
          id: edgeId,
          type: "semantic",
          source: targetParent,
          target: draft.finalId,
          data: {
            relation: "hierarchy",
            confidence: 1,
          },
        });
        addedEdgeIds.push(edgeId);
        incomingHierarchySet.add(draft.finalId);
      }
    }
  }

  const nextCollapsedNodeIds = (baseGraph.collapsedNodeIds ?? []).filter(
    (id) => id !== resolvedFocusId,
  );
  const collapsedSet = new Set(nextCollapsedNodeIds);

  const combinedNodes: AtlasFlowNode[] = [...clonedBaseNodes, ...addedNodes];
  const { depthById, descendantCountById } = recomputeHierarchyMetrics(
    combinedNodes,
    mergedEdges,
  );

  const finalizedNodes: AtlasFlowNode[] = combinedNodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      collapsed:
        node.id === resolvedFocusId
          ? false
          : collapsedSet.has(node.id) || (node.data.collapsed && existingNodeIds.has(node.id) && (baseGraph.collapsedNodeIds === undefined)),
      depth: depthById.get(node.id) ?? node.data.depth,
      descendantCount: descendantCountById.get(node.id) ?? 0,
    },
  }));

  const mergedGraph: AtlasGraphRecord = {
    documentId: baseGraph.documentId,
    version: baseGraph.version + (isComplete ? 1 : 0),
    nodes: finalizedNodes,
    edges: mergedEdges,
    viewport: { ...baseGraph.viewport },
    collapsedNodeIds: nextCollapsedNodeIds,
    updatedAt: now,
  };

  return {
    graph: mergedGraph,
    addedNodeIds,
    addedEdgeIds,
    idRemap,
  };
}
