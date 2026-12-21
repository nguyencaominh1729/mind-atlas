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

export interface BuildAtlasGraphParams {
  document: AtlasDocument;
  units: readonly DocumentUnit[];
  batch: AtlasSynthesisBatch | PartialAtlasSynthesisBatch;
  isComplete: boolean;
  version?: number;
  now?: number;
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

function normalizeNodeKind(raw: unknown, index: number): AtlasNodeKind {
  if (typeof raw === "string" && VALID_KINDS.has(raw as AtlasNodeKind)) {
    return raw as AtlasNodeKind;
  }
  return index === 0 ? "root" : "concept";
}

function normalizeEdgeRelation(raw: unknown): AtlasEdgeRelation {
  if (typeof raw === "string" && VALID_RELATIONS.has(raw as AtlasEdgeRelation)) {
    return raw as AtlasEdgeRelation;
  }
  return "hierarchy";
}

function resolveCandidateUnits(
  units: readonly DocumentUnit[],
  unitsByIndex: ReadonlyMap<number, DocumentUnit>,
  primaryIndex: number,
  endIndex: number,
): DocumentUnit[] {
  const candidates: DocumentUnit[] = [];
  const seen = new Set<number>();

  const pushIfFound = (idx: number) => {
    if (seen.has(idx)) return;
    const found = unitsByIndex.get(idx);
    if (found) {
      seen.add(idx);
      candidates.push(found);
    }
  };

  pushIfFound(primaryIndex);
  // Check adjacent units within the cited range (or +/-1) in case the LLM was off by one page
  for (let i = Math.max(1, primaryIndex - 1); i <= Math.min(endIndex + 1, primaryIndex + 3); i++) {
    pushIfFound(i);
  }
  if (candidates.length === 0 && units.length > 0) {
    candidates.push(units[0]);
  }
  return candidates;
}

function groundQuoteOnLocalUnits(params: {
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
  if (trimmed.length < 4) return [];

  const candidates = resolveCandidateUnits(
    params.units,
    params.unitsByIndex,
    params.unitIndex,
    params.unitEndIndex,
  );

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
      // Exact primary-unit match: stop immediately
      if (unit.unitIndex === params.unitIndex && anchor.confidence >= 0.95) {
        break;
      }
    }
  }

  return bestAnchor ? [bestAnchor] : [];
}

function computeDepthMap(
  nodeIds: readonly string[],
  parentById: ReadonlyMap<string, string | null>,
  kindById: ReadonlyMap<string, AtlasNodeKind>,
): Map<string, number> {
  const depthMap = new Map<string, number>();

  const resolveDepth = (id: string, visiting: Set<string>): number => {
    const cached = depthMap.get(id);
    if (cached !== undefined) return cached;

    const kind = kindById.get(id);
    if (kind === "root") {
      depthMap.set(id, 0);
      return 0;
    }

    const parentId = parentById.get(id) ?? null;
    if (!parentId || !parentById.has(parentId) || visiting.has(parentId)) {
      const fallbackDepth =
        kind === "section"
          ? 1
          : kind === "concept"
            ? 2
            : kind === "evidence" || kind === "question"
              ? 3
              : 1;
      depthMap.set(id, fallbackDepth);
      return fallbackDepth;
    }

    visiting.add(id);
    const parentDepth = resolveDepth(parentId, visiting);
    visiting.delete(id);
    const computed = Math.min(6, parentDepth + 1);
    depthMap.set(id, computed);
    return computed;
  };

  for (const id of nodeIds) {
    resolveDepth(id, new Set<string>());
  }

  return depthMap;
}

function computeDescendantCounts(
  nodeIds: readonly string[],
  childrenByParent: ReadonlyMap<string, string[]>,
): Map<string, number> {
  const counts = new Map<string, number>();

  const countSubtree = (id: string, visiting: Set<string>): number => {
    const cached = counts.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;

    visiting.add(id);
    let total = 0;
    const children = childrenByParent.get(id) ?? [];
    for (const childId of children) {
      total += 1 + countSubtree(childId, visiting);
    }
    visiting.delete(id);
    counts.set(id, total);
    return total;
  };

  for (const id of nodeIds) {
    countSubtree(id, new Set<string>());
  }

  return counts;
}

/**
 * Converts a partial or complete flat AI synthesis batch into a canonical
 * `AtlasGraphRecord` while grounding every node's `verbatimQuote` onto local
 * `DocumentUnit.spans` via Stage 1's `alignQuoteToAnchors()`.
 */
