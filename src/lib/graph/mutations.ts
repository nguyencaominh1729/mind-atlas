import { classifyAnchorVerification } from "@/lib/ai/verification";
import { buildSourceAnchorFromQuote } from "@/lib/parsers/anchor-aligner";
import { mergeLineRects, normalizeRect } from "@/lib/parsers/geometry";
import type {
  AtlasDocument,
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  DocumentUnit,
  NodeReviewStatus,
  NormalizedRect,
  SourceAnchor,
  SourceUnitKind,
} from "@/types/atlas";

export const MIN_SOURCE_SELECTION_LENGTH = 8;

export const EDITABLE_NODE_KINDS = [
  "section",
  "concept",
  "evidence",
  "question",
] as const;

export type EditableAtlasNodeKind = (typeof EDITABLE_NODE_KINDS)[number];

export interface AtlasNodeEditPatch {
  title?: string;
  summary?: string;
  kind?: EditableAtlasNodeKind;
  keyPoints?: string[];
  tags?: string[];
  verbatimExcerpt?: string;
  reviewStatus?: NodeReviewStatus;
}

export interface CreateAtlasNodeInput {
  id?: string;
  edgeId?: string;
  parentId?: string | null;
  kind?: EditableAtlasNodeKind;
  title?: string;
  summary?: string;
  keyPoints?: string[];
  verbatimExcerpt?: string;
  tags?: string[];
  anchors?: SourceAnchor[];
  unitRange?: [number, number];
  position?: { x: number; y: number };
  pinnedPosition?: boolean;
  reviewStatus?: NodeReviewStatus;
}

export interface ConnectAtlasNodesInput {
  id?: string;
  source: string;
  target: string;
  relation?: AtlasEdgeRelation;
  label?: string;
}

export interface CreateNodeFromSelectionInput {
  graph: AtlasGraphRecord;
  documentId: string;
  documentTitle?: string;
  unit: DocumentUnit;
  unitKind: SourceUnitKind;
  selectedText: string;
  fallbackRects?: readonly NormalizedRect[];
  parentId?: string | null;
  position?: { x: number; y: number };
  nodeId?: string;
  anchorId?: string;
  now?: number;
}

export type NodeUpdateResult =
  | { ok: true; graph: AtlasGraphRecord; node: AtlasFlowNode }
  | { ok: false; error: string };

export type NodeCreateResult =
  | {
      ok: true;
      graph: AtlasGraphRecord;
      node: AtlasFlowNode;
      edge: AtlasFlowEdge | null;
    }
  | { ok: false; error: string };

export type NodeDeleteResult =
  | {
      ok: true;
      graph: AtlasGraphRecord;
      removedNode: AtlasFlowNode;
      removedEdgeIds: string[];
    }
  | {
      ok: false;
      reason: "ROOT_PROTECTED" | "NOT_FOUND";
      error: string;
    };

export type EdgeConnectResult =
  | { ok: true; graph: AtlasGraphRecord; edge: AtlasFlowEdge }
  | {
      ok: false;
      reason: "SELF_LOOP" | "NODE_NOT_FOUND" | "DUPLICATE_EDGE";
      error: string;
    };

export type EdgeUpdateResult =
  | { ok: true; graph: AtlasGraphRecord; edge: AtlasFlowEdge }
  | { ok: false; error: string };

export type EdgeDeleteResult =
  | { ok: true; graph: AtlasGraphRecord; removedEdge: AtlasFlowEdge }
  | { ok: false; error: string };

export type SourceSelectionNodeResult =
  | {
      ok: true;
      graph: AtlasGraphRecord;
      node: AtlasFlowNode;
      edge: AtlasFlowEdge | null;
      anchor: SourceAnchor | null;
    }
  | { ok: false; error: string };

