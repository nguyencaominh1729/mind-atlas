"use client";

import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  GitCompareArrows,
  Pencil,
  Quote,
  RotateCcw,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  formatMobileAnchorChip,
  MOBILE_KIND_STYLE,
  MOBILE_RELATION_META,
} from "@/components/mobile/mobile-ui-meta";
import { cleanExcerptBoundary } from "@/lib/ai/excerpt-quality";
import {
  buildCrossEdgeEvidenceComparison,
  getNodeVerificationSummary,
  REVIEW_STATUS_META,
  summarizeGraphReviewStatus,
  VERIFICATION_TIER_META,
} from "@/lib/ai/verification";
import {
  buildMobileReviewQueue,
  type MobileReviewFilter,
} from "@/lib/ui/mobile-navigation";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasFlowNode,
  DocumentFormat,
  NodeReviewStatus,
  SourceAnchor,
} from "@/types/atlas";

interface MobileReviewDeckProps {
  focusedNodeId?: string | null;
  onOpenSource: (params: {
    node: AtlasFlowNode;
    documentId?: string | null;
    unitIndex: number;
    anchor?: SourceAnchor | null;
  }) => void;
  onOpenNodeDetail: (nodeId: string, options?: { openEditor?: boolean }) => void;
}

const REVIEW_FILTER_OPTIONS: ReadonlyArray<{
  value: MobileReviewFilter;
  label: string;
}> = [
  { value: "unreviewed", label: "Chưa duyệt" },
  { value: "attention", label: "Cần xem lại" },
  { value: "verified", label: "Đã duyệt" },
  { value: "all", label: "Tất cả" },
];

