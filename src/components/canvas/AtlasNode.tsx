"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Crosshair,
  GitBranchPlus,
  GitCompareArrows,
  HelpCircle,
  Layers,
  Loader2,
  Pencil,
  Pin,
  Plus,
  Quote,
  Trash2,
} from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { AtlasNodeEditor } from "@/components/canvas/AtlasNodeEditor";
import {
  formatShortDocumentLabel,
  getCrossDocumentAccent,
} from "@/lib/ai/cross-atlas";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasDocument,
  AtlasFlowNode,
  AtlasNodeKind,
  DocumentFormat,
  SourceAnchor,
} from "@/types/atlas";

interface KindVisualConfig {
  eyebrow: string;
  dotClass: string;
  accentRuleClass: string;
  eyebrowTextClass: string;
  widthClass: string;
}

const KIND_CONFIG: Record<AtlasNodeKind, KindVisualConfig> = {
  root: {
    eyebrow: "TÀI LIỆU",
    dotClass: "bg-accent-amber",
    accentRuleClass: "border-l-2 border-l-accent-amber",
    eyebrowTextClass: "text-accent-amber-text",
    widthClass: "w-[340px]",
  },
  section: {
    eyebrow: "PHẦN",
    dotClass: "bg-accent-stone",
    accentRuleClass: "border-t-2 border-t-accent-stone",
    eyebrowTextClass: "text-accent-stone",
    widthClass: "w-[312px]",
  },
  concept: {
    eyebrow: "KHÁI NIỆM",
    dotClass: "bg-accent-sand",
    accentRuleClass: "",
    eyebrowTextClass: "text-accent-sand",
    widthClass: "w-[296px]",
  },
  evidence: {
    eyebrow: "BẰNG CHỨNG",
    dotClass: "bg-accent-sage",
    accentRuleClass: "border-l-2 border-l-accent-sage",
    eyebrowTextClass: "text-accent-sage",
    widthClass: "w-[308px]",
  },
  question: {
    eyebrow: "CÂU HỎI",
    dotClass: "bg-accent-terracotta",
    accentRuleClass: "border-l-2 border-l-accent-terracotta",
    eyebrowTextClass: "text-accent-terracotta",
    widthClass: "w-[296px]",
  },
};

function formatUnitChip(format: DocumentFormat, unitIndex: number): string {
  if (format === "pptx") {
    return `sl. ${String(unitIndex).padStart(2, "0")}`;
  }
  return `p. ${unitIndex}`;
}

function formatUnitRange(
  format: DocumentFormat,
  range: [number, number],
): string {
  const [start, end] = range;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `sl. ${a}` : `sl. ${a}–${b}`;
  }
  return start === end ? `p. ${start}` : `p. ${start}–${end}`;
}

function resolveCrossAnchorDisplay(
  anchor: SourceAnchor,
  crossSourceDocuments: readonly AtlasDocument[],
  fallbackFormat: DocumentFormat,
): {
  accentHex: string | null;
  compactLabel: string;
  detailedLabel: string;
  fullTooltip: string;
} {
  const unitTag =
    anchor.unitKind === "pptx-slide"
      ? `sl. ${String(anchor.unitIndex).padStart(2, "0")}`
      : `p. ${String(anchor.unitIndex).padStart(2, "0")}`;

  const docIdx = anchor.documentId
    ? crossSourceDocuments.findIndex((doc) => doc.id === anchor.documentId)
    : -1;

  if (docIdx >= 0) {
    const accent = getCrossDocumentAccent(docIdx);
    const fullTitle =
      anchor.documentTitle?.trim() || crossSourceDocuments[docIdx].title;
    const shortTitle = formatShortDocumentLabel(fullTitle, 14);
    return {
      accentHex: accent.hex,
      compactLabel: `${accent.shortTag} · ${unitTag}`,
      detailedLabel: `${accent.shortTag} · ${shortTitle} · ${unitTag}`,
      fullTooltip: `${accent.shortTag}: ${fullTitle} · ${unitTag}`,
    };
  }

  if (anchor.documentTitle?.trim()) {
    const shortTitle = formatShortDocumentLabel(anchor.documentTitle, 12);
    return {
      accentHex: "var(--accent-amber)",
      compactLabel: `${shortTitle} · ${unitTag}`,
      detailedLabel: `${shortTitle} · ${unitTag}`,
      fullTooltip: `${anchor.documentTitle} · ${unitTag}`,
    };
  }

  const single = formatUnitChip(fallbackFormat, anchor.unitIndex);
  return {
    accentHex: null,
    compactLabel: single,
    detailedLabel: single,
    fullTooltip: single,
  };
}