const VALID_RELATIONS = new Set<AtlasEdgeRelation>([
  "hierarchy",
  "supports",
  "contrasts",
  "references",
]);

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeKeyPoints(points: readonly string[]): string[] {
  const cleaned: string[] = [];
  for (const item of points) {
    const trimmed = item.trim();
    if (trimmed.length > 0) cleaned.push(trimmed);
  }
  return cleaned;
}

function sanitizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of tags) {
    const stripped = raw.trim().replace(/^#+/, "").trim();
    if (!stripped) continue;
    const key = stripped.toLocaleLowerCase("vi");
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(stripped);
  }
  return cleaned;
}

function extractCollapsed(graph: AtlasGraphRecord): string[] {
  if (Array.isArray(graph.collapsedNodeIds)) {
    return Array.from(new Set(graph.collapsedNodeIds));
  }
  return graph.nodes.filter((n) => n.data.collapsed).map((n) => n.id);
}

/**
 * Recomputes cycle-safe hierarchy `descendantCount` on every node and trims
 * `collapsedNodeIds` to existing nodes that still have at least one hierarchy child.
 */
export function recomputeHierarchyMetadata(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
  collapsedNodeIds: readonly string[],
): { nodes: AtlasFlowNode[]; collapsedNodeIds: string[] } {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const childrenByParent = new Map<string, string[]>();

  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    const list = childrenByParent.get(edge.source) ?? [];
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      childrenByParent.set(edge.source, list);
    }
  }

  const countDescendants = (startId: string): number => {
    const visited = new Set<string>([startId]);
    const stack = [...(childrenByParent.get(startId) ?? [])];
    let count = 0;

    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      count++;
      const kids = childrenByParent.get(curr);
      if (kids) {
        for (const kid of kids) {
          if (!visited.has(kid)) stack.push(kid);
        }
      }
    }
    return count;
  };

  const validCollapsed = Array.from(new Set(collapsedNodeIds)).filter(
    (id) => nodeIds.has(id) && (childrenByParent.get(id)?.length ?? 0) > 0,
  );
  const collapsedSet = new Set(validCollapsed);

  const nextNodes = nodes.map((node) => {
    const nextDesc = countDescendants(node.id);
    const nextCollapsed = collapsedSet.has(node.id);
    if (
      node.data.descendantCount === nextDesc &&
      node.data.collapsed === nextCollapsed
    ) {
      return node;
    }
    return {
      ...node,
      data: {
        ...node.data,
        descendantCount: nextDesc,
        collapsed: nextCollapsed,
      },
    };
  });

  return { nodes: nextNodes, collapsedNodeIds: validCollapsed };
}

function nudgeAwayFromCollisions(
  nodes: readonly AtlasFlowNode[],
  candidate: { x: number; y: number },
): { x: number; y: number } {
  const x = Math.round(candidate.x);
  let y = Math.round(candidate.y);

  for (let attempt = 0; attempt < 24; attempt++) {
    const collides = nodes.some(
      (n) => Math.abs(n.position.x - x) < 42 && Math.abs(n.position.y - y) < 42,
    );
    if (!collides) break;
    y += 120;
  }

  return { x, y };
}

/**
 * Computes a clean, non-overlapping default position for a newly created manual node.
 */
export function computeNewNodePosition(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
  parentNode: AtlasFlowNode | null,
  preferredPosition?: { x: number; y: number },
): { x: number; y: number } {
  if (
    preferredPosition &&
    Number.isFinite(preferredPosition.x) &&
    Number.isFinite(preferredPosition.y)
  ) {
    return nudgeAwayFromCollisions(nodes, preferredPosition);
  }

  if (parentNode) {
    const existingChildIds = new Set(
      edges
        .filter(
          (e) =>
            e.data?.relation === "hierarchy" && e.source === parentNode.id,
        )
        .map((e) => e.target),
    );
    const existingChildren = nodes.filter((n) => existingChildIds.has(n.id));
    if (existingChildren.length > 0) {
      const maxChildY = Math.max(...existingChildren.map((c) => c.position.y));
      return nudgeAwayFromCollisions(nodes, {
        x: parentNode.position.x + 368,
        y: maxChildY + 172,
      });
    }
    return nudgeAwayFromCollisions(nodes, {
      x: parentNode.position.x + 368,
      y: parentNode.position.y,
    });
  }

  return nudgeAwayFromCollisions(nodes, { x: 120, y: 120 });
}

