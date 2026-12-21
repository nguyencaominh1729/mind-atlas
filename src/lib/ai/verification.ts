import { getCrossDocumentAccent } from "@/lib/ai/cross-atlas";
import {
  cleanExcerptBoundary,
  type DuplicateDetectionResult,
} from "@/lib/ai/excerpt-quality";
import type {
  AnchorVerificationTier,
  AtlasDocument,
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasNodeData,
  AtlasNodeKind,
  DocumentFormat,
  NodeReviewStatus,
  NormalizedRect,
  SourceAnchor,
} from "@/types/atlas";

export const EXACT_MATCH_THRESHOLD = 0.9;

export interface AnchorVerificationContext {
  unitRange?: [number, number];
  nodeKind?: AtlasNodeKind;
  verbatimExcerpt?: string;
}

export interface VerificationTierVisualMeta {
  tier: AnchorVerificationTier;
  label: string;
  rangeLabel: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
  dotClass: string;
}

export const VERIFICATION_TIER_META: Record<
  AnchorVerificationTier,
  VerificationTierVisualMeta
> = {
  exact: {
    tier: "exact",
    label: "Khớp chính xác",
    rangeLabel: "Khớp chính xác",
    shortLabel: "Chính xác",
    description:
      "Định vị đúng đoạn văn bản gốc với tọa độ 0..1 và độ khớp trích dẫn cao.",
    badgeClass:
      "border-status-success/55 bg-status-success/10 text-status-success",
    dotClass: "bg-status-success",
  },
  approximate: {
    tier: "approximate",
    label: "Gần đúng",
    rangeLabel: "Gần đúng",
    shortLabel: "Gần đúng",
    description:
      "Đã định vị tọa độ 0..1 trên trang gốc nhưng khớp mờ hoặc có sai khác nhỏ về dấu/ngắt dòng.",
    badgeClass:
      "border-border-accent bg-accent-amber-soft text-accent-amber-text",
    dotClass: "bg-accent-amber",
  },
  page: {
    tier: "page",
    label: "Cấp trang",
    rangeLabel: "Cấp trang / Phạm vi",
    shortLabel: "Cấp trang",
    description:
      "Chỉ xác định được số trang/slide hoặc phạm vi rộng, chưa định vị tới từng đoạn văn cụ thể.",
    badgeClass:
      "border-border-default bg-surface-subtle text-text-secondary",
    dotClass: "bg-text-tertiary",
  },
  inferred: {
    tier: "inferred",
    label: "AI suy luận",
    rangeLabel: "AI suy luận",
    shortLabel: "AI suy luận",
    description:
      "Nút tổng hợp khái niệm hoặc câu hỏi từ nhiều ý, không gắn với một đoạn trích nguyên văn trực tiếp.",
    badgeClass:
      "border-status-streaming/55 bg-status-streaming/10 text-status-streaming",
    dotClass: "bg-status-streaming",
  },
  unverified: {
    tier: "unverified",
    label: "Chưa xác minh",
    rangeLabel: "Chưa xác minh",
    shortLabel: "Chưa xác minh",
    description:
      "Chưa khớp được trích dẫn này với văn bản gốc trên tài liệu nguồn — cần người dùng kiểm tra lại.",
    badgeClass:
      "border-status-danger/55 bg-status-danger/10 text-status-danger",
    dotClass: "bg-status-danger",
  },
};

export interface ReviewStatusVisualMeta {
  status: NodeReviewStatus;
  label: string;
  shortLabel: string;
  badgeClass: string;
  activeButtonClass: string;
}

export const REVIEW_STATUS_META: Record<
  NodeReviewStatus,
  ReviewStatusVisualMeta