export function buildAtlasGraphFromSynthesis(
  params: BuildAtlasGraphParams,
): AtlasGraphRecord {
  const { document, units, batch, isComplete } = params;
  const unitKind: SourceUnitKind =
    document.format === "pdf" ? "pdf-page" : "pptx-slide";
  const unitsByIndex = new Map<number, DocumentUnit>();
  for (const unit of units) {
    unitsByIndex.set(unit.unitIndex, unit);
  }

  const minUnitIndex = units[0]?.unitIndex ?? 1;
  const maxUnitIndex = units[units.length - 1]?.unitIndex ?? minUnitIndex;

  const rawNodes = (batch.nodes ?? []).filter(
    (n): n is PartialAiSynthesisNode => Boolean(n && typeof n === "object"),
  );
  const rawEdges = (batch.edges ?? []).filter(
    (e): e is PartialAiSynthesisEdge => Boolean(e && typeof e === "object"),
  );

  // Deduplicate & sanitize node IDs
  const seenNodeIds = new Set<string>();
  const normalizedNodes: Array<{
    id: string;
    parentId: string | null;
    kind: AtlasNodeKind;
    title: string;
    summary: string;
    keyPoints: string[];
    verbatimQuote: string;
    unitRange: [number, number];
    primaryUnitIndex: number;
    tags: string[];
  }> = [];

  for (let i = 0; i < rawNodes.length; i++) {
    const raw = rawNodes[i];
    const baseId = raw.id?.trim() || `node_${i + 1}`;
    if (seenNodeIds.has(baseId)) continue;
    const title = raw.title?.trim() ?? "";
    const summary = raw.summary?.trim() ?? "";
    if (!title && !summary && !isComplete) continue;

    seenNodeIds.add(baseId);
    const kind = normalizeNodeKind(raw.kind, i);

    const rawStart =
      typeof raw.unitIndex === "number" && Number.isFinite(raw.unitIndex)
        ? Math.round(raw.unitIndex)
        : minUnitIndex;
    const clampedStart = Math.max(minUnitIndex, Math.min(maxUnitIndex, rawStart));
    const rawEnd =
      typeof raw.unitEndIndex === "number" && Number.isFinite(raw.unitEndIndex)
        ? Math.round(raw.unitEndIndex)
        : clampedStart;
    const clampedEnd = Math.max(
      clampedStart,
      Math.min(maxUnitIndex, rawEnd),
    );

    const keyPoints = (raw.keyPoints ?? [])
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());

    const tags = (raw.tags ?? [])
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim().toLowerCase())
      .slice(0, 5);

    const verbatimQuote = (raw.verbatimQuote ?? raw.verbatimExcerpt ?? "").trim();

    normalizedNodes.push({
      id: baseId,
      parentId: raw.parentId?.trim() || null,
      kind,
      title: title || "Đang tổng hợp…",
      summary,
      keyPoints,
      verbatimQuote,
      unitRange: [clampedStart, clampedEnd],
      primaryUnitIndex: clampedStart,
      tags,
    });
  }

  const nodeIds = normalizedNodes.map((n) => n.id);
  const validNodeSet = new Set(nodeIds);
  const parentById = new Map<string, string | null>();
  const kindById = new Map<string, AtlasNodeKind>();
  const childrenByParent = new Map<string, string[]>();

  for (const node of normalizedNodes) {
    const validParent =
      node.parentId && validNodeSet.has(node.parentId) && node.parentId !== node.id
        ? node.parentId
        : null;
    parentById.set(node.id, validParent);
    kindById.set(node.id, node.kind);
    if (validParent) {
      const list = childrenByParent.get(validParent) ?? [];
      list.push(node.id);
      childrenByParent.set(validParent, list);
    }
  }

  // Synthesize hierarchy edges from parentId if the model didn't explicitly emit them
  const edges: AtlasFlowEdge[] = [];
  const seenEdgeKeys = new Set<string>();

  for (let i = 0; i < rawEdges.length; i++) {
    const raw = rawEdges[i];
    const source = raw.source?.trim();
    const target = raw.target?.trim();
    if (!source || !target || source === target) continue;
    if (!validNodeSet.has(source) || !validNodeSet.has(target)) continue;

    const relation = normalizeEdgeRelation(raw.relation);
    const dedupKey = `${source}->${target}:${relation}`;
    if (seenEdgeKeys.has(dedupKey)) continue;
    seenEdgeKeys.add(dedupKey);

    edges.push({
      id: raw.id?.trim() || `edge_${source}_${target}_${i}`,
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
  }

  for (const node of normalizedNodes) {
    const parentId = parentById.get(node.id);
    if (!parentId) continue;
    const dedupKey = `${parentId}->${node.id}:hierarchy`;
    if (seenEdgeKeys.has(dedupKey)) continue;
    seenEdgeKeys.add(dedupKey);
    edges.push({
      id: `edge_hier_${parentId}_${node.id}`,
      type: "semantic",
      source: parentId,
      target: node.id,
      data: {
        relation: "hierarchy",
        confidence: 1,
      },
    });
  }

  const depthMap = computeDepthMap(nodeIds, parentById, kindById);
  const descendantCounts = computeDescendantCounts(nodeIds, childrenByParent);

  // Deterministic placeholder coordinates prior to Stage 3 ELK layout
  const rowByDepth = new Map<number, number>();
  const nodes: AtlasFlowNode[] = normalizedNodes.map((node, index) => {
    const depth = depthMap.get(node.id) ?? 1;
    const row = rowByDepth.get(depth) ?? 0;
    rowByDepth.set(depth, row + 1);

    const anchors = groundQuoteOnLocalUnits({
      nodeId: node.id,
      documentId: document.id,
      unitKind,
      units,
      unitsByIndex,
      unitIndex: node.primaryUnitIndex,
      unitEndIndex: node.unitRange[1],
      quote: node.verbatimQuote,
    });

    const isTailStreaming = !isComplete && index === normalizedNodes.length - 1;

    return {
      id: node.id,
      type: "atlas",
      position: {
        x: depth * 340,
        y: row * 190,
      },
      data: {
        nodeId: node.id,
        documentId: document.id,
        kind: node.kind,
        title: node.title,
        summary: node.summary,
        keyPoints: node.keyPoints,
        verbatimExcerpt: node.verbatimQuote
          ? cleanExcerptBoundary(node.verbatimQuote) || undefined
          : undefined,
        depth,
        unitRange: node.unitRange,
        anchors,
        tags: node.tags,
        collapsed: false,
        descendantCount: descendantCounts.get(node.id) ?? 0,
        status: isTailStreaming ? "streaming" : "ready",
      },
    };
  });

  return {
    documentId: document.id,
    version: params.version ?? 1,
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 0.85 },
    updatedAt: params.now ?? Date.now(),
  };
}