/**
 * Bootstraps a minimal valid 1-node root graph when the user starts manual
 * editing or highlight creation on a document with no existing graph yet.
 */
export function bootstrapEmptyGraph(
  doc: Pick<AtlasDocument, "id" | "title" | "unitCount">,
  now = Date.now(),
): AtlasGraphRecord {
  const maxUnit = Math.max(1, doc.unitCount || 1);
  const rootId = "node_root";
  const rootNode: AtlasFlowNode = {
    id: rootId,
    type: "atlas",
    position: { x: 40, y: 120 },
    data: {
      nodeId: rootId,
      documentId: doc.id,
      kind: "root",
      title: doc.title.trim() || "Bản đồ tri thức",
      summary: "Bản đồ tri thức tạo thủ công từ tài liệu nguồn.",
      keyPoints: [],
      depth: 0,
      unitRange: [1, maxUnit],
      anchors: [],
      tags: [],
      collapsed: false,
      descendantCount: 0,
      status: "ready",
      pinnedPosition: true,
    },
  };

  return {
    documentId: doc.id,
    version: 1,
    nodes: [rootNode],
    edges: [],
    viewport: { x: 40, y: 40, zoom: 0.85 },
    collapsedNodeIds: [],
    updatedAt: now,
  };
}

/**
 * Updates editable fields of a single node immutably while enforcing title
 * non-emptiness and protecting the sole `root` node from kind demotion.
 */
export function updateAtlasNode(
  graph: AtlasGraphRecord,
  nodeId: string,
  patch: AtlasNodeEditPatch,
  now = Date.now(),
): NodeUpdateResult {
  const target = graph.nodes.find((n) => n.id === nodeId);
  if (!target) {
    return { ok: false, error: "Không tìm thấy nút cần chỉnh sửa." };
  }

  const nextTitle =
    patch.title !== undefined ? patch.title.trim() : target.data.title;
  if (nextTitle.length === 0) {
    return { ok: false, error: "Tiêu đề nút không được để trống." };
  }

  let nextKind: AtlasNodeKind = target.data.kind;
  if (patch.kind !== undefined) {
    if (!EDITABLE_NODE_KINDS.includes(patch.kind)) {
      return { ok: false, error: "Loại nút không hợp lệ." };
    }
    if (target.data.kind === "root") {
      const rootCount = graph.nodes.filter((n) => n.data.kind === "root").length;
      if (rootCount <= 1) {
        return {
          ok: false,
          error: "Không thể đổi loại nút gốc (Root) duy nhất của bản đồ.",
        };
      }
    }
    nextKind = patch.kind;
  }

  const nextSummary =
    patch.summary !== undefined ? patch.summary.trim() : target.data.summary;
  const nextKeyPoints =
    patch.keyPoints !== undefined
      ? sanitizeKeyPoints(patch.keyPoints)
      : target.data.keyPoints;
  const nextTags =
    patch.tags !== undefined ? sanitizeTags(patch.tags) : target.data.tags;

  let nextVerbatim = target.data.verbatimExcerpt;
  if (patch.verbatimExcerpt !== undefined) {
    const trimmedQuote = patch.verbatimExcerpt.trim();
    nextVerbatim = trimmedQuote.length > 0 ? trimmedQuote : undefined;
  }

  const updatedNode: AtlasFlowNode = {
    ...target,
    data: {
      ...target.data,
      kind: nextKind,
      title: nextTitle,
      summary: nextSummary,
      keyPoints: nextKeyPoints,
      tags: nextTags,
      ...(patch.reviewStatus !== undefined
        ? { reviewStatus: patch.reviewStatus }
        : {}),
      ...(nextVerbatim !== undefined
        ? { verbatimExcerpt: nextVerbatim }
        : { verbatimExcerpt: undefined }),
    },
  };

  if (nextVerbatim === undefined) {
    delete updatedNode.data.verbatimExcerpt;
  }

  const nextNodes = graph.nodes.map((n) => (n.id === nodeId ? updatedNode : n));
  return {
    ok: true,
    node: updatedNode,
    graph: {
      ...graph,
      nodes: nextNodes,
      updatedAt: now,
    },
  };
}