> = {
  unreviewed: {
    status: "unreviewed",
    label: "Chưa duyệt",
    shortLabel: "Chưa duyệt",
    badgeClass:
      "border-border-hairline bg-surface-base text-text-tertiary",
    activeButtonClass:
      "border-border-default bg-surface-subtle text-text-primary",
  },
  verified: {
    status: "verified",
    label: "Chính xác",
    shortLabel: "Chính xác",
    badgeClass:
      "border-status-success/55 bg-status-success/10 text-status-success",
    activeButtonClass:
      "border-status-success/60 bg-status-success/15 text-status-success",
  },
  needs_edit: {
    status: "needs_edit",
    label: "Cần sửa",
    shortLabel: "Cần sửa",
    badgeClass:
      "border-border-accent bg-accent-amber-soft text-accent-amber-text",
    activeButtonClass:
      "border-border-accent bg-accent-amber-soft text-accent-amber-text",
  },
  unsupported: {
    status: "unsupported",
    label: "Thiếu căn cứ",
    shortLabel: "Thiếu căn cứ",
    badgeClass:
      "border-status-danger/55 bg-status-danger/10 text-status-danger",
    activeButtonClass:
      "border-status-danger/60 bg-status-danger/15 text-status-danger",
  },
  duplicate: {
    status: "duplicate",
    label: "Trùng lặp",
    shortLabel: "Trùng lặp",
    badgeClass:
      "border-accent-terracotta/55 bg-accent-terracotta/10 text-accent-terracotta",
    activeButtonClass:
      "border-accent-terracotta/60 bg-accent-terracotta/15 text-accent-terracotta",
  },
};

export const REVIEW_ACTION_STATUSES: readonly Exclude<
  NodeReviewStatus,
  "unreviewed"
>[] = ["verified", "needs_edit", "unsupported", "duplicate"];

function isValidHighlightRect(rect: NormalizedRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.w) &&
    Number.isFinite(rect.h) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

function isFullPagePlaceholderRect(rects: readonly NormalizedRect[]): boolean {
  return (
    rects.length === 1 &&
    rects[0].w >= 0.95 &&
    rects[0].h >= 0.95
  );
}

/**
 * Returns `true` when `unitRange` spans multiple pages/slides (e.g. `p. 5–15` or `sl. 01–06`)
 * rather than pinpointing a single page/slide.
 */
export function isWideUnitRange(
  unitRange?: readonly [number, number] | null,
): boolean {
  if (!unitRange) return false;
  const [start, end] = unitRange;
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 1 &&
    end > start
  );
}

/**
 * Truthfully classifies a citation anchor (or node provenance context) into one
 * of the 5 verification tiers from real alignment signals (`rects`, `confidence` /
 * `matchScore`, `quote`, `unitIndex`, `unitRange`, `nodeKind`).
 *
 * Never trusts an unverified label if the underlying geometry/score contradicts it.
 */
