"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  GitBranchPlus,
  GitCompareArrows,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Quote,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  formatMobileAnchorChip,
  MOBILE_KIND_STYLE,
  MOBILE_RELATION_META,
} from "@/components/mobile/mobile-ui-meta";
import { cleanExcerptBoundary } from "@/lib/ai/excerpt-quality";
import {
  buildCrossEdgeEvidenceComparison,
  getNodeVerificationSummary,
  REVIEW_ACTION_STATUSES,
  REVIEW_STATUS_META,
  VERIFICATION_TIER_META,
} from "@/lib/ai/verification";
import {
  EDITABLE_NODE_KINDS,
  type AtlasNodeEditPatch,
  type EditableAtlasNodeKind,
} from "@/lib/graph/mutations";
import {
  getNodeNeighborSummary,
  type MobileSheetDetent,
} from "@/lib/ui/mobile-navigation";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasFlowNode,
  AtlasNodeKind,
  DocumentFormat,
  NodeReviewStatus,
  SourceAnchor,
} from "@/types/atlas";

interface MobileNodeDetailSheetProps {
  nodeId: string | null;
  detent: MobileSheetDetent;
  initialEditing?: boolean;
  onDetentChange: (detent: MobileSheetDetent) => void;
  onClose: () => void;
  onSelectNode: (nodeId: string, options?: { openEditor?: boolean }) => void;
  onOpenSource: (params: {
    node: AtlasFlowNode;
    documentId?: string | null;
    unitIndex: number;
    anchor?: SourceAnchor | null;
  }) => void;
}

const EDIT_KIND_OPTIONS: ReadonlyArray<{
  value: EditableAtlasNodeKind;
  label: string;
  dotClass: string;
}> = [
  { value: "section", label: "Phần", dotClass: "bg-accent-stone" },
  { value: "concept", label: "Khái niệm", dotClass: "bg-accent-sand" },
  { value: "evidence", label: "Bằng chứng", dotClass: "bg-accent-sage" },
  { value: "question", label: "Câu hỏi", dotClass: "bg-accent-terracotta" },
];

function isEditableKind(kind: AtlasNodeKind): kind is EditableAtlasNodeKind {
  return (EDITABLE_NODE_KINDS as readonly string[]).includes(kind);
}

interface MobileInlineEditFormProps {
  node: AtlasFlowNode;
  isSoleRoot: boolean;
  onSave: (patch: AtlasNodeEditPatch) => boolean;
  onCancel: () => void;
}