/**
 * Updates a single node's `reviewStatus` immutably (used by v2.2 Review Mode).
 */
export function updateAtlasNodeReviewStatus(
  graph: AtlasGraphRecord,
  nodeId: string,
  reviewStatus: NodeReviewStatus,
  now = Date.now(),
): NodeUpdateResult {
  const target = graph.nodes.find((n) => n.id === nodeId);
  if (!target) {
    return { ok: false, error: "Không tìm thấy nút cần cập nhật trạng thái kiểm duyệt." };
  }

  const updatedNode: AtlasFlowNode = {
    ...target,
    data: {
      ...target.data,
      reviewStatus,
    },
  };

  return {
    ok: true,
    node: updatedNode,
    graph: {
      ...graph,
      nodes: graph.nodes.map((n) => (n.id === nodeId ? updatedNode : n)),
      updatedAt: now,
    },
  };
}

/**
 * Adds a manual node (pinned by default), links it via a `hierarchy` edge to the
 * chosen parent (or root fallback), expands collapsed parents, and updates descendant counts.
 */
export function addAtlasNode(
  graph: AtlasGraphRecord,
  input: CreateAtlasNodeInput = {},
  now = Date.now(),
): NodeCreateResult {
  const kind: EditableAtlasNodeKind = input.kind ?? "concept";
  if (!EDITABLE_NODE_KINDS.includes(kind)) {
    return { ok: false, error: "Loại nút mới không hợp lệ." };
  }

  const title = (input.title ?? "").trim() || "Nút tri thức mới";
  const summary = (input.summary ?? "").trim();
  const keyPoints = sanitizeKeyPoints(input.keyPoints ?? []);
  const tags = sanitizeTags(input.tags ?? []);
  const anchors = input.anchors ? [...input.anchors] : [];
  const verbatimExcerpt = input.verbatimExcerpt?.trim() || undefined;

  const existingIds = new Set(graph.nodes.map((n) => n.id));
  let nodeId = input.id?.trim() || generateId("node_manual");
  while (existingIds.has(nodeId)) {
    nodeId = generateId("node_manual");
  }

  const requestedParent = input.parentId
    ? graph.nodes.find((n) => n.id === input.parentId) ?? null
    : null;
  const fallbackRoot =
    graph.nodes.find((n) => n.data.kind === "root") ?? graph.nodes[0] ?? null;
  const parentNode = requestedParent ?? fallbackRoot;

  const position = computeNewNodePosition(
    graph.nodes,
    graph.edges,
    parentNode,
    input.position,
  );

  const defaultUnit =
    anchors[0]?.unitIndex ?? parentNode?.data.unitRange[0] ?? 1;
  const rawRange = input.unitRange ?? [defaultUnit, defaultUnit];
  const safeStart = Math.max(1, Math.floor(rawRange[0]));
  const safeEnd = Math.max(safeStart, Math.floor(rawRange[1]));

  const newNode: AtlasFlowNode = {
    id: nodeId,
    type: "atlas",
    position,
    data: {
      nodeId,
      documentId: graph.documentId,
      kind,
      title,
      summary,
      keyPoints,
      ...(verbatimExcerpt ? { verbatimExcerpt } : {}),
      depth: parentNode ? parentNode.data.depth + 1 : 1,
      unitRange: [safeStart, safeEnd],
      anchors,
      tags,
      collapsed: false,
      descendantCount: 0,
      status: "ready",
      pinnedPosition: input.pinnedPosition ?? true,
      ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
    },
  };

  let newEdge: AtlasFlowEdge | null = null;
  const nextEdges = [...graph.edges];
  if (parentNode && parentNode.id !== nodeId) {
    const existingEdgeIds = new Set(graph.edges.map((e) => e.id));
    let edgeId = input.edgeId?.trim() || generateId("edge_manual");
    while (existingEdgeIds.has(edgeId)) {
      edgeId = generateId("edge_manual");
    }
    newEdge = {
      id: edgeId,
      type: "semantic",
      source: parentNode.id,
      target: nodeId,
      data: {
        relation: "hierarchy",
        confidence: 1,
      },
    };
    nextEdges.push(newEdge);
  }

  // Auto-uncollapse parent so newly added child is immediately visible on Canvas
  const currentCollapsed = extractCollapsed(graph).filter(
    (id) => !parentNode || id !== parentNode.id,
  );

  const recomputed = recomputeHierarchyMetadata(
    [...graph.nodes, newNode],
    nextEdges,
    currentCollapsed,
  );

  const finalNode =
    recomputed.nodes.find((n) => n.id === nodeId) ?? newNode;

  return {
    ok: true,
    node: finalNode,
    edge: newEdge,
    graph: {
      ...graph,
      nodes: recomputed.nodes,
      edges: nextEdges,
      collapsedNodeIds: recomputed.collapsedNodeIds,
      updatedAt: now,
    },
  };
}

