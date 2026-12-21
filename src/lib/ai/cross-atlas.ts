import { cleanExcerptBoundary } from "@/lib/ai/excerpt-quality";
import {
  ANALYZE_HARD_LIMITS,
  CROSS_ATLAS_MAX_SOURCES,
  CROSS_ATLAS_MIN_SOURCES,
  type AnalyzeCrossSourceInput,
  type AnalyzeUnitInput,
  type AtlasSynthesisBatch,
  type PartialAiSynthesisEdge,
  type PartialAiSynthesisNode,
  type PartialAtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import { buildSourceAnchorFromQuote } from "@/lib/parsers/anchor-aligner";
import type {
  AtlasDocument,
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  DocumentFormat,
  DocumentUnit,
  SourceAnchor,
  SourceUnitKind,
} from "@/types/atlas";

/**
 * Editorial Knowledge Studio deterministic identity colors for up to 4
 * cross-referenced documents (strictly warm archival/muted tones — zero neon/purple).
 */
export const CROSS_DOC_ACCENT_COLORS = [
  "#E59A3C", // DOC_1: Archival Amber
  "#7FA896", // DOC_2: Archival Sage
  "#7C9BB8", // DOC_3: Muted Steel Blue
  "#D97757", // DOC_4: Warm Terracotta
] as const;

export interface CrossDocumentAccentMeta {
  index: number;
  docKey: string;
  shortTag: string;
  hex: string;
}

export function getCrossDocumentAccent(index: number): CrossDocumentAccentMeta {
  const safeIndex = Math.max(0, Math.floor(index));
  const hex =
    CROSS_DOC_ACCENT_COLORS[safeIndex % CROSS_DOC_ACCENT_COLORS.length];
  return {
    index: safeIndex,
    docKey: `DOC_${safeIndex + 1}`,
    shortTag: `Doc ${safeIndex + 1}`,
    hex,
  };
}

export function formatShortDocumentLabel(title: string, maxLen = 18): string {
  const clean = title.replace(/\.(pdf|pptx)$/i, "").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(4, maxLen - 1)).trimEnd()}…`;
}

export interface CrossDocumentSourceBundle {
  document: Pick<
    AtlasDocument,
    "id" | "title" | "format" | "outline" | "language"
  > &
    Partial<AtlasDocument>;
  units: readonly DocumentUnit[];
}

export interface CrossDocumentPromptSource extends AnalyzeCrossSourceInput {
  originalUnitCount: number;
  truncated: boolean;
}

export interface CrossDocumentPromptPayload {
  sources: CrossDocumentPromptSource[];
  totalUnits: number;
  totalChars: number;
  truncatedByUnitBudget: boolean;
  truncatedByCharBudget: boolean;
}

export interface CrossDocumentAnchorSource {
  docKey?: string;
  document: Pick<AtlasDocument, "id" | "title" | "format">;
  units: readonly DocumentUnit[];
}

export interface BuildCrossAtlasGraphParams {
  workspaceDocument: AtlasDocument;
  sources: readonly CrossDocumentAnchorSource[];
  batch: AtlasSynthesisBatch | PartialAtlasSynthesisBatch;
  isComplete: boolean;
  version?: number;
  now?: number;
}

export interface CrossDocumentCoverageEntry {
  docKey: string;
  documentId: string;
  title: string;
  format: DocumentFormat;
  nodeCount: number;
  anchorCount: number;
}

export interface CrossAtlasCoverageSummary {
  totalNodes: number;
  sharedOrUnassignedNodeCount: number;
  perDocument: CrossDocumentCoverageEntry[];
  crossDocumentEdgeCounts: {
    total: number;
    supports: number;
    contrasts: number;
    references: number;
  };
  crossDocumentEdgeIds: string[];
  crossLinkedNodeIds: string[];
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

function normalizeCompactText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).trimEnd();
}

function unitInputCharLength(unit: AnalyzeUnitInput): number {
  return (
    unit.text.length +
    (unit.speakerNotes?.length ?? 0) +
    (unit.heading?.length ?? 0)
  );
}

/**
 * Water-filling fair budget allocator across N documents so no non-empty
 * document is ever starved and unused quota from shorter documents rolls over
 * evenly to longer documents.
 */
export function allocateCrossUnitBudgets(
  unitCounts: readonly number[],
  maxTotalUnits: number,
): number[] {
  const count = unitCounts.length;
  if (count === 0) return [];

  const normalizedCounts = unitCounts.map((n) =>
    Number.isFinite(n) && n > 0 ? Math.floor(n) : 0,
  );
  const totalAvailable = normalizedCounts.reduce((acc, n) => acc + n, 0);
  const targetTotal = Math.min(
    totalAvailable,
    Math.max(count, Math.floor(maxTotalUnits)),
  );

  const allocations = new Array<number>(count).fill(0);
  let remaining = targetTotal;

  // Round-robin water-filling guarantees equal shares (e.g. [30,30] @ 20 -> [10,10],
  // [4,30] @ 20 -> [4,16], [30,30,30] @ 20 -> [7,7,6]) and never drops a source.
  while (remaining > 0) {
    let progressed = false;
    for (let i = 0; i < count && remaining > 0; i++) {
      if (allocations[i] < normalizedCounts[i]) {
        allocations[i] += 1;
        remaining -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  return allocations;
}

/**
 * Evenly trims an already-validated `AnalyzeCrossSourceInput[]` array down to
 * `maxTotalUnits` (used by server-side Public Free Trial protection).
 */
export function trimCrossSourcesToMaxUnits(
  crossSources: readonly AnalyzeCrossSourceInput[],
  maxTotalUnits: number,
): AnalyzeCrossSourceInput[] {
  const totalUnits = crossSources.reduce((acc, s) => acc + s.units.length, 0);
  if (totalUnits <= maxTotalUnits) {
    return [...crossSources];
  }

  const budgets = allocateCrossUnitBudgets(
    crossSources.map((s) => s.units.length),
    maxTotalUnits,
  );

  return crossSources.map((source, idx) => {
    const keepCount = Math.max(1, budgets[idx] ?? 1);
    const trimmedUnits = source.units.slice(0, keepCount);
    const maxKeptIndex =
      trimmedUnits[trimmedUnits.length - 1]?.unitIndex ?? keepCount;
    return {
      ...source,
      units: trimmedUnits,
      outline: (source.outline ?? []).filter(
        (item) => item.unitIndex <= maxKeptIndex,
      ),
    };
  });
}

/**
 * Packs 2–4 source documents into a balanced cross-document synthesis payload
 * with stable `DOC_1`..`DOC_4` keys, even page-budget distribution when
 * exceeding `maxTotalUnits`, and fair per-document character caps.
 */
export function buildCrossDocumentPromptPayload(
  sources: readonly CrossDocumentSourceBundle[],
  maxTotalUnits: number = ANALYZE_HARD_LIMITS.maxUnitsPerRequest,
  maxTotalChars: number = ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest,
): CrossDocumentPromptPayload {
  if (
    sources.length < CROSS_ATLAS_MIN_SOURCES ||
    sources.length > CROSS_ATLAS_MAX_SOURCES
  ) {
    throw new Error(
      `Cross-Atlas yêu cầu từ ${CROSS_ATLAS_MIN_SOURCES} đến ${CROSS_ATLAS_MAX_SOURCES} tài liệu nguồn (nhận ${sources.length}).`,
    );
  }

  const effectiveMaxUnits = Math.max(
    sources.length,
    Math.min(
      Math.floor(maxTotalUnits),
      ANALYZE_HARD_LIMITS.maxUnitsPerRequest,
    ),
  );
  const effectiveMaxChars = Math.max(
    sources.length * 400,
    Math.min(
      Math.floor(maxTotalChars),
      ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest,
    ),
  );

  // 1) Sort & deduplicate each source's units
  const sortedUnitLists: DocumentUnit[][] = sources.map((source) => {
    const byIndex = new Map<number, DocumentUnit>();
    for (const unit of source.units) {
      if (!byIndex.has(unit.unitIndex)) {
        byIndex.set(unit.unitIndex, unit);
      }
    }
    const ordered = Array.from(byIndex.values()).sort(
      (a, b) => a.unitIndex - b.unitIndex,
    );
    if (ordered.length === 0) {
      throw new Error(
        `Tài liệu "${source.document.title}" không có trang/slide văn bản nào để đối chiếu.`,
      );
    }
    return ordered;
  });

  // 2) Fair water-filling unit budget distribution
  const rawCounts = sortedUnitLists.map((list) => list.length);
  const rawTotalUnits = rawCounts.reduce((acc, n) => acc + n, 0);
  const unitBudgets = allocateCrossUnitBudgets(rawCounts, effectiveMaxUnits);
  const truncatedByUnitBudget = rawTotalUnits > effectiveMaxUnits;

  // 3) Compact units per source and apply fair per-document character budget
  const basePerDocChars = Math.floor(effectiveMaxChars / sources.length);
  let rolloverChars = effectiveMaxChars - basePerDocChars * sources.length;
  let truncatedByCharBudget = false;
  let totalUnits = 0;
  let totalChars = 0;

  const builtSources: CrossDocumentPromptSource[] = sources.map(
    (source, idx) => {
      const docKey = `DOC_${idx + 1}`;
      const ordered = sortedUnitLists[idx];
      const budgetUnits = Math.max(1, unitBudgets[idx] ?? 1);
      const sliced = ordered.slice(0, budgetUnits);
      const unitBudgetTruncated = sliced.length < ordered.length;

      const docCharBudget = basePerDocChars + rolloverChars;
      let docChars = 0;
      let docCharTruncated = false;
      const compactedUnits: AnalyzeUnitInput[] = [];

      for (const unit of sliced) {
        const heading = unit.heading
          ? normalizeCompactText(unit.heading, 300)
          : undefined;
        const text = normalizeCompactText(
          unit.plainText,
          ANALYZE_HARD_LIMITS.maxUnitTextChars,
        );
        const speakerNotes = unit.speakerNotes
          ? normalizeCompactText(
              unit.speakerNotes,
              ANALYZE_HARD_LIMITS.maxSpeakerNotesChars,
            )
          : undefined;

        const compact: AnalyzeUnitInput = {
          unitIndex: unit.unitIndex,
          ...(heading ? { heading } : {}),
          text,
          ...(speakerNotes ? { speakerNotes } : {}),
        };

        const nextLen = unitInputCharLength(compact);
        if (docChars + nextLen > docCharBudget) {
          docCharTruncated = true;
          truncatedByCharBudget = true;
          // Guarantee every document keeps at least 1 unit so no source disappears
          if (compactedUnits.length === 0) {
            const avail = Math.max(
              200,
              docCharBudget -
                (heading?.length ?? 0) -
                (speakerNotes?.length ?? 0),
            );
            const trimmedFirst: AnalyzeUnitInput = {
              ...compact,
              text: compact.text.slice(0, avail).trimEnd(),
            };
            compactedUnits.push(trimmedFirst);
            docChars += unitInputCharLength(trimmedFirst);
          }
          break;
        }

        compactedUnits.push(compact);
        docChars += nextLen;
      }

      rolloverChars = Math.max(0, docCharBudget - docChars);
      totalUnits += compactedUnits.length;
      totalChars += docChars;

      const maxKeptUnitIndex =
        compactedUnits[compactedUnits.length - 1]?.unitIndex ?? 1;
      const filteredOutline = (source.document.outline ?? [])
        .filter((item) => item.unitIndex <= maxKeptUnitIndex)
        .slice(0, Math.floor(ANALYZE_HARD_LIMITS.maxOutlineItems / sources.length));

      return {
        docKey,
        documentId: source.document.id,
        title: source.document.title,
        format: source.document.format,
        outline: filteredOutline,
        units: compactedUnits,
        originalUnitCount: ordered.length,
        truncated: unitBudgetTruncated || docCharTruncated,
      };
    },
  );

  return {
    sources: builtSources,
    totalUnits,
    totalChars,
    truncatedByUnitBudget,
    truncatedByCharBudget,
  };
}

interface NormalizedAnchorSource {
  docKey: string;
  document: Pick<AtlasDocument, "id" | "title" | "format">;
  unitKind: SourceUnitKind;
  units: readonly DocumentUnit[];
  unitsByIndex: Map<number, DocumentUnit>;
}

function normalizeAnchorSources(
  sources: readonly CrossDocumentAnchorSource[],
): NormalizedAnchorSource[] {
  return sources.map((source, idx) => {
    const docKey = (source.docKey?.trim() || `DOC_${idx + 1}`).toUpperCase();
    const unitsByIndex = new Map<number, DocumentUnit>();
    for (const unit of source.units) {
      unitsByIndex.set(unit.unitIndex, unit);
    }
    return {
      docKey,
      document: source.document,
      unitKind: source.document.format === "pdf" ? "pdf-page" : "pptx-slide",
      units: source.units,
      unitsByIndex,
    };
  });
}

function normalizeDocKeyLookup(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "_");
  if (!cleaned || cleaned === "CROSS") return null;
  const match = /^DOC_?([1-4])$/.exec(cleaned);
  if (match) return `DOC_${match[1]}`;
  return cleaned;
}

function resolveCandidateUnitsForSource(
  source: NormalizedAnchorSource,
  primaryIndex: number,
  endIndex: number,
): DocumentUnit[] {
  const candidates: DocumentUnit[] = [];
  const seen = new Set<number>();

  const push = (idx: number) => {
    if (seen.has(idx)) return;
    const found = source.unitsByIndex.get(idx);
    if (found) {
      seen.add(idx);
      candidates.push(found);
    }
  };

  push(primaryIndex);
  for (
    let i = Math.max(1, primaryIndex - 1);
    i <= Math.min(endIndex + 1, primaryIndex + 3);
    i++
  ) {
    push(i);
  }
  for (const unit of source.units) {
    if (!seen.has(unit.unitIndex)) {
      seen.add(unit.unitIndex);
      candidates.push(unit);
    }
  }
  return candidates;
}

function alignQuoteWithinSource(params: {
  nodeId: string;
  source: NormalizedAnchorSource;
  primaryUnitIndex: number;
  endUnitIndex: number;
  quote: string;
  minConfidence?: number;
}): SourceAnchor | null {
  const candidates = resolveCandidateUnitsForSource(
    params.source,
    params.primaryUnitIndex,
    params.endUnitIndex,
  );

  let best: SourceAnchor | null = null;
  for (const unit of candidates) {
    const anchor = buildSourceAnchorFromQuote({
      id: `anc_${params.nodeId}_${params.source.docKey.toLowerCase()}_u${unit.unitIndex}`,
      documentId: params.source.document.id,
      unitKind: params.source.unitKind,
      unit,
      quote: params.quote,
      options:
        params.minConfidence !== undefined
          ? { minConfidence: params.minConfidence }
          : undefined,
    });
    if (!anchor) continue;

    const enriched: SourceAnchor = {
      ...anchor,
      documentId: params.source.document.id,
      documentTitle: params.source.document.title,
    };

    if (!best || enriched.confidence > best.confidence) {
      best = enriched;
      if (
        unit.unitIndex === params.primaryUnitIndex &&
        enriched.confidence >= 0.95
      ) {
        break;
      }
    }
  }

  return best;
}

/**
 * Resolves every node in a cross-document synthesis batch from `sourceDocKey`
 * (`DOC_1`..`DOC_4`) + `unitIndex` + `verbatimQuote` into grounded `SourceAnchor`
 * records carrying exact `documentId`, `documentTitle`, `unitKind`, and `0..1`
 * bounding boxes via `anchor-aligner`.
 */
export function resolveCrossDocumentAnchors(
  batch: AtlasSynthesisBatch | PartialAtlasSynthesisBatch,
  sources: readonly CrossDocumentAnchorSource[],
): Record<string, SourceAnchor[]> {
  const normalizedSources = normalizeAnchorSources(sources);
  const byDocKey = new Map<string, NormalizedAnchorSource>();
  const byDocId = new Map<string, NormalizedAnchorSource>();

  for (const src of normalizedSources) {
    byDocKey.set(src.docKey, src);
    byDocId.set(src.document.id, src);
  }

  const resolvedByNodeId: Record<string, SourceAnchor[]> = {};
  const rawNodes = (batch.nodes ?? []).filter(
    (n): n is PartialAiSynthesisNode => Boolean(n && typeof n === "object"),
  );

  for (let i = 0; i < rawNodes.length; i++) {
    const raw = rawNodes[i];
    const nodeId = raw.id?.trim() || `node_${i + 1}`;
    const quote = (raw.verbatimQuote ?? raw.verbatimExcerpt ?? "").trim();
    if (quote.length < 4) {
      resolvedByNodeId[nodeId] = [];
      continue;
    }

    const primaryIndex =
      typeof raw.unitIndex === "number" && Number.isFinite(raw.unitIndex)
        ? Math.max(1, Math.round(raw.unitIndex))
        : 1;
    const endIndex =
      typeof raw.unitEndIndex === "number" && Number.isFinite(raw.unitEndIndex)
        ? Math.max(primaryIndex, Math.round(raw.unitEndIndex))
        : primaryIndex;

    const docKey = normalizeDocKeyLookup(raw.sourceDocKey);
    const preferredSource = docKey
      ? byDocKey.get(docKey) ?? byDocId.get(raw.sourceDocKey?.trim() ?? "")
      : undefined;

    if (preferredSource) {
      const matched = alignQuoteWithinSource({
        nodeId,
        source: preferredSource,
        primaryUnitIndex: primaryIndex,
        endUnitIndex: endIndex,
        quote,
      });
      if (matched) {
        resolvedByNodeId[nodeId] = [matched];
        continue;
      }
    }

    // Fallback when LLM omitted or mislabelled sourceDocKey: scan all sources with high threshold
    let crossFallback: SourceAnchor | null = null;
    for (const src of normalizedSources) {
      if (preferredSource && src.docKey === preferredSource.docKey) continue;
      const matched = alignQuoteWithinSource({
        nodeId,
        source: src,
        primaryUnitIndex: primaryIndex,
        endUnitIndex: endIndex,
        quote,
        minConfidence: 0.78,
      });
      if (matched && (!crossFallback || matched.confidence > crossFallback.confidence)) {
        crossFallback = matched;
      }
    }

    resolvedByNodeId[nodeId] = crossFallback ? [crossFallback] : [];
  }

  return resolvedByNodeId;
}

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
    for (const childId of childrenByParent.get(id) ?? []) {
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
 * Converts a partial or complete cross-document synthesis batch into a
 * canonical `AtlasGraphRecord` whose nodes carry multi-document `SourceAnchor`s
 * resolved via `resolveCrossDocumentAnchors`.
 */
export function buildCrossAtlasGraphFromSynthesis(
  params: BuildCrossAtlasGraphParams,
): AtlasGraphRecord {
  const { workspaceDocument, sources, batch, isComplete } = params;
  const normalizedSources = normalizeAnchorSources(sources);
  const sourceByKey = new Map(normalizedSources.map((s) => [s.docKey, s]));
  const anchorsByNodeId = resolveCrossDocumentAnchors(batch, sources);

  const rawNodes = (batch.nodes ?? []).filter(
    (n): n is PartialAiSynthesisNode => Boolean(n && typeof n === "object"),
  );
  const rawEdges = (batch.edges ?? []).filter(
    (e): e is PartialAiSynthesisEdge => Boolean(e && typeof e === "object"),
  );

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
    tags: string[];
    anchors: SourceAnchor[];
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
    const anchors = anchorsByNodeId[baseId] ?? [];

    const docKey = normalizeDocKeyLookup(raw.sourceDocKey);
    const attributedSource = docKey ? sourceByKey.get(docKey) : undefined;
    const minUnit = attributedSource?.units[0]?.unitIndex ?? 1;
    const maxUnit =
      attributedSource?.units[attributedSource.units.length - 1]?.unitIndex ??
      Math.max(1, workspaceDocument.unitCount);

    const rawStart =
      anchors[0]?.unitIndex ??
      (typeof raw.unitIndex === "number" && Number.isFinite(raw.unitIndex)
        ? Math.round(raw.unitIndex)
        : minUnit);
    const clampedStart = Math.max(1, Math.min(maxUnit, rawStart));
    const rawEnd =
      typeof raw.unitEndIndex === "number" && Number.isFinite(raw.unitEndIndex)
        ? Math.round(raw.unitEndIndex)
        : clampedStart;
    const clampedEnd = Math.max(clampedStart, Math.min(maxUnit, rawEnd));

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
      title: title || "Đang tổng hợp đối chiếu…",
      summary,
      keyPoints,
      verbatimQuote,
      unitRange: [clampedStart, clampedEnd],
      tags,
      anchors,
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
  const rowByDepth = new Map<number, number>();

  const nodes: AtlasFlowNode[] = normalizedNodes.map((node, index) => {
    const depth = depthMap.get(node.id) ?? 1;
    const row = rowByDepth.get(depth) ?? 0;
    rowByDepth.set(depth, row + 1);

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
        documentId: workspaceDocument.id,
        kind: node.kind,
        title: node.title,
        summary: node.summary,
        keyPoints: node.keyPoints,
        verbatimExcerpt: node.verbatimQuote
          ? cleanExcerptBoundary(node.verbatimQuote) || undefined
          : undefined,
        depth,
        unitRange: node.unitRange,
        anchors: node.anchors,
        tags: node.tags,
        collapsed: false,
        descendantCount: descendantCounts.get(node.id) ?? 0,
        status: isTailStreaming ? "streaming" : "ready",
      },
    };
  });

  return {
    documentId: workspaceDocument.id,
    version: params.version ?? 1,
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 0.85 },
    updatedAt: params.now ?? Date.now(),
  };
}

/**
 * Computes per-document node/anchor coverage and cross-document semantic edge
 * counts (`supports` / `contrasts` / `references`) for a Cross-Atlas graph.
 */
export function summarizeCrossAtlasCoverage(
  graph: AtlasGraphRecord,
  sources: readonly (
    | CrossDocumentAnchorSource
    | Pick<AtlasDocument, "id" | "title" | "format">
  )[],
): CrossAtlasCoverageSummary {
  const sourceDocs = sources.map((entry, idx) => {
    const doc = "document" in entry ? entry.document : entry;
    const docKey =
      "docKey" in entry && entry.docKey
        ? entry.docKey.trim().toUpperCase()
        : `DOC_${idx + 1}`;
    return { docKey, doc };
  });

  const entryByDocId = new Map<string, CrossDocumentCoverageEntry>();
  const perDocument: CrossDocumentCoverageEntry[] = sourceDocs.map(
    ({ docKey, doc }) => {
      const entry: CrossDocumentCoverageEntry = {
        docKey,
        documentId: doc.id,
        title: doc.title,
        format: doc.format,
        nodeCount: 0,
        anchorCount: 0,
      };
      entryByDocId.set(doc.id, entry);
      return entry;
    },
  );

  const nodeDocIds = new Map<string, Set<string>>();
  let sharedOrUnassignedNodeCount = 0;

  for (const node of graph.nodes) {
    const ownedDocs = new Set<string>();
    for (const anchor of node.data.anchors) {
      if (!anchor.documentId) continue;
      const entry = entryByDocId.get(anchor.documentId);
      if (entry) {
        entry.anchorCount += 1;
        ownedDocs.add(anchor.documentId);
      }
    }

    if (ownedDocs.size === 0) {
      sharedOrUnassignedNodeCount += 1;
    } else {
      for (const docId of ownedDocs) {
        const entry = entryByDocId.get(docId);
        if (entry) entry.nodeCount += 1;
      }
    }
    nodeDocIds.set(node.id, ownedDocs);
  }

  const crossDocumentEdgeCounts = {
    total: 0,
    supports: 0,
    contrasts: 0,
    references: 0,
  };
  const crossDocumentEdgeIds: string[] = [];
  const crossLinkedNodeSet = new Set<string>();

  for (const edge of graph.edges) {
    const relation = edge.data?.relation ?? "hierarchy";
    if (relation === "hierarchy") continue;

    const srcDocs = nodeDocIds.get(edge.source);
    const tgtDocs = nodeDocIds.get(edge.target);
    if (!srcDocs || !tgtDocs || srcDocs.size === 0 || tgtDocs.size === 0) {
      continue;
    }

    let crossesDocuments = false;
    for (const sDoc of srcDocs) {
      for (const tDoc of tgtDocs) {
        if (sDoc !== tDoc) {
          crossesDocuments = true;
          break;
        }
      }
      if (crossesDocuments) break;
    }

    if (!crossesDocuments) continue;

    crossDocumentEdgeCounts.total += 1;
    if (relation === "supports") crossDocumentEdgeCounts.supports += 1;
    else if (relation === "contrasts") crossDocumentEdgeCounts.contrasts += 1;
    else if (relation === "references") crossDocumentEdgeCounts.references += 1;

    crossDocumentEdgeIds.push(edge.id);
    crossLinkedNodeSet.add(edge.source);
    crossLinkedNodeSet.add(edge.target);
  }

  return {
    totalNodes: graph.nodes.length,
    sharedOrUnassignedNodeCount,
    perDocument,
    crossDocumentEdgeCounts,
    crossDocumentEdgeIds,
    crossLinkedNodeIds: Array.from(crossLinkedNodeSet),
  };
}

/**
 * Formats a Cross-Atlas anchor citation tag such as `[Tên file · p. 04]` or
 * `[Slide Deck · sl. 02]` for export formats (`.svg`, `.png`, `.md`, `.canvas`, `.csv`).
 */
export function formatCrossAnchorCitationBracket(
  anchor: SourceAnchor,
  options?: { maxTitleLen?: number },
): string {
  const unitTag =
    anchor.unitKind === "pptx-slide"
      ? `sl. ${String(anchor.unitIndex).padStart(2, "0")}`
      : `p. ${String(anchor.unitIndex).padStart(2, "0")}`;

  const rawTitle = anchor.documentTitle?.trim();
  if (!rawTitle) {
    return `[${unitTag}]`;
  }

  const label =
    options?.maxTitleLen !== undefined
      ? formatShortDocumentLabel(rawTitle, options.maxTitleLen)
      : rawTitle;
  return `[${label} · ${unitTag}]`;
}

/**
 * Returns formatted Cross-Atlas citation labels for a node when at least one
 * anchor carries `documentTitle` (returns `null` for single-doc graphs so
 * legacy v1.0–v1.4 export formatting stays 100% unchanged).
 */
export function formatCrossNodeCitations(
  node: AtlasFlowNode,
  options?: { maxTitleLen?: number; separator?: string; maxCount?: number },
): string | null {
  const attributedAnchors = node.data.anchors.filter(
    (a) => Boolean(a.documentTitle && a.documentTitle.trim().length > 0),
  );
  if (attributedAnchors.length === 0) return null;

  const seen = new Set<string>();
  const labels: string[] = [];
  for (const anchor of attributedAnchors) {
    const label = formatCrossAnchorCitationBracket(anchor, {
      maxTitleLen: options?.maxTitleLen,
    });
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
    if (options?.maxCount && labels.length >= options.maxCount) break;
  }

  return labels.join(options?.separator ?? " ");
}