export function classifyAnchorVerification(
  anchor: SourceAnchor | null | undefined,
  context?: AnchorVerificationContext,
): AnchorVerificationTier {
  if (anchor) {
    const validRects = anchor.rects.filter(isValidHighlightRect);
    const fullPageBox = isFullPagePlaceholderRect(validRects);
    const rawScore =
      typeof anchor.matchScore === "number" && Number.isFinite(anchor.matchScore)
        ? anchor.matchScore
        : anchor.confidence;
    const score = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(1, rawScore))
      : 0;
    const quote = anchor.quote.trim();
    const hasValidUnit =
      Number.isInteger(anchor.unitIndex) && anchor.unitIndex >= 1;

    // 1) Exact paragraph match: real non-fullpage 0..1 bbox + high alignment score + clear snippet
    if (
      validRects.length > 0 &&
      !fullPageBox &&
      score >= EXACT_MATCH_THRESHOLD &&
      quote.length >= 4
    ) {
      return "exact";
    }

    // 2) Approximate paragraph match: real 0..1 bbox with lower/fuzzy similarity
    if (validRects.length > 0 && !fullPageBox && score > 0) {
      return "approximate";
    }

    // 3) No paragraph-level bbox (or full-page placeholder):
    //    If a verbatim quote was claimed yet failed to align (score === 0), mark unverified.
    if (quote.length >= 4 && score <= 0) {
      return "unverified";
    }

    // Explicitly inferred anchor with no verbatim quote and no bbox
    if (
      anchor.verificationTier === "inferred" &&
      quote.length === 0 &&
      validRects.length === 0
    ) {
      return "inferred";
    }

    // Valid page/slide reference (or full-page box) without paragraph-level alignment
    if (hasValidUnit && (score > 0 || quote.length === 0)) {
      return "page";
    }

    return "unverified";
  }

  // No SourceAnchor present — evaluate from node context
  if (!context) {
    return "unverified";
  }

  const claimedQuote = context.verbatimExcerpt?.trim() ?? "";
  // AI emitted a verbatim excerpt that failed local anchor alignment -> unverified
  if (claimedQuote.length >= 4) {
    return "unverified";
  }

  const hasValidRange =
    Boolean(context.unitRange) &&
    Number.isFinite(context.unitRange?.[0]) &&
    (context.unitRange?.[0] ?? 0) >= 1;

  // Synthesis nodes (concept / question / root) without direct verbatim quote -> AI inferred
  if (
    context.nodeKind === "concept" ||
    context.nodeKind === "question" ||
    context.nodeKind === "root"
  ) {
    return "inferred";
  }

  // Page/range-level node (e.g. section covering p. 5–15) without paragraph quote
  if (hasValidRange) {
    return "page";
  }

  return "unverified";
}

export interface NodeVerificationSummary {
  tier: AnchorVerificationTier;
  primaryAnchor: SourceAnchor | null;
  matchScore: number | null;
  isWideRange: boolean;
  displayLabel: string;
  meta: VerificationTierVisualMeta;
}

/**
 * Computes the overall citation verification summary for a node card, choosing
 * the highest-confidence real anchor (if any) and detecting wide page ranges.
 */
export function getNodeVerificationSummary(
  data: Pick<
    AtlasNodeData,
    "anchors" | "unitRange" | "kind" | "verbatimExcerpt"
  >,
): NodeVerificationSummary {
  let primaryAnchor: SourceAnchor | null = null;
  for (const anchor of data.anchors) {
    if (!primaryAnchor || anchor.confidence > primaryAnchor.confidence) {
      primaryAnchor = anchor;
    }
  }

  const wideRange = isWideUnitRange(data.unitRange);
  const tier = classifyAnchorVerification(primaryAnchor, {
    unitRange: data.unitRange,
    nodeKind: data.kind,
    verbatimExcerpt: data.verbatimExcerpt,
  });

  const meta = VERIFICATION_TIER_META[tier];
  const displayLabel =
    tier === "page" && wideRange ? meta.rangeLabel : meta.label;

  const rawScore = primaryAnchor
    ? (primaryAnchor.matchScore ?? primaryAnchor.confidence)
    : null;
  const matchScore =
    rawScore !== null && Number.isFinite(rawScore) && rawScore > 0
      ? Math.max(0, Math.min(1, rawScore))
      : null;

  return {
    tier,
    primaryAnchor,
    matchScore,
    isWideRange: wideRange,
    displayLabel,
    meta,
  };
}

export interface GraphReviewStats {
  total: number;
  verified: number;
  needsEdit: number;
  unsupported: number;
  duplicate: number;
  unreviewed: number;
  potentialDuplicates: number;
}

export function summarizeGraphReviewStatus(
  nodes: readonly AtlasFlowNode[],
  duplicateReport?: DuplicateDetectionResult | null,
): GraphReviewStats {
  let verified = 0;
  let needsEdit = 0;
  let unsupported = 0;
  let duplicate = 0;
  let unreviewed = 0;

  for (const node of nodes) {
    const status = node.data.reviewStatus ?? "unreviewed";
    switch (status) {
      case "verified":
        verified++;
        break;
      case "needs_edit":
        needsEdit++;
        break;
      case "unsupported":
        unsupported++;
        break;
      case "duplicate":
        duplicate++;
        break;
      default:
        unreviewed++;
        break;
    }
  }

  return {
    total: nodes.length,
    verified,
    needsEdit,
    unsupported,
    duplicate,
    unreviewed,
    potentialDuplicates: duplicateReport?.duplicateNodeIds.length ?? 0,
  };
}