/**
 * Deletes a non-root node (blocking deletion of the sole root node), purges all
 * incident orphan edges, cleans `collapsedNodeIds`, and refreshes descendant counts.
 */
export function deleteAtlasNode(
  graph: AtlasGraphRecord,
  nodeId: string,
  now = Date.now(),
): NodeDeleteResult {
  const target = graph.nodes.find((n) => n.id === nodeId);
  if (!target) {
    return {
      ok: false,
      reason: "NOT_FOUND",
      error: "Không tìm thấy nút cần xóa.",
    };
  }

  if (target.data.kind === "root") {
    const rootCount = graph.nodes.filter((n) => n.data.kind === "root").length;
    if (rootCount <= 1) {
      return {
        ok: false,
        reason: "ROOT_PROTECTED",
        error: "Không thể xóa nút gốc (Root) duy nhất của bản đồ tri thức.",
      };
    }
  }

  const remainingNodes = graph.nodes.filter((n) => n.id !== nodeId);
  const removedEdgeIds: string[] = [];
  const remainingEdges: AtlasFlowEdge[] = [];

  for (const edge of graph.edges) {
    if (edge.source === nodeId || edge.target === nodeId) {
      removedEdgeIds.push(edge.id);
    } else {
      remainingEdges.push(edge);
    }
  }

  const recomputed = recomputeHierarchyMetadata(
    remainingNodes,
    remainingEdges,
    extractCollapsed(graph).filter((id) => id !== nodeId),
  );

  return {
    ok: true,
    removedNode: target,
    removedEdgeIds,
    graph: {
      ...graph,
      nodes: recomputed.nodes,
      edges: remainingEdges,
      collapsedNodeIds: recomputed.collapsedNodeIds,
      updatedAt: now,
    },
  };
}

/**
 * Connects two distinct existing nodes manually on the canvas.
 * Defaults to `relation: "references"` and rejects self-loops or duplicate directional edges.
 */