export function MobileReviewDeck({
  focusedNodeId,
  onOpenSource,
  onOpenNodeDetail,
}: MobileReviewDeckProps) {
  const graph = useAtlasStore((s) => s.graph);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const duplicateWarningsByNodeId = useAtlasStore(
    (s) => s.duplicateWarningsByNodeId,
  );
  const setNodeReviewStatus = useAtlasStore((s) => s.setNodeReviewStatus);

  const [filter, setFilter] = useState<MobileReviewFilter>("unreviewed");
  const [subMode, setSubMode] = useState<"nodes" | "cross">("nodes");
  const [cursorIndex, setCursorIndex] = useState(0);
  const [lastDecision, setLastDecision] = useState<{
    nodeId: string;
    nodeTitle: string;
    previousStatus: NodeReviewStatus;
    appliedStatus: NodeReviewStatus;
  } | null>(null);

  const isCrossWorkspace = activeDocument?.workspaceKind === "cross";
  const format: DocumentFormat = activeDocument?.format ?? "pdf";

  const stats = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    return summarizeGraphReviewStatus(nodes);
  }, [graph]);

  const queue = useMemo(
    () => buildMobileReviewQueue(graph, filter, duplicateWarningsByNodeId),
    [graph, filter, duplicateWarningsByNodeId],
  );

  // Respect returned focus node if present in current queue, otherwise clamp cursor
  const effectiveIndex = useMemo(() => {
    if (queue.length === 0) return 0;
    if (focusedNodeId) {
      const matched = queue.findIndex((n) => n.id === focusedNodeId);
      if (matched >= 0) return matched;
    }
    return Math.max(0, Math.min(cursorIndex, queue.length - 1));
  }, [queue, cursorIndex, focusedNodeId]);

  const currentNode = queue[effectiveIndex] ?? null;

  const crossComparisons = useMemo(() => {
    if (!graph || !isCrossWorkspace) return [];
    const results = [];
    for (const edge of graph.edges) {
      const rel = edge.data?.relation ?? "hierarchy";
      if (rel !== "supports" && rel !== "contrasts" && rel !== "references") {
        continue;
      }
      const comp = buildCrossEdgeEvidenceComparison({
        edge,
        nodes: graph.nodes,
        sourceDocuments: crossSourceDocuments,
        activeDocument,
      });
      if (comp && comp.isCrossDocument) {
        results.push(comp);
      }
    }
    return results;
  }, [graph, isCrossWorkspace, crossSourceDocuments, activeDocument]);

  const verifiedPct =
    stats.total > 0 ? Math.round((stats.verified / stats.total) * 100) : 0;

  if (!graph || graph.nodes.length === 0) {
    return (
      <div
        data-testid="mobile-review-empty"
        className="flex min-h-0 flex-1 items-center justify-center p-5"
      >
        <div className="w-full max-w-sm rounded-[16px] border border-border-default bg-surface-card p-6 text-center">
          <CheckCircle2
            className="mx-auto h-8 w-8 text-accent-amber"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 font-editorial text-[19px] font-medium text-text-primary">
            Chưa có thẻ nào để kiểm duyệt
          </h2>
          <p className="mt-1.5 text-[15px] leading-[1.55] text-text-secondary">
            Hãy tạo bản đồ tri thức ở tab Bản đồ trước, sau đó kiểm chứng nhanh từng trích dẫn tại đây.
          </p>
        </div>
      </div>
    );
  }

  const handleReviewDecision = (targetStatus: NodeReviewStatus) => {
    if (!currentNode) return;
    const prevStatus: NodeReviewStatus =
      currentNode.data.reviewStatus ?? "unreviewed";
    const ok = setNodeReviewStatus(currentNode.id, targetStatus);
    if (!ok) return;

    setLastDecision({
      nodeId: currentNode.id,
      nodeTitle: currentNode.data.title,
      previousStatus: prevStatus,
      appliedStatus: targetStatus,
    });

    // If staying in "all" filter, step forward cleanly; if node leaves the filtered queue, index naturally points to next item.
    if (filter === "all") {
      setCursorIndex((prev) =>
        queue.length > 1 ? (prev + 1) % queue.length : 0,
      );
    } else if (effectiveIndex >= queue.length - 1) {
      setCursorIndex(0);
    }
  };

  const handleUndoLastDecision = () => {
    if (!lastDecision) return;
    setNodeReviewStatus(lastDecision.nodeId, lastDecision.previousStatus);
    setLastDecision(null);
  };

  return (
    <div
      data-testid="mobile-review-deck"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-void"
    >
      {/* Top Progress Strip + Filter Pills */}
      <div className="shrink-0 space-y-2.5 border-b border-border-hairline bg-surface-base px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="mobile-review-progress-text"
            className="font-mono text-[12px] font-medium tabular-nums text-text-primary"
          >
            Đã kiểm chứng: {stats.verified} / {stats.total} nút
          </span>
          <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
            {verifiedPct}%
          </span>
        </div>

        <progress
          max={Math.max(1, stats.total)}
          value={stats.verified}
          aria-label="Tiến độ kiểm chứng thẻ tri thức"
          className="studio-progress block w-full"
        />

        {isCrossWorkspace ? (
          <div
            role="tablist"
            aria-label="Chế độ kiểm duyệt Cross-Atlas"
            className="grid grid-cols-2 gap-1.5 rounded-[10px] border border-border-default bg-surface-elevated p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subMode === "nodes"}
              onClick={() => setSubMode("nodes")}
              className={`min-h-[38px] rounded-[8px] px-2 text-[13px] font-medium transition-colors ${
                subMode === "nodes"
                  ? "bg-accent-amber-soft text-accent-amber-text"
                  : "text-text-secondary"
              }`}
            >
              Duyệt nút ({stats.total})
            </button>
            <button
              type="button"
              role="tab"
              data-testid="mobile-review-cross-tab"
              aria-selected={subMode === "cross"}
              onClick={() => setSubMode("cross")}
              className={`min-h-[38px] rounded-[8px] px-2 text-[13px] font-medium transition-colors ${
                subMode === "cross"
                  ? "bg-accent-amber-soft text-accent-amber-text"
                  : "text-text-secondary"
              }`}
            >
              Đối chiếu 2 nguồn ({crossComparisons.length})
            </button>
          </div>
        ) : null}

        {subMode === "nodes" ? (
          <div className="mobile-scroll-rail flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {REVIEW_FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`mobile-review-filter-${opt.value}`}
                  aria-pressed={active}
                  onClick={() => {
                    setFilter(opt.value);
                    setCursorIndex(0);
                  }}
                  className={`inline-flex min-h-[36px] shrink-0 items-center rounded-full border px-3 text-[13px] font-medium transition-colors ${
                    active
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                      : "border-border-default bg-surface-card text-text-secondary"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Cross-Atlas 2-Source Vertical Comparison List */}
      {isCrossWorkspace && subMode === "cross" ? (
        <div
          data-testid="mobile-review-cross-list"
          className="atlas-micro-scroll min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain touch-pan-y p-3.5"
        >
          {crossComparisons.length === 0 ? (
            <div className="rounded-[16px] border border-border-hairline bg-surface-card p-5 text-center text-[15px] leading-[1.55] text-text-secondary">
              Chưa phát hiện cặp cạnh đối chiếu xuyên nguồn nào trong bản đồ hiện tại.
            </div>
          ) : (
            crossComparisons.map((comp) => {
              const relMeta = MOBILE_RELATION_META[comp.relation];
              return (
                <article
                  key={comp.edgeId}
                  className="overflow-hidden rounded-[16px] border border-border-default bg-surface-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
                      <GitCompareArrows
                        className="h-3.5 w-3.5"
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                      Đối chiếu 2 nguồn
                    </span>
                    <span
                      className={`rounded-[6px] border px-2 py-0.5 text-[12px] font-semibold ${relMeta.badgeClass}`}
                    >
                      {comp.relationLabel}
                    </span>
                  </div>

                  {comp.insufficientEvidenceNote ? (
                    <div className="flex items-start gap-2 border-b border-border-hairline bg-accent-amber-soft px-3.5 py-2 text-[12.5px] leading-[1.45] text-accent-amber-text">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                      <span>{comp.insufficientEvidenceNote}</span>
                    </div>
                  ) : null}

                  <div className="divide-y divide-border-hairline">
                    {[
                      { label: "Nguồn A", side: comp.sideA },
                      { label: "Nguồn B", side: comp.sideB },
                    ].map(({ label, side }) => {
                      const tierMeta = VERIFICATION_TIER_META[side.verificationTier];
                      const sideNode = graph.nodes.find(
                        (n) => n.id === side.nodeId,
                      );
                      return (
                        <div key={label} className="space-y-2 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-[11px] font-medium text-text-tertiary">
                              {label} · {side.documentTitle}
                            </span>
                            <span
                              className={`rounded-[5px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${tierMeta.badgeClass}`}
                            >
                              {side.verificationLabel}
                            </span>
                          </div>
                          <h3 className="font-editorial text-[18px] font-medium leading-[1.3] text-text-primary">
                            {side.nodeTitle}
                          </h3>
                          {side.excerpt ? (
                            <blockquote className="rounded-r-[8px] border-l-2 border-accent-amber bg-surface-base py-2 pr-2.5 pl-3 font-editorial text-[14.5px] italic leading-[1.55] text-text-primary">
                              “{side.excerpt}”
                            </blockquote>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              if (!sideNode) return;
                              onOpenSource({
                                node: sideNode,
                                documentId: side.documentId,
                                unitIndex: side.unitIndex,
                                anchor: side.anchor,
                              });
                            }}
                            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-border-accent bg-accent-amber-soft px-3 text-[13.5px] font-medium text-accent-amber-text"
                          >
                            <BookOpen className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                            <span>
                              Mở {label} ({side.unitLabel})
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })
          )}
        </div>
      ) : (
        /* Focused One-Handed Review Deck */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {lastDecision ? (
            <div
              data-testid="mobile-review-undo-bar"
              className="flex shrink-0 items-center justify-between gap-2 border-b border-border-accent bg-accent-amber-soft px-3.5 py-1.5"
            >
              <span className="truncate text-[13px] text-accent-amber-text">
                Đã gắn{" "}
                <strong>
                  {REVIEW_STATUS_META[lastDecision.appliedStatus].label}
                </strong>{" "}
                cho “{lastDecision.nodeTitle}”
              </span>
              <button
                type="button"
                data-testid="mobile-review-undo-btn"
                onClick={handleUndoLastDecision}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[8px] border border-border-accent bg-surface-card px-2.5 text-[12.5px] font-semibold text-accent-amber-text"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                <span>Hoàn tác</span>
              </button>
            </div>
          ) : null}

          {!currentNode ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-5">
              <div className="w-full max-w-sm rounded-[16px] border border-border-hairline bg-surface-card p-6 text-center">
                <CheckCircle2
                  className="mx-auto h-9 w-9 text-status-success"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h2 className="mt-3 font-editorial text-[19px] font-medium text-text-primary">
                  {filter === "unreviewed"
                    ? "Đã duyệt hết các thẻ!"
                    : "Không có thẻ nào khớp bộ lọc này"}
                </h2>
                <p className="mt-1.5 text-[15px] leading-[1.55] text-text-secondary">
                  Chuyển sang bộ lọc khác để xem lại các thẻ đã kiểm chứng hoặc cần chỉnh sửa.
                </p>
                {filter !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter("all");
                      setCursorIndex(0);
                    }}
                    className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-[12px] border border-border-default bg-surface-elevated px-4 text-[14px] font-medium text-text-primary"
                  >
                    Xem tất cả ({stats.total})
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              {/* Scrollable Focused Card */}
              <div className="atlas-micro-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-3.5">
                {(() => {
                  const kindStyle =
                    MOBILE_KIND_STYLE[currentNode.data.kind] ??
                    MOBILE_KIND_STYLE.concept;
                  const verification = getNodeVerificationSummary(
                    currentNode.data,
                  );
                  const primaryAnchor =
                    verification.primaryAnchor ??
                    currentNode.data.anchors[0] ??
                    null;
                  const unitChip = formatMobileAnchorChip(
                    primaryAnchor,
                    format,
                    currentNode.data.unitRange,
                  );
                  const matchPct =
                    verification.matchScore !== null
                      ? Math.round(verification.matchScore * 100)
                      : null;
                  const rawExcerpt =
                    currentNode.data.verbatimExcerpt ||
                    primaryAnchor?.quote ||
                    "";
                  const cleanedExcerpt = rawExcerpt
                    ? cleanExcerptBoundary(rawExcerpt, 340)
                    : "";
                  const currentStatus: NodeReviewStatus =
                    currentNode.data.reviewStatus ?? "unreviewed";
                  const statusMeta = REVIEW_STATUS_META[currentStatus];

                  return (
                    <article
                      data-testid="mobile-review-active-card"
                      data-node-id={currentNode.id}
                      className="space-y-3.5 rounded-[16px] border border-border-default bg-surface-card p-4 shadow-[var(--shadow-elevated)]"
                    >
                      {/* Top Meta + Card Index */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${kindStyle.dotClass}`}
                            aria-hidden="true"
                          />
                          <span
                            className={`font-mono text-[11px] font-medium uppercase tracking-[0.07em] ${kindStyle.textClass}`}
                          >
                            {kindStyle.label}
                          </span>
                          <span
                            className={`rounded-[5px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>
                        <span className="font-mono text-[11.5px] tabular-nums text-text-tertiary">
                          {effectiveIndex + 1} / {queue.length}
                        </span>
                      </div>

                      <h2 className="font-editorial text-[20px] font-medium leading-[1.3] text-text-primary">
                        {currentNode.data.title}
                      </h2>

                      {currentNode.data.summary ? (
                        <p className="text-[15px] leading-[1.55] text-text-secondary">
                          {currentNode.data.summary}
                        </p>
                      ) : null}

                      {/* Bằng chứng nguồn */}
                      <div className="space-y-2.5 rounded-[14px] border border-border-hairline bg-surface-base p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                            <Quote
                              className="h-3 w-3 text-accent-amber"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            Bằng chứng nguồn
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-[5px] border px-2 py-0.5 font-mono text-[10.5px] font-medium ${verification.meta.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${verification.meta.dotClass}`}
                              aria-hidden="true"
                            />
                            <span>{verification.displayLabel}</span>
                            {matchPct !== null ? (
                              <span className="tabular-nums">{matchPct}%</span>
                            ) : null}
                          </span>
                        </div>

                        {cleanedExcerpt ? (
                          <blockquote className="rounded-r-[8px] border-l-2 border-accent-amber bg-surface-card py-2 pr-2.5 pl-3 font-editorial text-[14.5px] italic leading-[1.6] text-text-primary">
                            “{cleanedExcerpt}”
                          </blockquote>
                        ) : (
                          <p className="text-[14px] leading-[1.5] text-text-tertiary">
                            Chưa có câu trích trực tiếp — hãy mở trang gốc để đối chiếu.
                          </p>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-0.5">
                          <button
                            type="button"
                            data-testid="mobile-review-open-source-btn"
                            onClick={() =>
                              onOpenSource({
                                node: currentNode,
                                documentId:
                                  primaryAnchor?.documentId ??
                                  currentNode.data.documentId,
                                unitIndex:
                                  primaryAnchor?.unitIndex ??
                                  currentNode.data.unitRange[0],
                                anchor: primaryAnchor,
                              })
                            }
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-border-accent bg-accent-amber-soft px-3 text-[13.5px] font-medium text-accent-amber-text"
                          >
                            <Crosshair
                              className="h-4 w-4 shrink-0"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              Mở đoạn gốc ({unitChip})
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onOpenNodeDetail(currentNode.id, {
                                openEditor: true,
                              })
                            }
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-border-default bg-surface-card px-3 text-[13.5px] font-medium text-text-primary"
                          >
                            <Pencil
                              className="h-3.5 w-3.5 shrink-0"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span>Chi tiết &amp; Sửa</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })()}
              </div>

              {/* Sticky Thumb-Friendly 3-Button Action Deck + Prev/Next */}
              <div className="shrink-0 space-y-2 border-t border-border-hairline bg-surface-base px-3.5 py-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    data-testid="mobile-review-btn-verified"
                    onClick={() => handleReviewDecision("verified")}
                    className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[12px] border border-status-success/60 bg-status-success/15 px-2 text-[14px] font-semibold text-status-success active:scale-[0.98]"
                  >
                    <Check className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>Chính xác</span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-review-btn-needs_edit"
                    onClick={() => handleReviewDecision("needs_edit")}
                    className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[12px] border border-border-accent bg-accent-amber-soft px-2 text-[14px] font-semibold text-accent-amber-text active:scale-[0.98]"
                  >
                    <Pencil className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                    <span>Cần sửa</span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-review-btn-unsupported"
                    onClick={() => handleReviewDecision("unsupported")}
                    className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[12px] border border-status-danger/60 bg-status-danger/15 px-2 text-[13.5px] font-semibold text-status-danger active:scale-[0.98]"
                  >
                    <X className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span className="truncate">Thiếu căn cứ</span>
                  </button>
                </div>

                {queue.length > 1 ? (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-testid="mobile-review-prev-btn"
                      onClick={() =>
                        setCursorIndex(
                          (effectiveIndex - 1 + queue.length) % queue.length,
                        )
                      }
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-border-default bg-surface-card px-3 text-[13.5px] font-medium text-text-secondary"
                    >
                      <ChevronLeft className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                      <span>Thẻ trước</span>
                    </button>

                    <span className="font-mono text-[11.5px] tabular-nums text-text-tertiary">
                      {effectiveIndex + 1} / {queue.length}
                    </span>

                    <button
                      type="button"
                      data-testid="mobile-review-next-btn"
                      onClick={() =>
                        setCursorIndex((effectiveIndex + 1) % queue.length)
                      }
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-border-default bg-surface-card px-3 text-[13.5px] font-medium text-text-secondary"
                    >
                      <span>Thẻ sau</span>
                      <ChevronRight className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