export type CrossEdgeDisplayRelationLabel =
  | "Đồng thuận"
  | "Bổ sung"
  | "Mâu thuẫn"
  | "Liên quan";

export interface CrossEdgeEvidenceSide {
  nodeId: string;
  nodeTitle: string;
  documentId: string | null;
  documentTitle: string;
  docShortTag: string | null;
  accentHex: string | null;
  unitIndex: number;
  unitLabel: string;
  isWideRange: boolean;
  anchor: SourceAnchor | null;
  verificationTier: AnchorVerificationTier;
  verificationLabel: string;
  matchScore: number | null;
  excerpt: string;
  hasDirectEvidence: boolean;
}

export interface CrossEdgeEvidenceComparison {
  edgeId: string;
  relation: Exclude<AtlasEdgeRelation, "hierarchy">;
  relationLabel: CrossEdgeDisplayRelationLabel;
  aiLabel: string | null;
  isCrossDocument: boolean;
  hasSufficientEvidence: boolean;
  insufficientEvidenceNote: string | null;
  sideA: CrossEdgeEvidenceSide;
  sideB: CrossEdgeEvidenceSide;
}

export function resolveCrossEdgeRelationLabel(
  relation: Exclude<AtlasEdgeRelation, "hierarchy">,
  rawLabel?: string | null,
): CrossEdgeDisplayRelationLabel {
  const normalized = (rawLabel ?? "").trim().toLocaleLowerCase("vi");
  if (relation === "contrasts") {
    return "Mâu thuẫn";
  }
  if (
    normalized.includes("bổ sung") ||
    normalized.includes("bo sung") ||
    normalized.includes("mở rộng") ||
    normalized.includes("mo rong") ||
    normalized.includes("extend") ||
    normalized.includes("complement")
  ) {
    return "Bổ sung";
  }
  if (relation === "supports") {
    return "Đồng thuận";
  }
  return "Liên quan";
}

function formatUnitSpanLabel(
  format: DocumentFormat,
  unitRange: readonly [number, number],
  anchor: SourceAnchor | null,
): string {
  if (anchor) {
    return anchor.unitKind === "pptx-slide"
      ? `sl. ${String(anchor.unitIndex).padStart(2, "0")}`
      : `p. ${anchor.unitIndex}`;
  }
  const [start, end] = unitRange;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `sl. ${a}` : `sl. ${a}–${b}`;
  }
  return start === end ? `p. ${start}` : `p. ${start}–${end}`;
}