export function connectAtlasNodes(
  graph: AtlasGraphRecord,
  input: ConnectAtlasNodesInput,
  now = Date.now(),
): EdgeConnectResult {
  if (input.source === input.target) {
    return {
      ok: false,
      reason: "SELF_LOOP",
      error: "Không thể tự nối một nút với chính nó.",
    };
  }

  const hasSource = graph.nodes.some((n) => n.id === input.source);
  const hasTarget = graph.nodes.some((n) => n.id === input.target);
  if (!hasSource || !hasTarget) {
    return {
      ok: false,
      reason: "NODE_NOT_FOUND",
      error: "Không tìm thấy nút nguồn hoặc nút đích để tạo liên kết.",
    };
  }

  const duplicate = graph.edges.some(
    (e) => e.source === input.source && e.target === input.target,
  );
  if (duplicate) {
    return {
      ok: false,
      reason: "DUPLICATE_EDGE",
      error: "Đã tồn tại cạnh nối trực tiếp giữa hai nút này.",
    };
  }

  const relation: AtlasEdgeRelation =
    input.relation && VALID_RELATIONS.has(input.relation)
      ? input.relation
      : "references";

  const existingEdgeIds = new Set(graph.edges.map((e) => e.id));
  let edgeId = input.id?.trim() || generateId("edge_manual");
  while (existingEdgeIds.has(edgeId)) {
    edgeId = generateId("edge_manual");
  }

  const trimmedLabel = input.label?.trim();
  const newEdge: AtlasFlowEdge = {
    id: edgeId,
    type: "semantic",
    source: input.source,
    target: input.target,
    data: {
      relation,
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      confidence: 1,
    },
  };

  const nextEdges = [...graph.edges, newEdge];
  const recomputed = recomputeHierarchyMetadata(
    graph.nodes,
    nextEdges,
    extractCollapsed(graph),
  );

  return {
    ok: true,
    edge: newEdge,
    graph: {
      ...graph,
      nodes: recomputed.nodes,
      edges: nextEdges,
      collapsedNodeIds: recomputed.collapsedNodeIds,
      updatedAt: now,
    },
  };
}

/**
 * Updates an edge's semantic relation (`hierarchy` / `supports` / `contrasts` / `references`)
 * and refreshes hierarchy metadata if hierarchy topology changed.
 */
export function updateAtlasEdgeRelation(
  graph: AtlasGraphRecord,
  edgeId: string,
  relation: AtlasEdgeRelation,
  now = Date.now(),
  label?: string,
): EdgeUpdateResult {
  if (!VALID_RELATIONS.has(relation)) {
    return { ok: false, error: "Loại quan hệ cạnh không hợp lệ." };
  }

  const existing = graph.edges.find((e) => e.id === edgeId);
  if (!existing) {
    return { ok: false, error: "Không tìm thấy cạnh cần đổi loại." };
  }

  const nextLabel =
    label !== undefined ? label.trim() || undefined : existing.data?.label;
  const updatedEdge: AtlasFlowEdge = {
    ...existing,
    data: {
      ...existing.data,
      relation,
      ...(nextLabel !== undefined ? { label: nextLabel } : {}),
    },
  };
  if (nextLabel === undefined && updatedEdge.data && "label" in updatedEdge.data) {
    delete updatedEdge.data.label;
  }

  const nextEdges = graph.edges.map((e) => (e.id === edgeId ? updatedEdge : e));
  const recomputed = recomputeHierarchyMetadata(
    graph.nodes,
    nextEdges,
    extractCollapsed(graph),
  );

  return {
    ok: true,
    edge: updatedEdge,
    graph: {
      ...graph,
      nodes: recomputed.nodes,
      edges: nextEdges,
      collapsedNodeIds: recomputed.collapsedNodeIds,
      updatedAt: now,
    },
  };
}

/**
 * Deletes an edge by ID and recomputes hierarchy descendant counts and collapsed flags.
 */
export function deleteAtlasEdge(
  graph: AtlasGraphRecord,
  edgeId: string,
  now = Date.now(),
): EdgeDeleteResult {
  const existing = graph.edges.find((e) => e.id === edgeId);
  if (!existing) {
    return { ok: false, error: "Không tìm thấy cạnh cần xóa." };
  }

  const remainingEdges = graph.edges.filter((e) => e.id !== edgeId);
  const recomputed = recomputeHierarchyMetadata(
    graph.nodes,
    remainingEdges,
    extractCollapsed(graph),
  );

  return {
    ok: true,
    removedEdge: existing,
    graph: {
      ...graph,
      nodes: recomputed.nodes,
      edges: remainingEdges,
      collapsedNodeIds: recomputed.collapsedNodeIds,
      updatedAt: now,
    },
  };
}