function MobileInlineEditForm({
  node,
  isSoleRoot,
  onSave,
  onCancel,
}: MobileInlineEditFormProps) {
  const titleId = useId();
  const summaryId = useId();
  const keyPointsId = useId();
  const tagsId = useId();

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastCompositionEndAtRef = useRef<number | null>(null);

  const [title, setTitle] = useState(node.data.title);
  const [summary, setSummary] = useState(node.data.summary);
  const [kind, setKind] = useState<EditableAtlasNodeKind>(
    isEditableKind(node.data.kind) ? node.data.kind : "concept",
  );
  const [keyPointsText, setKeyPointsText] = useState(
    node.data.keyPoints.join("\n"),
  );
  const [tagsText, setTagsText] = useState(node.data.tags.join(", "));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [node.id]);

  const submitForm = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Tiêu đề thẻ không được để trống.");
      titleInputRef.current?.focus();
      return;
    }

    const patch: AtlasNodeEditPatch = {
      title: trimmedTitle,
      summary,
      keyPoints: keyPointsText.split(/\r?\n/),
      tags: tagsText.split(","),
      ...(!isSoleRoot && node.data.kind !== "root" ? { kind } : {}),
    };

    const ok = onSave(patch);
    if (!ok) {
      setError("Không thể lưu thay đổi cho thẻ này.");
    }
  };

  const handleSingleLineKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const nativeEvent = event.nativeEvent as KeyboardEvent & {
      keyCode?: number;
    };
    if (nativeEvent.isComposing || nativeEvent.keyCode === 229) {
      return;
    }
    if (
      lastCompositionEndAtRef.current !== null &&
      Math.abs(event.timeStamp - lastCompositionEndAtRef.current) < 50
    ) {
      return;
    }
    submitForm();
  };

  return (
    <form
      data-testid="mobile-node-edit-form"
      onSubmit={(e) => {
        e.preventDefault();
        submitForm();
      }}
      className="space-y-3.5 rounded-[14px] border border-border-accent bg-surface-base p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-accent-amber-text">
          Chỉnh sửa thẻ tri thức
        </span>
        {isSoleRoot || node.data.kind === "root" ? (
          <span className="inline-flex items-center gap-1 rounded-[6px] border border-border-default bg-surface-elevated px-2 py-0.5 font-mono text-[10.5px] text-text-tertiary">
            <Lock className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
            Nút gốc
          </span>
        ) : null}
      </div>

      {!isSoleRoot && node.data.kind !== "root" ? (
        <div className="grid grid-cols-2 gap-2">
          {EDIT_KIND_OPTIONS.map((opt) => {
            const active = kind === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setKind(opt.value)}
                aria-pressed={active}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border px-3 text-[13.5px] font-medium transition-colors ${
                  active
                    ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                    : "border-border-default bg-surface-elevated text-text-secondary"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${opt.dotClass}`}
                  aria-hidden="true"
                />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div>
        <label
          htmlFor={titleId}
          className="mb-1 block text-[13px] font-medium text-text-secondary"
        >
          Tiêu đề
        </label>
        <input
          ref={titleInputRef}
          id={titleId}
          data-testid="mobile-edit-title-input"
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (error) setError(null);
          }}
          onCompositionEnd={(e) => {
            lastCompositionEndAtRef.current = e.timeStamp;
          }}
          onKeyDown={handleSingleLineKeyDown}
          className="min-h-[44px] w-full rounded-[10px] border border-border-default bg-surface-elevated px-3 text-[15px] text-text-primary focus:border-accent-amber"
        />
      </div>

      <div>
        <label
          htmlFor={summaryId}
          className="mb-1 block text-[13px] font-medium text-text-secondary"
        >
          Tóm tắt
        </label>
        <textarea
          id={summaryId}
          data-testid="mobile-edit-summary-input"
          rows={4}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full rounded-[10px] border border-border-default bg-surface-elevated p-3 text-[15px] leading-[1.55] text-text-primary focus:border-accent-amber"
        />
      </div>

      <div>
        <label
          htmlFor={keyPointsId}
          className="mb-1 block text-[13px] font-medium text-text-secondary"
        >
          Ý chính (mỗi dòng 1 ý)
        </label>
        <textarea
          id={keyPointsId}
          rows={3}
          value={keyPointsText}
          onChange={(e) => setKeyPointsText(e.target.value)}
          className="w-full rounded-[10px] border border-border-default bg-surface-elevated p-3 text-[14.5px] leading-[1.5] text-text-primary focus:border-accent-amber"
        />
      </div>

      <div>
        <label
          htmlFor={tagsId}
          className="mb-1 block text-[13px] font-medium text-text-secondary"
        >
          Thẻ gắn nhãn (phân tách bằng dấu phẩy)
        </label>
        <input
          id={tagsId}
          type="text"
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          onCompositionEnd={(e) => {
            lastCompositionEndAtRef.current = e.timeStamp;
          }}
          onKeyDown={handleSingleLineKeyDown}
          className="min-h-[44px] w-full rounded-[10px] border border-border-default bg-surface-elevated px-3 text-[14.5px] text-text-primary focus:border-accent-amber"
        />
      </div>

      {error ? (
        <p role="alert" className="text-[13.5px] font-medium text-status-danger">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-border-default bg-surface-elevated px-3 text-[14px] font-medium text-text-secondary"
        >
          Hủy
        </button>
        <button
          type="submit"
          data-testid="mobile-edit-save-btn"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] bg-accent-amber px-3 text-[14px] font-medium text-text-on-accent"
        >
          <Check className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          <span>Lưu thay đổi</span>
        </button>
      </div>
    </form>
  );
}

export function MobileNodeDetailSheet({
  nodeId,
  detent,
  initialEditing = false,
  onDetentChange,
  onClose,
  onSelectNode,
  onOpenSource,
}: MobileNodeDetailSheetProps) {
  const graph = useAtlasStore((s) => s.graph);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const duplicateWarningsByNodeId = useAtlasStore(
    (s) => s.duplicateWarningsByNodeId,
  );
  const expandingNodeId = useAtlasStore((s) => s.expandingNodeId);
  const isStreamingAny = useAtlasStore(
    (s) => s.synthesisState.status === "streaming",
  );

  const editNode = useAtlasStore((s) => s.editNode);
  const setNodeReviewStatus = useAtlasStore((s) => s.setNodeReviewStatus);
  const expandNode = useAtlasStore((s) => s.expandNode);
  const addManualNode = useAtlasStore((s) => s.addManualNode);
  const deleteNode = useAtlasStore((s) => s.deleteNode);

  const [editingNodeKey, setEditingNodeKey] = useState<string | null>(
    initialEditing && nodeId ? nodeId : null,
  );
  const [expandedEdgeKey, setExpandedEdgeKey] = useState<string | null>(null);
  const [confirmDeleteNodeKey, setConfirmDeleteNodeKey] = useState<string | null>(
    null,
  );

  const dragStartYRef = useRef<number | null>(null);

  const isEditing = Boolean(nodeId && editingNodeKey === nodeId);
  const confirmDelete = Boolean(nodeId && confirmDeleteNodeKey === nodeId);
  const expandedEdgeId =
    nodeId && expandedEdgeKey?.startsWith(`${nodeId}:`)
      ? expandedEdgeKey.slice(nodeId.length + 1)
      : null;

  const node = useMemo(
    () => (nodeId && graph ? graph.nodes.find((n) => n.id === nodeId) ?? null : null),
    [graph, nodeId],
  );

  const neighbors = useMemo(
    () => (node && graph ? getNodeNeighborSummary(graph, node.id) : null),
    [graph, node],
  );

  const isSoleRoot = useMemo(() => {
    if (!node || node.data.kind !== "root" || !graph) return false;
    let count = 0;
    for (const n of graph.nodes) {
      if (n.data.kind === "root") count++;
    }
    return count <= 1;
  }, [graph, node]);

  if (!node || !graph) return null;

  const format: DocumentFormat = activeDocument?.format ?? "pdf";
  const kindStyle = MOBILE_KIND_STYLE[node.data.kind] ?? MOBILE_KIND_STYLE.concept;
  const verification = getNodeVerificationSummary(node.data);
  const primaryAnchor = verification.primaryAnchor ?? node.data.anchors[0] ?? null;
  const matchPercent =
    verification.matchScore !== null
      ? Math.round(verification.matchScore * 100)
      : null;
  const reviewStatus: NodeReviewStatus = node.data.reviewStatus ?? "unreviewed";
  const reviewMeta = REVIEW_STATUS_META[reviewStatus];
  const duplicateWarning = duplicateWarningsByNodeId[node.id];
  const showDuplicateWarning =
    Boolean(duplicateWarning) && reviewStatus !== "verified";

  const rawExcerpt = node.data.verbatimExcerpt || primaryAnchor?.quote || "";
  const cleanedExcerpt = rawExcerpt ? cleanExcerptBoundary(rawExcerpt, 420) : "";
  const unitChipLabel = formatMobileAnchorChip(
    primaryAnchor,
    format,
    node.data.unitRange,
  );
  const isExpandingThisNode = expandingNodeId === node.id;
  const isCrossWorkspace = activeDocument?.workspaceKind === "cross";

  const handleHeaderTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleHeaderTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const startY = dragStartYRef.current;
    dragStartYRef.current = null;
    if (startY === null) return;
    const endY = e.changedTouches[0]?.clientY ?? startY;
    const deltaY = endY - startY;

    if (deltaY < -36 && detent === "peek") {
      onDetentChange("expanded");
    } else if (deltaY > 40 && detent === "expanded") {
      onDetentChange("peek");
    } else if (deltaY > 60 && detent === "peek") {
      onClose();
    }
  };

  const handleOpenPrimarySource = () => {
    onOpenSource({
      node,
      documentId: primaryAnchor?.documentId ?? node.data.documentId,
      unitIndex: primaryAnchor?.unitIndex ?? node.data.unitRange[0],
      anchor: primaryAnchor,
    });
  };

  const handleAddChild = () => {
    const createdId = addManualNode({
      parentId: node.id,
      openEditor: false,
    });
    if (createdId) {
      onDetentChange("expanded");
      onSelectNode(createdId, { openEditor: true });
    }
  };

  const handleDelete = () => {
    if (isSoleRoot) return;
    if (!confirmDelete) {
      setConfirmDeleteNodeKey(node.id);
      return;
    }
    const deleted = deleteNode(node.id);
    if (deleted) {
      setConfirmDeleteNodeKey(null);
      onClose();
    }
  };

  return (
    <div
      data-testid="mobile-node-detail-backdrop"
      className={`fixed inset-0 z-40 flex flex-col justify-end ${
        detent === "expanded"
          ? "bg-[var(--dialog-backdrop)]"
          : "pointer-events-none bg-transparent"
      }`}
      onClick={(e) => {
        if (detent === "expanded" && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal={detent === "expanded"}
        aria-label={`Chi tiết thẻ: ${node.data.title}`}
        data-testid="mobile-node-detail-sheet"
        data-detent={detent}
        className={`pointer-events-auto flex w-full flex-col overflow-hidden rounded-t-[18px] border-t border-border-default bg-surface-overlay shadow-[var(--shadow-overlay)] transition-[height] duration-200 ease-out ${
          detent === "expanded" ? "h-[90dvh]" : "h-[42dvh]"
        }`}
      >
        {/* Sticky Drag Handle & Sheet Header */}
        <div
          data-testid="mobile-detail-sheet-header"
          onTouchStart={handleHeaderTouchStart}
          onTouchEnd={handleHeaderTouchEnd}
          className="sticky top-0 z-10 flex shrink-0 flex-col border-b border-border-hairline bg-surface-base px-3.5 pt-2 pb-2"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="mobile-detail-detent-toggle"
              onClick={() =>
                onDetentChange(detent === "peek" ? "expanded" : "peek")
              }
              aria-label={
                detent === "peek"
                  ? "Mở rộng ngăn kéo chi tiết lên toàn màn hình"
                  : "Thu gọn ngăn kéo chi tiết xuống mức xem nhanh"
              }
              className="flex min-h-[44px] flex-1 items-center gap-2.5 text-left"
            >
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${kindStyle.dotClass}`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="mx-auto mb-1.5 h-1 w-10 rounded-full bg-border-strong sm:mx-0" />
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] ${kindStyle.textClass}`}
                  >
                    {kindStyle.label}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                    · {unitChipLabel}
                  </span>
                  <span className="inline-flex items-center gap-0.5 rounded-[5px] border border-border-hairline bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                    {detent === "peek" ? (
                      <>
                        <ChevronUp className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        Mở rộng
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        Thu gọn
                      </>
                    )}
                  </span>
                </div>
              </div>
            </button>

            <button
              type="button"
              data-testid="mobile-detail-close-btn"
              onClick={onClose}
              aria-label="Đóng chi tiết thẻ"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-border-hairline bg-surface-elevated text-text-secondary active:bg-surface-subtle"
            >
              <X className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Independent Native Scroll Body (zero touch/scroll blocking handlers) */}
        <div
          data-testid="mobile-detail-sheet-body"
          className="atlas-micro-scroll studio-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4"
        >
          {/* Node Heading + Trust / Review Badges */}
          <div className="space-y-2.5">
            <h2 className="font-editorial text-[20px] font-medium leading-[1.3] tracking-[-0.015em] text-text-primary">
              {node.data.title}
            </h2>

            <div className="flex flex-wrap items-center gap-1.5">
              <span
                data-testid="mobile-detail-verification-badge"
                className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 font-mono text-[11px] font-medium ${verification.meta.badgeClass}`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${verification.meta.dotClass}`}
                  aria-hidden="true"
                />
                <span>{verification.displayLabel}</span>
                {matchPercent !== null ? (
                  <span className="tabular-nums opacity-90">{matchPercent}%</span>
                ) : null}
              </span>

              {reviewStatus !== "unreviewed" ? (
                <span
                  data-testid="mobile-detail-review-badge"
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 font-mono text-[11px] font-medium ${reviewMeta.badgeClass}`}
                >
                  {reviewStatus === "verified" ? (
                    <CheckCircle2
                      className="h-3 w-3 shrink-0"
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>{reviewMeta.label}</span>
                </span>
              ) : null}

              {showDuplicateWarning ? (
                <span
                  data-testid="mobile-detail-duplicate-warning"
                  className="inline-flex items-center gap-1 rounded-[6px] border border-accent-terracotta/55 bg-accent-terracotta/10 px-2 py-1 font-mono text-[11px] font-medium text-accent-terracotta"
                >
                  <AlertTriangle
                    className="h-3 w-3 shrink-0"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                  <span>Trùng lặp tiềm năng</span>
                </span>
              ) : null}
            </div>
          </div>

          {/* Inline Edit Mode */}
          {isEditing ? (
            <MobileInlineEditForm
              key={node.id}
              node={node}
              isSoleRoot={isSoleRoot}
              onSave={(patch) => {
                const ok = editNode(node.id, patch);
                if (ok) setEditingNodeKey(null);
                return ok;
              }}
              onCancel={() => setEditingNodeKey(null)}
            />
          ) : (
            <>
              {/* Full Summary */}
              {node.data.summary ? (
                <p className="text-[15px] leading-[1.55] text-text-secondary">
                  {node.data.summary}
                </p>
              ) : null}

              {/* Key Points */}
              {node.data.keyPoints.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                    Ý chính ({node.data.keyPoints.length})
                  </h3>
                  <ul className="space-y-2">
                    {node.data.keyPoints.map((point, idx) => (
                      <li
                        key={`${node.id}-mkp-${idx}`}
                        className="flex items-start gap-2.5 text-[15px] leading-[1.55] text-text-primary"
                      >
                        <span
                          className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${kindStyle.dotClass}`}
                          aria-hidden="true"
                        />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Bằng chứng nguồn Box */}
              <div
                data-testid="mobile-detail-evidence-box"
                className="rounded-[14px] border border-border-hairline bg-surface-base p-3.5"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                    <Quote
                      className="h-3.5 w-3.5 text-accent-amber"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    Bằng chứng nguồn
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-text-secondary">
                    {unitChipLabel}
                  </span>
                </div>

                {cleanedExcerpt ? (
                  <blockquote className="rounded-r-[8px] border-l-2 border-accent-amber bg-surface-card py-2.5 pr-3 pl-3 font-editorial text-[15px] italic leading-[1.6] text-text-primary">
                    “{cleanedExcerpt}”
                  </blockquote>
                ) : (
                  <p className="text-[14px] leading-[1.55] text-text-tertiary">
                    {verification.tier === "inferred"
                      ? "Nút tổng hợp khái niệm từ nhiều đoạn, không gắn với một câu trích đơn lẻ."
                      : "Chưa định vị được đoạn trích nguyên văn — chạm Mở đoạn gốc để kiểm tra trang nguồn."}
                  </p>
                )}

                {node.data.anchors.length > 1 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {node.data.anchors.map((anc) => (
                      <button
                        key={anc.id}
                        type="button"
                        onClick={() =>
                          onOpenSource({
                            node,
                            documentId: anc.documentId ?? node.data.documentId,
                            unitIndex: anc.unitIndex,
                            anchor: anc,
                          })
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border border-border-accent bg-accent-amber-soft px-2.5 font-mono text-[11.5px] font-medium tabular-nums text-accent-amber-text"
                      >
                        <Crosshair className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        <span>
                          {formatMobileAnchorChip(anc, format, node.data.unitRange)}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* 1-Tap Review Strip */}
              <div className="space-y-2">
                <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                  Kiểm duyệt nhanh
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {REVIEW_ACTION_STATUSES.map((statusOption) => {
                    const meta = REVIEW_STATUS_META[statusOption];
                    const isActive = reviewStatus === statusOption;
                    return (
                      <button
                        key={statusOption}
                        type="button"
                        data-testid={`mobile-detail-review-${statusOption}`}
                        aria-pressed={isActive}
                        onClick={() =>
                          setNodeReviewStatus(
                            node.id,
                            isActive ? "unreviewed" : statusOption,
                          )
                        }
                        className={`inline-flex min-h-[44px] items-center justify-center rounded-[10px] border px-3 text-[13.5px] font-medium transition-colors ${
                          isActive
                            ? meta.activeButtonClass
                            : "border-border-default bg-surface-card text-text-secondary"
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tags */}
              {node.data.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {node.data.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-[6px] border border-border-hairline bg-surface-subtle px-2 py-0.5 font-mono text-[11.5px] text-text-secondary"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              {/* Surrounding Neighbors: Parents, Children, Lateral Links */}
              {neighbors &&
              (neighbors.parents.length > 0 ||
                neighbors.children.length > 0 ||
                neighbors.lateralLinks.length > 0) ? (
                <div className="space-y-3 border-t border-border-hairline pt-3.5">
                  <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                    Liên kết xung quanh
                  </h3>

                  {neighbors.parents.length > 0 ? (
                    <div className="space-y-1.5">
                      <span className="flex items-center gap-1 font-mono text-[10.5px] text-text-tertiary">
                        <ArrowUp className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        Nút cha
                      </span>
                      {neighbors.parents.map((parent) => (
                        <button
                          key={parent.id}
                          type="button"
                          onClick={() => onSelectNode(parent.id)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-border-hairline bg-surface-card px-3 py-2 text-left"
                        >
                          <span className="truncate text-[14px] font-medium text-text-primary">
                            {parent.data.title}
                          </span>
                          <ChevronRight
                            className="h-4 w-4 shrink-0 text-text-tertiary"
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {neighbors.children.length > 0 ? (
                    <div className="space-y-1.5">
                      <span className="flex items-center gap-1 font-mono text-[10.5px] text-text-tertiary">
                        <ArrowDown className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        Nhánh con ({neighbors.children.length})
                      </span>
                      <div className="space-y-1.5">
                        {neighbors.children.map((child) => {
                          const cKind =
                            MOBILE_KIND_STYLE[child.data.kind] ??
                            MOBILE_KIND_STYLE.concept;
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => onSelectNode(child.id)}
                              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-border-hairline bg-surface-card px-3 py-2 text-left"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${cKind.dotClass}`}
                                  aria-hidden="true"
                                />
                                <span className="truncate text-[14px] font-medium text-text-primary">
                                  {child.data.title}
                                </span>
                              </span>
                              <ChevronRight
                                className="h-4 w-4 shrink-0 text-text-tertiary"
                                strokeWidth={1.6}
                                aria-hidden="true"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {neighbors.lateralLinks.length > 0 ? (
                    <div className="space-y-2">
                      <span className="flex items-center gap-1 font-mono text-[10.5px] text-text-tertiary">
                        <GitCompareArrows
                          className="h-3 w-3"
                          strokeWidth={1.6}
                          aria-hidden="true"
                        />
                        Liên kết ngang ({neighbors.lateralLinks.length})
                      </span>

                      {neighbors.lateralLinks.map((link) => {
                        const relMeta = MOBILE_RELATION_META[link.relation];
                        const canCompareCross =
                          link.isCrossSource || isCrossWorkspace;
                        const isExpanded = expandedEdgeId === link.edge.id;
                        const comparison =
                          isExpanded && canCompareCross
                            ? buildCrossEdgeEvidenceComparison({
                                edge: link.edge,
                                nodes: graph.nodes,
                                sourceDocuments: crossSourceDocuments,
                                activeDocument,
                              })
                            : null;

                        return (
                          <div
                            key={link.edge.id}
                            className="overflow-hidden rounded-[14px] border border-border-hairline bg-surface-card"
                          >
                            <div className="flex items-center justify-between gap-2 p-3">
                              <button
                                type="button"
                                onClick={() => onSelectNode(link.otherNode.id)}
                                className="flex min-h-[44px] min-w-0 flex-1 flex-col justify-center text-left"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center rounded-[5px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${relMeta.badgeClass}`}
                                  >
                                    {link.edge.data?.label || relMeta.label}
                                  </span>
                                  {link.isCrossSource ? (
                                    <span className="rounded-[5px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-amber-text">
                                      Liên nguồn
                                    </span>
                                  ) : null}
                                </div>
                                <span className="mt-1 truncate text-[14.5px] font-medium text-text-primary">
                                  {link.otherNode.data.title}
                                </span>
                              </button>

                              {canCompareCross ? (
                                <button
                                  type="button"
                                  data-testid={`mobile-cross-compare-toggle-${link.edge.id}`}
                                  onClick={() =>
                                    setExpandedEdgeKey(
                                      isExpanded
                                        ? null
                                        : `${node.id}:${link.edge.id}`,
                                    )
                                  }
                                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] border border-border-accent bg-accent-amber-soft px-2.5 text-[12px] font-medium text-accent-amber-text"
                                >
                                  <span>{isExpanded ? "Ẩn" : "So sánh"}</span>
                                  {isExpanded ? (
                                    <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                                  )}
                                </button>
                              ) : null}
                            </div>

                            {/* Expanded Cross-Atlas Vertical Comparison: Source A stacked over Source B */}
                            {comparison ? (
                              <div
                                data-testid={`mobile-cross-comparison-${link.edge.id}`}
                                className="space-y-2.5 border-t border-border-hairline bg-surface-base p-3"
                              >
                                {comparison.insufficientEvidenceNote ? (
                                  <div className="flex items-start gap-2 rounded-[10px] border border-border-accent bg-accent-amber-soft px-2.5 py-2 text-[12.5px] leading-[1.45] text-accent-amber-text">
                                    <AlertTriangle
                                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                      strokeWidth={1.6}
                                      aria-hidden="true"
                                    />
                                    <span>{comparison.insufficientEvidenceNote}</span>
                                  </div>
                                ) : null}

                                {[
                                  { label: "Nguồn A", side: comparison.sideA },
                                  { label: "Nguồn B", side: comparison.sideB },
                                ].map(({ label, side }) => {
                                  const sideTierMeta =
                                    VERIFICATION_TIER_META[side.verificationTier];
                                  const sideNode = graph.nodes.find(
                                    (n) => n.id === side.nodeId,
                                  );
                                  return (
                                    <div
                                      key={`${link.edge.id}-${label}`}
                                      className="space-y-2 rounded-[12px] border border-border-hairline bg-surface-card p-3"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                                        <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-tertiary">
                                          {label} · {side.documentTitle}
                                        </span>
                                        <span
                                          className={`rounded-[5px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${sideTierMeta.badgeClass}`}
                                        >
                                          {side.verificationLabel}
                                        </span>
                                      </div>
                                      <div className="text-[14px] font-semibold text-text-primary">
                                        {side.nodeTitle}
                                      </div>
                                      {side.excerpt ? (
                                        <blockquote className="rounded-r-[6px] border-l-2 border-accent-amber bg-surface-base py-1.5 pr-2 pl-2.5 font-editorial text-[14px] italic leading-[1.55] text-text-primary">
                                          “{side.excerpt}”
                                        </blockquote>
                                      ) : null}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenSource({
                                            node: sideNode ?? node,
                                            documentId: side.documentId,
                                            unitIndex: side.unitIndex,
                                            anchor: side.anchor,
                                          })
                                        }
                                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-border-accent bg-accent-amber-soft px-3 text-[13.5px] font-medium text-accent-amber-text"
                                      >
                                        <BookOpen
                                          className="h-4 w-4 shrink-0"
                                          strokeWidth={1.6}
                                          aria-hidden="true"
                                        />
                                        <span>
                                          Mở {label} ({side.unitLabel})
                                        </span>
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="shrink-0 space-y-2 border-t border-border-hairline bg-surface-base px-3.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            data-testid="mobile-detail-open-source-btn"
            onClick={handleOpenPrimarySource}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent-amber px-4 text-[15px] font-semibold text-text-on-accent transition-colors active:bg-accent-amber-hover"
          >
            <Crosshair className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>Mở đoạn gốc ({unitChipLabel})</span>
          </button>

          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              data-testid="mobile-detail-expand-btn"
              disabled={isStreamingAny}
              onClick={() => void expandNode(node.id)}
              className="inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[10px] border border-border-default bg-surface-card px-1 text-[11.5px] font-medium text-text-primary disabled:opacity-45"
            >
              {isExpandingThisNode ? (
                <Loader2
                  className="h-4 w-4 animate-spin text-status-streaming"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              ) : (
                <GitBranchPlus
                  className="h-4 w-4 text-accent-amber"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              )}
              <span className="truncate">Đào sâu AI</span>
            </button>

            <button
              type="button"
              data-testid="mobile-detail-edit-btn"
              onClick={() => {
                setEditingNodeKey((prev) =>
                  prev === node.id ? null : node.id,
                );
                onDetentChange("expanded");
              }}
              aria-pressed={isEditing}
              className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[10px] border px-1 text-[11.5px] font-medium ${
                isEditing
                  ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                  : "border-border-default bg-surface-card text-text-primary"
              }`}
            >
              <Pencil className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span>Sửa</span>
            </button>

            <button
              type="button"
              data-testid="mobile-detail-add-child-btn"
              onClick={handleAddChild}
              className="inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[10px] border border-border-default bg-surface-card px-1 text-[11.5px] font-medium text-text-primary"
            >
              <Plus className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span className="truncate">+ Nhánh con</span>
            </button>

            <button
              type="button"
              data-testid="mobile-detail-delete-btn"
              disabled={isSoleRoot}
              onClick={handleDelete}
              title={
                isSoleRoot
                  ? "Không thể xóa nút gốc duy nhất"
                  : confirmDelete
                    ? "Chạm lần nữa để xác nhận xóa"
                    : "Xóa thẻ này"
              }
              className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[10px] border px-1 text-[11.5px] font-medium disabled:opacity-40 ${
                confirmDelete
                  ? "border-status-danger bg-status-danger/15 text-status-danger"
                  : "border-border-default bg-surface-card text-status-danger"
              }`}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span>{confirmDelete ? "Xác nhận" : "Xóa"}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