function buildEvidenceSide(
  node: AtlasFlowNode,
  sourceDocuments: readonly AtlasDocument[],
  fallbackDocument?: AtlasDocument | null,
): CrossEdgeEvidenceSide {
  const summary = getNodeVerificationSummary(node.data);
  const anchor = summary.primaryAnchor;
  const resolvedDocId = anchor?.documentId ?? node.data.documentId ?? null;
  const docIdx = resolvedDocId
    ? sourceDocuments.findIndex((d) => d.id === resolvedDocId)
    : -1;
  const matchedDoc = docIdx >= 0 ? sourceDocuments[docIdx] : fallbackDocument;
  const accent = docIdx >= 0 ? getCrossDocumentAccent(docIdx) : null;
  const format: DocumentFormat =
    anchor?.unitKind === "pptx-slide"
      ? "pptx"
      : anchor?.unitKind === "pdf-page"
        ? "pdf"
        : (matchedDoc?.format ?? "pdf");

  const documentTitle =
    anchor?.documentTitle?.trim() ||
    matchedDoc?.fileName ||
    matchedDoc?.title ||
    "Tài liệu nguồn";

  const rawExcerpt =
    anchor?.quote?.trim() || node.data.verbatimExcerpt?.trim() || "";
  const excerpt = rawExcerpt ? cleanExcerptBoundary(rawExcerpt, 240) : "";

  const hasDirectEvidence =
    (summary.tier === "exact" || summary.tier === "approximate") &&
    excerpt.length >= 4;

  return {
    nodeId: node.id,
    nodeTitle: node.data.title,
    documentId: matchedDoc?.id ?? resolvedDocId,
    documentTitle,
    docShortTag: accent?.shortTag ?? null,
    accentHex: accent?.hex ?? null,
    unitIndex: anchor?.unitIndex ?? node.data.unitRange[0],
    unitLabel: formatUnitSpanLabel(format, node.data.unitRange, anchor),
    isWideRange: !anchor && summary.isWideRange,
    anchor,
    verificationTier: summary.tier,
    verificationLabel: summary.displayLabel,
    matchScore: summary.matchScore,
    excerpt,
    hasDirectEvidence,
  };
}

/**
 * Builds a structured 2-way evidence comparison model for any semantic
 * (`supports`, `contrasts`, `references`) edge between two nodes, surfacing
 * source documents, verification badges, cleaned verbatim excerpts, and an
 * honest `"Chưa đủ căn cứ đối chiếu"` notice whenever either side lacks
 * grounded textual evidence.
 */
export function buildCrossEdgeEvidenceComparison(params: {
  edge: AtlasFlowEdge;
  nodes: readonly AtlasFlowNode[];
  sourceDocuments?: readonly AtlasDocument[];
  activeDocument?: AtlasDocument | null;
}): CrossEdgeEvidenceComparison | null {
  const relation = params.edge.data?.relation ?? "hierarchy";
  if (relation === "hierarchy") return null;

  const sourceNode = params.nodes.find((n) => n.id === params.edge.source);
  const targetNode = params.nodes.find((n) => n.id === params.edge.target);
  if (!sourceNode || !targetNode) return null;

  const sources = params.sourceDocuments ?? [];
  const sideA = buildEvidenceSide(sourceNode, sources, params.activeDocument);
  const sideB = buildEvidenceSide(targetNode, sources, params.activeDocument);

  const isCrossDocument = Boolean(
    sideA.documentId && sideB.documentId && sideA.documentId !== sideB.documentId,
  );
  const hasSufficientEvidence =
    sideA.hasDirectEvidence && sideB.hasDirectEvidence;

  let insufficientEvidenceNote: string | null = null;
  if (!hasSufficientEvidence) {
    if (!sideA.hasDirectEvidence && !sideB.hasDirectEvidence) {
      insufficientEvidenceNote =
        "Chưa đủ căn cứ đối chiếu — cả hai phía đều chưa có đoạn trích nguyên văn khớp tọa độ trực tiếp trên tài liệu gốc.";
    } else if (!sideA.hasDirectEvidence) {
      insufficientEvidenceNote =
        "Chưa đủ căn cứ đối chiếu — Nguồn A chưa có đoạn trích nguyên văn khớp trực tiếp trên tài liệu gốc.";
    } else {
      insufficientEvidenceNote =
        "Chưa đủ căn cứ đối chiếu — Nguồn B chưa có đoạn trích nguyên văn khớp trực tiếp trên tài liệu gốc.";
    }
  }

  const aiLabel = params.edge.data?.label?.trim() || null;

  return {
    edgeId: params.edge.id,
    relation,
    relationLabel: resolveCrossEdgeRelationLabel(relation, aiLabel),
    aiLabel,
    isCrossDocument,
    hasSufficientEvidence,
    insufficientEvidenceNote,
    sideA,
    sideB,
  };
}