function AtlasNodeComponent({ id, data }: NodeProps<AtlasFlowNode>) {
  // Quantized Semantic Zoom tier only (synced once in ViewportZoomSync) —
  // never subscribes to continuous float zoom, preserving 60fps during pan/zoom.
  const zoomTier = useAtlasStore((s) => s.zoomTier);
  const isSelected = useAtlasStore((s) => s.selectedNodeId === id);
  const isEditing = useAtlasStore((s) => s.editingNodeId === id);
  const isSoleRoot = useAtlasStore((s) => {
    if (data.kind !== "root") return false;
    const nodes = s.graph?.nodes;
    if (!nodes) return true;
    let count = 0;
    for (const n of nodes) {
      if (n.data.kind === "root") count++;
    }
    return count <= 1;
  });
  const activeAnchorIdOnNode = useAtlasStore((s) => {
    const aid = s.activeAnchor?.id;
    if (!aid) return null;
    return data.anchors.some((anchor) => anchor.id === aid) ? aid : null;
  });
  const format = useAtlasStore((s) => s.activeDocument?.format ?? "pptx");
  const isCrossAtlas = useAtlasStore(
    (s) => s.activeDocument?.workspaceKind === "cross",
  );
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const isCrossLinkedNode = useAtlasStore((s) => {
    if (s.activeDocument?.workspaceKind !== "cross" || !s.graph) return false;
    const nodeDocIds = new Set(
      data.anchors
        .map((a) => a.documentId)
        .filter((docId): docId is string => Boolean(docId)),
    );
    if (nodeDocIds.size === 0) return false;
    for (const edge of s.graph.edges) {
      const rel = edge.data?.relation ?? "hierarchy";
      if (rel === "hierarchy") continue;
      if (edge.source !== id && edge.target !== id) continue;
      const otherId = edge.source === id ? edge.target : edge.source;
      const otherNode = s.graph.nodes.find((n) => n.id === otherId);
      if (!otherNode) continue;
      for (const a of otherNode.data.anchors) {
        if (a.documentId && !nodeDocIds.has(a.documentId)) {
          return true;
        }
      }
    }
    return false;
  });
  const hasChildren = useAtlasStore((s) => Boolean(s.collapsibleNodeIds[id]));
  const hiddenCount = useAtlasStore((s) => s.hiddenCountByParent[id] ?? 0);
  const isExpandingThisNode = useAtlasStore((s) => s.expandingNodeId === id);
  const isStreamingAny = useAtlasStore((s) => s.synthesisState.status === "streaming");
  const focusAnchorFromNode = useAtlasStore((s) => s.focusAnchorFromNode);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const selectNode = useAtlasStore((s) => s.selectNode);
  const setEditingNodeId = useAtlasStore((s) => s.setEditingNodeId);
  const editNode = useAtlasStore((s) => s.editNode);
  const addManualNode = useAtlasStore((s) => s.addManualNode);
  const deleteNode = useAtlasStore((s) => s.deleteNode);
  const toggleNodeCollapse = useAtlasStore((s) => s.toggleNodeCollapse);
  const expandNode = useAtlasStore((s) => s.expandNode);

  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Micro scroll guard: ONLY intercept wheel inside overflowing cards while
  // keeping Ctrl/Meta zoom, short-card zoom, and node-body dragging completely intact.
  useEffect(() => {
    if (zoomTier !== "micro") return;
    const el = scrollBodyRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (el.scrollHeight > el.clientHeight + 1) {
        event.stopPropagation();
      }
    };

    el.addEventListener("wheel", handleWheel, { passive: true });
    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [zoomTier]);

  const kindStyle = KIND_CONFIG[data.kind] ?? KIND_CONFIG.concept;
  const isStreaming = data.status === "streaming" || isExpandingThisNode;
  const isPinned = data.pinnedPosition === true;
  const isCollapsed = data.collapsed === true && hiddenCount > 0;
  const primaryAnchor: SourceAnchor | undefined = data.anchors[0];
  const primaryAnchorMeta =
    isCrossAtlas && primaryAnchor
      ? resolveCrossAnchorDisplay(primaryAnchor, crossSourceDocuments, format)
      : null;
  const unitRangeLabel = primaryAnchorMeta
    ? primaryAnchorMeta.compactLabel
    : formatUnitRange(format, data.unitRange);

  const borderClass = isSelected
    ? "border-border-accent shadow-[var(--shadow-accent-ring)]"
    : isStreaming
      ? "studio-streaming-card border-status-streaming/75"
      : "border-border-hairline hover:border-border-default";

  const surfaceClass = isSelected
    ? "bg-surface-overlay"
    : "bg-surface-elevated hover:bg-surface-overlay";

  const handleAnchorClick = (
    event: React.MouseEvent<HTMLButtonElement>,
    anchor: SourceAnchor,
  ) => {
    event.stopPropagation();
    focusAnchorFromNode(id, anchor);
  };

  const handleUnitJump = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    selectNode(id);
    jumpToUnit(data.unitRange[0]);
  };

  const handleToggleCollapse = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    toggleNodeCollapse(id);
  };

  const handleExpandNode = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void expandNode(id);
  };

  const handleOpenEdit = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setEditingNodeId(id);
  };

  const handleAddChildNode = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    addManualNode({ parentId: id, openEditor: true });
  };

  const handleDeleteNode = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (isSoleRoot) return;
    deleteNode(id);
  };

  const handleCardDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (zoomTier === "macro" || isEditing) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        "button, input, textarea, select, a[href], [data-node-editor]",
      )
    ) {
      return;
    }
    event.stopPropagation();
    setEditingNodeId(id);
  };

  const quickEditControls = (
    <div
      className={`flex items-center gap-0.5 transition-opacity duration-100 ${
        isSelected
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      <button
        type="button"
        data-testid="node-edit-btn"
        onClick={handleOpenEdit}
        aria-label={`Sửa nút "${data.title}"`}
        title="Sửa nút (Double-click)"
        className="nodrag nokey inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-text-tertiary transition-colors hover:border-border-default hover:bg-surface-subtle hover:text-accent-amber"
      >
        <Pencil className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
      </button>
      <button
        type="button"
        data-testid="node-add-child-btn"
        onClick={handleAddChildNode}
        aria-label={`Thêm nút con cho "${data.title}"`}
        title="Thêm nút con"
        className="nodrag nokey inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-text-tertiary transition-colors hover:border-border-default hover:bg-surface-subtle hover:text-text-primary"
      >
        <Plus className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
      </button>
      {!isSoleRoot ? (
        <button
          type="button"
          data-testid="node-delete-btn"
          onClick={handleDeleteNode}
          aria-label={`Xóa nút "${data.title}"`}
          title="Xóa nút (Delete)"
          className="nodrag nokey inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-text-tertiary transition-colors hover:border-status-danger/50 hover:bg-status-danger/10 hover:text-status-danger"
        >
          <Trash2 className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );

  return (
    <article
      data-node-id={id}
      data-node-kind={data.kind}
      data-zoom-tier={zoomTier}
      data-pinned={isPinned ? "true" : "false"}
      data-collapsed={isCollapsed ? "true" : "false"}
      data-editing={isEditing ? "true" : "false"}
      onDoubleClick={handleCardDoubleClick}
      aria-label={`${kindStyle.eyebrow}: ${data.title}`}
      className={`group relative rounded-[8px] border text-left transition-colors duration-150 ${
        isEditing
          ? "w-[336px] border-border-accent bg-surface-overlay shadow-[var(--shadow-overlay)]"
          : `[contain:layout_style] ${kindStyle.widthClass} ${borderClass} ${surfaceClass}`
      } ${kindStyle.accentRuleClass}`}
    >
      {/* Left target handle (enabled on all nodes so manual links can target root too) */}
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border !border-border-strong !bg-surface-overlay transition-colors hover:!border-accent-amber hover:!bg-accent-amber"
      />

      {isEditing ? (
        <AtlasNodeEditor
          nodeId={id}
          data={data}
          isSoleRoot={isSoleRoot}
          onSave={(patch) => editNode(id, patch)}
          onCancel={() => setEditingNodeId(null)}
        />
      ) : null}

      {/* Tier 1: MACRO (< 0.50) — minimal DOM, scannable structural overview */}
      {!isEditing && zoomTier === "macro" ? (
        <div className="px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[10px] font-medium uppercase tracking-[0.08em]">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${kindStyle.dotClass}`}
                aria-hidden="true"
              />
              <span className={kindStyle.eyebrowTextClass}>{kindStyle.eyebrow}</span>
            </span>

            <div className="flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
              {hasChildren ? (
                <button
                  type="button"
                  data-testid="node-collapse-btn"
                  onClick={handleToggleCollapse}
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? `Mở rộng ${hiddenCount} nút nhánh con của ${data.title}`
                      : `Thu gọn nhánh con của ${data.title}`
                  }
                  title={
                    isCollapsed
                      ? `Mở rộng (+${hiddenCount} nút đang ẩn)`
                      : "Thu gọn nhánh con (Space)"
                  }
                  className={`nodrag nokey inline-flex min-h-[24px] min-w-[24px] items-center justify-center gap-0.5 rounded-[4px] border px-1.5 py-0.5 transition-colors duration-100 ${
                    isCollapsed
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                      : "border-border-default bg-surface-subtle text-text-secondary hover:border-border-strong hover:text-text-primary"
                  }`}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  {isCollapsed ? (
                    <span data-testid="node-hidden-count">+{hiddenCount}</span>
                  ) : (
                    <span>{data.descendantCount}</span>
                  )}
                </button>
              ) : data.descendantCount > 0 ? (
                <span
                  title={`${data.descendantCount} nút nhánh con`}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 text-text-primary"
                >
                  <Layers className="h-2.5 w-2.5 text-text-tertiary" strokeWidth={1.5} aria-hidden="true" />
                  {data.descendantCount}
                </span>
              ) : null}
              <span className="rounded-[4px] border border-border-hairline bg-surface-base px-1.5 py-0.5 text-text-tertiary">
                {unitRangeLabel}
              </span>
            </div>
          </div>

          <h3
            className={`mt-2 line-clamp-2 text-text-primary ${
              data.kind === "root"
                ? "font-editorial text-[20px] font-medium leading-[1.25] tracking-[-0.02em]"
                : data.kind === "section"
                  ? "text-[17px] font-semibold leading-[1.3] tracking-[-0.015em]"
                  : "text-[14.5px] font-semibold leading-[1.35] tracking-[-0.01em]"
            }`}
          >
            {data.title}
          </h3>
        </div>
      ) : null}

      {/* Tier 2: MESO (0.50 – 1.05) — default studio reading card */}
      {!isEditing && zoomTier === "meso" ? (
        <div className="p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${kindStyle.dotClass}`}
                aria-hidden="true"
              />
              <span
                className={`shrink-0 whitespace-nowrap font-mono text-[10px] font-medium uppercase tracking-[0.08em] ${kindStyle.eyebrowTextClass}`}
              >
                {kindStyle.eyebrow}
              </span>
              {isStreaming ? (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-status-streaming/50 bg-status-streaming/10 px-1.5 py-0.2 font-mono text-[9.5px] uppercase tracking-[0.06em] text-status-streaming">
                  Streaming
                </span>
              ) : null}
              {isCrossAtlas && isCrossLinkedNode ? (
                <span
                  data-testid="node-cross-badge"
                  title="Nút có liên kết đối chiếu xuyên tài liệu"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.04em] text-accent-amber-text"
                >
                  <GitCompareArrows
                    className="h-2.5 w-2.5 shrink-0"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  Liên nguồn
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {quickEditControls}
              {isPinned ? (
                <span
                  title="Vị trí nút đã được ghim thủ công"
                  className="inline-flex items-center gap-0.5 rounded-[4px] border border-border-default bg-surface-subtle px-1 py-0.5 font-mono text-[9.5px] text-text-secondary"
                >
                  <Pin className="h-2.5 w-2.5 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />
                </span>
              ) : null}
              {hasChildren ? (
                <button
                  type="button"
                  data-testid="node-collapse-btn"
                  onClick={handleToggleCollapse}
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? `Mở rộng ${hiddenCount} nút nhánh con của ${data.title}`
                      : `Thu gọn nhánh con của ${data.title}`
                  }
                  title={
                    isCollapsed
                      ? `Mở rộng nhánh (+${hiddenCount} nút đang ẩn)`
                      : "Thu gọn nhánh con (Space)"
                  }
                  className={`nodrag nokey inline-flex min-h-[24px] min-w-[24px] items-center justify-center gap-0.5 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums transition-colors duration-100 ${
                    isCollapsed
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:bg-accent-amber hover:text-text-on-accent"
                      : "border-border-default bg-surface-subtle text-text-secondary hover:border-border-strong hover:text-text-primary"
                  }`}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  {isCollapsed ? (
                    <span data-testid="node-hidden-count">+{hiddenCount}</span>
                  ) : data.descendantCount > 0 ? (
                    <span>{data.descendantCount}</span>
                  ) : null}
                </button>
              ) : null}
              <span className="font-mono text-[10.5px] tabular-nums text-text-tertiary">
                {unitRangeLabel}
              </span>
            </div>
          </div>

          <h3
            className={`mt-1.5 line-clamp-2 text-text-primary ${
              data.kind === "root"
                ? "font-editorial text-[19px] font-medium leading-[1.3] tracking-[-0.02em]"
                : data.kind === "section"
                  ? "text-[15px] font-semibold leading-[1.35] tracking-[-0.015em]"
                  : "text-[14px] font-semibold leading-[1.4] tracking-[-0.01em]"
            }`}
          >
            {data.title}
          </h3>

          {data.summary ? (
            <p className="mt-1.5 line-clamp-3 text-[13px] leading-[1.55] text-text-secondary">
              {data.summary}
            </p>
          ) : null}

          {data.kind === "question" ? (
            <div
              className="mt-2 border-t border-dashed border-accent-terracotta/35 pt-2"
              aria-hidden="true"
            />
          ) : null}

          <div
            className={`flex flex-wrap items-center justify-between gap-1.5 ${
              data.kind === "question" ? "mt-0.5" : "mt-2.5 border-t border-border-hairline pt-2"
            }`}
          >
            <div className="flex flex-wrap items-center gap-1">
              {primaryAnchor ? (
                <button
                  type="button"
                  data-testid="node-anchor-chip"
                  data-anchor-id={primaryAnchor.id}
                  data-anchor-doc-id={primaryAnchor.documentId ?? ""}
                  onClick={(e) => handleAnchorClick(e, primaryAnchor)}
                  aria-label={`Mở đoạn gốc ${primaryAnchorMeta ? primaryAnchorMeta.fullTooltip : formatUnitChip(format, primaryAnchor.unitIndex)} trong tài liệu nguồn`}
                  title={`Mở đoạn gốc · ${primaryAnchorMeta ? primaryAnchorMeta.fullTooltip : formatUnitChip(format, primaryAnchor.unitIndex)}`}
                  className={`nodrag nokey inline-flex min-h-[24px] max-w-[195px] items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums transition-colors duration-100 ${
                    activeAnchorIdOnNode === primaryAnchor.id
                      ? "border-accent-amber bg-accent-amber text-text-on-accent"
                      : "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:bg-accent-amber hover:text-text-on-accent"
                  }`}
                >
                  {primaryAnchorMeta?.accentHex ? (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full border border-surface-base/40"
                      style={{ backgroundColor: primaryAnchorMeta.accentHex }}
                      aria-hidden="true"
                    />
                  ) : (
                    <Crosshair className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {primaryAnchorMeta
                      ? primaryAnchorMeta.compactLabel
                      : formatUnitChip(format, primaryAnchor.unitIndex)}
                  </span>
                  {data.anchors.length > 1 ? (
                    <span className="opacity-80">+{data.anchors.length - 1}</span>
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleUnitJump}
                  aria-label={`Đi tới ${unitRangeLabel} trong trình đọc nguồn`}
                  className="nodrag nokey inline-flex min-h-[24px] items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-text-secondary transition-colors duration-100 hover:border-border-accent hover:text-accent-amber"
                >
                  <BookOpen className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>{unitRangeLabel}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {data.tags.length > 0 ? (
                <div className="flex max-w-[110px] items-center gap-1 overflow-hidden">
                  <span className="truncate rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[9.5px] text-text-tertiary">
                    #{data.tags[0]}
                  </span>
                </div>
              ) : null}
              <button
                type="button"
                data-testid="node-expand-btn"
                disabled={isStreamingAny}
                onClick={handleExpandNode}
                aria-label={`Đào sâu nhánh "${data.title}"`}
                title="Đào sâu nhánh từ tài liệu gốc (E)"
                className={`nodrag nokey inline-flex min-h-[24px] items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10.5px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45 ${
                  isSelected
                    ? "border-border-default bg-surface-subtle text-text-primary hover:border-border-accent hover:text-accent-amber-text"
                    : "border-border-default bg-surface-base text-text-secondary hover:border-border-accent hover:text-accent-amber-text"
                }`}
              >
                {isExpandingThisNode ? (
                  <Loader2
                    className="h-3 w-3 shrink-0 animate-spin text-status-streaming"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                ) : (
                  <GitBranchPlus
                    className="h-3 w-3 shrink-0"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
                <span>{isExpandingThisNode ? "Đang đào sâu" : "Đào sâu"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Tier 3: MICRO (>= 1.05) — deep evidence, keyPoints, verbatim Newsreader quote, all anchors */}
      {!isEditing && zoomTier === "micro" ? (
        <div className="flex max-h-[272px] flex-col p-3">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${kindStyle.dotClass}`}
                aria-hidden="true"
              />
              <span
                className={`shrink-0 whitespace-nowrap font-mono text-[10px] font-medium uppercase tracking-[0.08em] ${kindStyle.eyebrowTextClass}`}
              >
                {kindStyle.eyebrow}
              </span>
              {isStreaming ? (
                <span className="rounded-[4px] border border-status-streaming/50 bg-status-streaming/10 px-1.5 py-0.2 font-mono text-[9.5px] uppercase tracking-[0.06em] text-status-streaming">
                  Streaming
                </span>
              ) : null}
              {isCrossAtlas && isCrossLinkedNode ? (
                <span
                  data-testid="node-cross-badge"
                  title="Nút có liên kết đối chiếu xuyên tài liệu"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.04em] text-accent-amber-text"
                >
                  <GitCompareArrows
                    className="h-2.5 w-2.5 shrink-0"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  Liên nguồn
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {quickEditControls}
              {isPinned ? (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
                  <Pin className="h-2.5 w-2.5" strokeWidth={1.6} aria-hidden="true" />
                  Đã ghim
                </span>
              ) : null}
              {hasChildren ? (
                <button
                  type="button"
                  data-testid="node-collapse-btn"
                  onClick={handleToggleCollapse}
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? `Mở rộng ${hiddenCount} nút nhánh con của ${data.title}`
                      : `Thu gọn nhánh con của ${data.title}`
                  }
                  title={
                    isCollapsed
                      ? `Mở rộng nhánh (+${hiddenCount} nút đang ẩn)`
                      : "Thu gọn nhánh con (Space)"
                  }
                  className={`nodrag nokey inline-flex min-h-[24px] min-w-[24px] items-center justify-center gap-0.5 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums transition-colors duration-100 ${
                    isCollapsed
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:bg-accent-amber hover:text-text-on-accent"
                      : "border-border-default bg-surface-subtle text-text-secondary hover:border-border-strong hover:text-text-primary"
                  }`}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  {isCollapsed ? (
                    <span data-testid="node-hidden-count">+{hiddenCount}</span>
                  ) : null}
                </button>
              ) : null}
              <span className="font-mono text-[10.5px] tabular-nums text-text-tertiary">
                {unitRangeLabel}
              </span>
            </div>
          </div>

          <h3
            className={`mt-1.5 shrink-0 text-text-primary ${
              data.kind === "root"
                ? "font-editorial text-[19px] font-medium leading-[1.28] tracking-[-0.02em]"
                : data.kind === "section"
                  ? "text-[15.5px] font-semibold leading-[1.32] tracking-[-0.015em]"
                  : "text-[14px] font-semibold leading-[1.36] tracking-[-0.01em]"
            }`}
          >
            {data.title}
          </h3>

          {/* Scroll-capped evidence region keeps Micro footprint strictly <= 272px (zero overlap) */}
          <div
            ref={scrollBodyRef}
            data-testid="micro-scroll-body"
            className="studio-scroll mt-1.5 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1"
          >
            {data.summary ? (
              <p className="text-[13px] leading-[1.55] text-text-secondary">
                {data.summary}
              </p>
            ) : null}

            {data.keyPoints.length > 0 ? (
              <ul className="space-y-1">
                {data.keyPoints.map((point, idx) => (
                  <li
                    key={`${id}-kp-${idx}`}
                    className="flex items-start gap-2 text-[13px] leading-[1.5] text-text-secondary"
                  >
                    <span
                      className={`mt-[7px] h-1 w-1 shrink-0 rounded-full ${kindStyle.dotClass}`}
                      aria-hidden="true"
                    />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {data.verbatimExcerpt ? (
              <blockquote
                className={`nodrag select-text cursor-text rounded-r-[4px] border-l-2 bg-surface-base/80 py-1.5 pr-2.5 pl-2.5 font-editorial text-[13.5px] italic leading-[1.6] text-text-primary ${
                  data.kind === "evidence"
                    ? "border-accent-sage"
                    : data.kind === "question"
                      ? "border-accent-terracotta"
                      : "border-accent-amber"
                }`}
              >
                <span className="mb-0.5 flex items-center gap-1 font-mono text-[9.5px] not-italic uppercase tracking-[0.08em] text-text-tertiary">
                  {data.kind === "question" ? (
                    <HelpCircle className="h-2.5 w-2.5 text-accent-terracotta" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Quote className="h-2.5 w-2.5 text-accent-sage" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  Trích dẫn nguyên văn
                </span>
                “{data.verbatimExcerpt}”
              </blockquote>
            ) : null}
          </div>

          {/* All clickable SourceAnchor chips + tags */}
          <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-t border-border-hairline pt-2">
            <div className="flex flex-wrap items-center gap-1">
              {data.anchors.length > 0 ? (
                data.anchors.map((anchor) => {
                  const isAnchorActive = activeAnchorIdOnNode === anchor.id;
                  const meta = isCrossAtlas
                    ? resolveCrossAnchorDisplay(
                        anchor,
                        crossSourceDocuments,
                        format,
                      )
                    : null;
                  return (
                    <button
                      key={anchor.id}
                      type="button"
                      data-testid="node-anchor-chip"
                      data-anchor-id={anchor.id}
                      data-anchor-doc-id={anchor.documentId ?? ""}
                      onClick={(e) => handleAnchorClick(e, anchor)}
                      title={
                        meta
                          ? `Mở đoạn gốc · ${meta.fullTooltip}`
                          : `Mở đoạn gốc · ${formatUnitChip(format, anchor.unitIndex)}`
                      }
                      aria-label={`Mở đoạn gốc ${meta ? meta.fullTooltip : formatUnitChip(format, anchor.unitIndex)}`}
                      className={`nodrag nokey inline-flex min-h-[24px] max-w-[235px] items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums transition-colors duration-100 ${
                        isAnchorActive
                          ? "border-accent-amber bg-accent-amber text-text-on-accent"
                          : "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:bg-accent-amber hover:text-text-on-accent"
                      }`}
                    >
                      {meta?.accentHex ? (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full border border-surface-base/40"
                          style={{ backgroundColor: meta.accentHex }}
                          aria-hidden="true"
                        />
                      ) : (
                        <Crosshair className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                      )}
                      <span className="truncate">
                        {meta
                          ? meta.detailedLabel
                          : formatUnitChip(format, anchor.unitIndex)}
                      </span>
                      <span className="shrink-0 opacity-75">
                        {Math.round(anchor.confidence * 100)}%
                      </span>
                    </button>
                  );
                })
              ) : (
                <button
                  type="button"
                  onClick={handleUnitJump}
                  aria-label={`Mở ${unitRangeLabel} trong trình đọc nguồn`}
                  className="nodrag nokey inline-flex min-h-[24px] items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-text-secondary transition-colors duration-100 hover:border-border-accent hover:text-accent-amber"
                >
                  <BookOpen className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>{unitRangeLabel}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {data.tags.length > 0 ? (
                <div className="flex max-w-[115px] items-center gap-1 overflow-hidden">
                  <span className="truncate rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[9.5px] text-text-tertiary">
                    #{data.tags[0]}
                  </span>
                </div>
              ) : null}
              <button
                type="button"
                data-testid="node-expand-btn"
                disabled={isStreamingAny}
                onClick={handleExpandNode}
                aria-label={`Đào sâu nhánh "${data.title}"`}
                title="Đào sâu nhánh từ tài liệu gốc (E)"
                className="nodrag nokey inline-flex min-h-[24px] items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-2 py-0.5 font-mono text-[10.5px] font-medium text-text-primary transition-colors duration-100 hover:border-border-accent hover:text-accent-amber-text disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isExpandingThisNode ? (
                  <Loader2
                    className="h-3 w-3 shrink-0 animate-spin text-status-streaming"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                ) : (
                  <GitBranchPlus
                    className="h-3 w-3 shrink-0"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
                <span>{isExpandingThisNode ? "Đang đào sâu…" : "Đào sâu"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Right source handle */}
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border !border-border-strong !bg-surface-overlay transition-colors hover:!border-accent-amber hover:!bg-accent-amber"
      />
    </article>
  );
}

export const AtlasNode = memo(AtlasNodeComponent);
AtlasNode.displayName = "AtlasNode";