function buildTitleFromSelection(cleanedText: string, unitLabel: string): string {
  // Prefer the first natural sentence/clause, capped cleanly around 58 chars
  const firstClause = cleanedText.split(/[.!?;:\n]/)[0]?.trim() || cleanedText;
  const source = firstClause.length >= 12 ? firstClause : cleanedText;
  if (source.length <= 58) return source;
  const sliced = source.slice(0, 58);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace >= 24 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trim()}…` || `Trích dẫn ${unitLabel}`;
}

/**
 * Creates a grounded `evidence` node directly from a highlighted text selection
 * (>= 8 characters) on a PDF page or PPTX slide using the local 0..1 anchor aligner.
 */
export function createNodeFromSourceSelection(
  input: CreateNodeFromSelectionInput,
): SourceSelectionNodeResult {
  const cleanedText = input.selectedText.replace(/\s+/g, " ").trim();
  if (cleanedText.length < MIN_SOURCE_SELECTION_LENGTH) {
    return {
      ok: false,
      error: `Vui lòng bôi đen ít nhất ${MIN_SOURCE_SELECTION_LENGTH} ký tự để tạo nút tri thức.`,
    };
  }

  const anchorId =
    input.anchorId?.trim() ||
    `anc_${input.unitKind === "pptx-slide" ? "sl" : "p"}${input.unit.unitIndex}_${generateId("sel")}`;

  let anchor = buildSourceAnchorFromQuote({
    id: anchorId,
    documentId: input.documentId,
    unitKind: input.unitKind,
    unit: input.unit,
    quote: cleanedText,
  });

  if (anchor && input.documentTitle) {
    anchor = {
      ...anchor,
      documentTitle: input.documentTitle,
    };
  }

  if (!anchor && input.fallbackRects && input.fallbackRects.length > 0) {
    const normalized = input.fallbackRects
      .map((r) => normalizeRect(r))
      .filter((r) => r.w > 0.002 && r.h > 0.002);
    const merged = mergeLineRects(normalized);
    if (merged.length > 0) {
      const fallbackAnchor: SourceAnchor = {
        id: anchorId,
        documentId: input.documentId,
        ...(input.documentTitle ? { documentTitle: input.documentTitle } : {}),
        unitKind: input.unitKind,
        unitIndex: input.unit.unitIndex,
        rects: merged,
        quote: cleanedText,
        confidence: 0.85,
        matchScore: 0.85,
      };
      anchor = {
        ...fallbackAnchor,
        verificationTier: classifyAnchorVerification(fallbackAnchor),
      };
    }
  }

  const unitLabel =
    input.unitKind === "pptx-slide"
      ? `sl. ${String(input.unit.unitIndex).padStart(2, "0")}`
      : `p. ${input.unit.unitIndex}`;
  const title = buildTitleFromSelection(cleanedText, unitLabel);
  const summary = input.unit.heading
    ? `Trích dẫn thủ công từ ${unitLabel} (${input.unit.heading}).`
    : `Trích dẫn thủ công từ ${unitLabel}.`;

  const created = addAtlasNode(
    input.graph,
    {
      id: input.nodeId,
      parentId: input.parentId,
      kind: "evidence",
      title,
      summary,
      keyPoints: [],
      verbatimExcerpt: cleanedText,
      tags: ["trich-dan"],
      anchors: anchor ? [anchor] : [],
      unitRange: [input.unit.unitIndex, input.unit.unitIndex],
      position: input.position,
      pinnedPosition: true,
      reviewStatus: "verified",
    },
    input.now ?? Date.now(),
  );

  if (!created.ok) {
    return created;
  }

  return {
    ok: true,
    graph: created.graph,
    node: created.node,
    edge: created.edge,
    anchor,
  };
}
