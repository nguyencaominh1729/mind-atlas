"use client";

import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  GitBranch,
  Layers,
  LayoutGrid,
  Loader2,
  Maximize2,
  Network,
  Pencil,
  Play,
  RefreshCw,
  ScanText,
  Search,
  Square,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { KnowledgeCanvas } from "@/components/canvas/KnowledgeCanvas";
import {
  formatMobileAnchorChip,
  MOBILE_KIND_STYLE,
} from "@/components/mobile/mobile-ui-meta";
import {
  getNodeVerificationSummary,
  REVIEW_STATUS_META,
} from "@/lib/ai/verification";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import {
  buildMobileDrilldownView,
  filterMobileNodes,
  type MobileExploreMode,
} from "@/lib/ui/mobile-navigation";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasFlowNode,
  DocumentFormat,
  NodeReviewStatus,
  SourceAnchor,
} from "@/types/atlas";

interface MobileKnowledgeExplorerProps {
  exploreMode: MobileExploreMode;
  drilldownFocusId: string | null;
  detailOpen: boolean;
  onExploreModeChange: (mode: MobileExploreMode) => void;
  onDrilldownFocusChange: (nodeId: string | null) => void;
  onOpenNodeDetail: (
    nodeId: string,
    detent: "peek" | "expanded",
    options?: { openEditor?: boolean },
  ) => void;
  onOpenSource: (params: {
    node: AtlasFlowNode;
    documentId?: string | null;
    unitIndex: number;
    anchor?: SourceAnchor | null;
  }) => void;
}

interface ChildNodeRowProps {
  node: AtlasFlowNode;
  format: DocumentFormat;
  descendantCount: number;
  isDuplicateWarning: boolean;
  onActivate: () => void;
  onOpenSource: (anchor: SourceAnchor | null) => void;
}

function ChildNodeRow({
  node,
  format,
  descendantCount,
  isDuplicateWarning,
  onActivate,
  onOpenSource,
}: ChildNodeRowProps) {
  const kindStyle = MOBILE_KIND_STYLE[node.data.kind] ?? MOBILE_KIND_STYLE.concept;
  const primaryAnchor = node.data.anchors[0] ?? null;
  const unitChip = formatMobileAnchorChip(
    primaryAnchor,
    format,
    node.data.unitRange,
  );
  const reviewStatus: NodeReviewStatus = node.data.reviewStatus ?? "unreviewed";
  const reviewMeta = REVIEW_STATUS_META[reviewStatus];

  return (
    <div
      data-testid="mobile-child-card"
      data-node-id={node.id}
      className="relative flex overflow-hidden rounded-2xl border border-border-hairline bg-surface-card transition-colors active:border-border-accent"
    >
      {/* Left Node Kind Color Bar */}
      <span
        aria-hidden="true"
        className={`w-1 shrink-0 ${kindStyle.barClass}`}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-[14px]">
        <button
          type="button"
          onClick={onActivate}
          className="flex min-h-[44px] w-full flex-col gap-1 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`font-mono text-[10px] font-medium uppercase tracking-[0.07em] ${kindStyle.textClass}`}
            >
              {kindStyle.label}
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-medium text-text-tertiary">
              {descendantCount > 0 ? (
                <>
                  <span>{descendantCount} ý</span>
                  <ChevronRight
                    className="h-4 w-4 text-accent-amber"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </>
              ) : (
                <>
                  <span>Chi tiết</span>
                  <ChevronRight
                    className="h-3.5 w-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </>
              )}
            </span>
          </div>

          <h3 className="text-[15.5px] font-semibold leading-[1.35] text-text-primary">
            {node.data.title}
          </h3>

          {node.data.summary ? (
            <p className="line-clamp-2 text-[14.5px] leading-[1.52] text-text-secondary">
              {node.data.summary}
            </p>
          ) : null}
        </button>

        {/* Bottom Meta Row: Clickable Page Chip + Optional Review/Duplicate Badge */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            data-testid="mobile-child-source-chip"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSource(primaryAnchor);
            }}
            aria-label={`Mở đoạn gốc ${unitChip} của thẻ ${node.data.title}`}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-border-accent bg-accent-amber-soft px-2.5 font-mono text-[11.5px] font-medium tabular-nums text-accent-amber-text active:bg-accent-amber active:text-text-on-accent"
          >
            {primaryAnchor ? (
              <Crosshair className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            )}
            <span>{unitChip}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1">
            {reviewStatus !== "unreviewed" ? (
              <span
                className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 font-mono text-[10px] font-medium ${reviewMeta.badgeClass}`}
              >
                {reviewStatus === "verified" ? (
                  <CheckCircle2 className="h-2.5 w-2.5" strokeWidth={1.7} aria-hidden="true" />
                ) : null}
                <span>{reviewMeta.shortLabel}</span>
              </span>
            ) : null}

            {isDuplicateWarning && reviewStatus !== "verified" ? (
              <span className="inline-flex items-center gap-1 rounded-[6px] border border-accent-terracotta/55 bg-accent-terracotta/10 px-2 py-0.5 font-mono text-[10px] font-medium text-accent-terracotta">
                <AlertTriangle className="h-2.5 w-2.5" strokeWidth={1.7} aria-hidden="true" />
                <span>Trùng lặp</span>
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MobileKnowledgeExplorer({
  exploreMode,
  drilldownFocusId,
  detailOpen,
  onExploreModeChange,
  onDrilldownFocusChange,
  onOpenNodeDetail,
  onOpenSource,
}: MobileKnowledgeExplorerProps) {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const synthesisState = useAtlasStore((s) => s.synthesisState);
  const ocrState = useAtlasStore((s) => s.ocrState);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const duplicateWarningsByNodeId = useAtlasStore(
    (s) => s.duplicateWarningsByNodeId,
  );

  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const stopSynthesis = useAtlasStore((s) => s.stopSynthesis);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const runPdfOcr = useAtlasStore((s) => s.runPdfOcr);
  const requestCanvasFit = useAtlasStore((s) => s.requestCanvasFit);
  const relayoutGraph = useAtlasStore((s) => s.relayoutGraph);
  const setZoomTierMode = useAtlasStore((s) => s.setZoomTierMode);
  const isLayouting = useAtlasStore((s) => s.isLayouting);

  const [searchQuery, setSearchQuery] = useState("");
  const [graphViewNonce, setGraphViewNonce] = useState(0);

  const format: DocumentFormat = activeDocument?.format ?? "pdf";
  const hasNodes = Boolean(graph && graph.nodes.length > 0);
  const isStreaming = synthesisState.status === "streaming";
  const isOcrRunning = ocrState.status === "running";

  const scanSummary = useMemo(() => {
    if (activeDocument?.format !== "pdf" || units.length === 0) return null;
    const detection = detectScannedUnits(units);
    const pendingUnits = detection.scannedIndices.filter((unitIdx: number) => {
      const u = units.find((item) => item.unitIndex === unitIdx);
      return u && !u.ocrProcessed;
    });
    if (pendingUnits.length === 0) return null;
    return {
      pendingCount: pendingUnits.length,
      totalPages: units.length,
    };
  }, [activeDocument?.format, units]);

  const drilldown = useMemo(
    () => buildMobileDrilldownView(graph, drilldownFocusId),
    [graph, drilldownFocusId],
  );

  const searchResults = useMemo(() => {
    if (searchQuery.trim().length === 0) return [];
    return filterMobileNodes(graph, {
      query: searchQuery,
      reviewFilter: "all",
      duplicateWarningsByNodeId,
    });
  }, [graph, searchQuery, duplicateWarningsByNodeId]);

  const selectedGraphNode = useMemo(() => {
    if (!selectedNodeId || !graph) return null;
    return graph.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [graph, selectedNodeId]);

  const switchMode = (nextMode: MobileExploreMode) => {
    onExploreModeChange(nextMode);
    if (nextMode === "graph") {
      setGraphViewNonce((prev) => prev + 1);
      setZoomTierMode("auto", 0.68);
    }
  };

  return (
    <div
      data-testid="mobile-knowledge-explorer"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-void"
    >
      {/* Compact Sub-Control Bar: Quick Search + Cards/Graph Toggle */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border-hairline bg-surface-base px-3 py-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-text-tertiary"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <label htmlFor="mobile-explorer-search" className="sr-only">
            Tìm thẻ tri thức trong bản đồ
          </label>
          <input
            id="mobile-explorer-search"
            data-testid="mobile-explorer-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value.trim().length > 0 && exploreMode !== "cards") {
                onExploreModeChange("cards");
              }
            }}
            placeholder="Tìm thẻ..."
            autoComplete="off"
            spellCheck={false}
            className="h-11 w-full rounded-[12px] border border-border-default bg-surface-elevated pr-10 pl-9 text-[14.5px] text-text-primary placeholder:text-text-disabled focus:border-accent-amber"
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              data-testid="mobile-explorer-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-0.5 inline-flex h-10 w-10 items-center justify-center rounded-[10px] text-text-tertiary active:bg-surface-subtle"
            >
              <X className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* 2-Mode Toggle: Thẻ | Sơ đồ */}
        <div
          role="tablist"
          aria-label="Chế độ xem Bản đồ"
          className="grid shrink-0 grid-cols-2 rounded-[12px] border border-border-default bg-surface-elevated p-0.5"
        >
          <button
            type="button"
            role="tab"
            data-testid="mobile-mode-cards-btn"
            aria-selected={exploreMode === "cards"}
            onClick={() => switchMode("cards")}
            className={`inline-flex min-h-[40px] items-center justify-center gap-1 rounded-[9px] px-2.5 text-[13px] font-medium transition-colors ${
              exploreMode === "cards"
                ? "bg-accent-amber-soft text-accent-amber-text"
                : "text-text-secondary"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span>Thẻ</span>
          </button>
          <button
            type="button"
            role="tab"
            data-testid="mobile-mode-graph-btn"
            aria-selected={exploreMode === "graph"}
            onClick={() => switchMode("graph")}
            className={`inline-flex min-h-[40px] items-center justify-center gap-1 rounded-[9px] px-2.5 text-[13px] font-medium transition-colors ${
              exploreMode === "graph"
                ? "bg-accent-amber-soft text-accent-amber-text"
                : "text-text-secondary"
            }`}
          >
            <Network className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span>Sơ đồ</span>
          </button>
        </div>
      </div>

      {/* Streaming Progress Strip */}
      {isStreaming ? (
        <div
          data-testid="mobile-streaming-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-status-streaming/40 bg-surface-elevated px-3.5 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-status-streaming">
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin"
              strokeWidth={1.7}
              aria-hidden="true"
            />
            <span className="truncate font-medium">
              Đang tổng hợp ({synthesisState.nodeCount} thẻ)…
            </span>
          </div>
          <button
            type="button"
            onClick={stopSynthesis}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[8px] border border-status-danger/50 bg-status-danger/10 px-2.5 text-[12.5px] font-medium text-status-danger"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>Dừng</span>
          </button>
        </div>
      ) : null}

      {/* MODE 1: CARDS (Default — Search Results OR Drill-down Hierarchy) */}
      {exploreMode === "cards" ? (
        !hasNodes ? (
          <div
            data-testid="mobile-explorer-empty"
            className="atlas-micro-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4"
          >
            <div className="space-y-4 rounded-[16px] border border-border-default bg-surface-card p-5 shadow-[var(--shadow-elevated)]">
              <div className="inline-flex items-center gap-1.5 rounded-[8px] border border-border-accent bg-accent-amber-soft px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-accent-amber-text">
                <Layers className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>Bản đồ tri thức</span>
              </div>

              <div className="space-y-2">
                <h2 className="font-editorial text-[20px] font-medium leading-[1.3] text-text-primary">
                  {activeDocument
                    ? "Sẵn sàng dựng bản đồ tri thức"
                    : "Bắt đầu với tài liệu của bạn"}
                </h2>
                <p className="text-[15px] leading-[1.55] text-text-secondary">
                  {activeDocument
                    ? `Đã đọc xong ${units.length} ${
                        activeDocument.format === "pdf" ? "trang" : "slide"
                      } từ “${activeDocument.fileName}”. Tạo bản đồ để khám phá luận điểm phân cấp kèm trích dẫn gốc.`
                    : "Mở nhanh tài liệu mẫu 6 slide hoặc tải PDF / PowerPoint để MindAtlas dựng sơ đồ tri thức ngay trên trình duyệt."}
                </p>
              </div>

              {!hasByokKey && freeTrialQuota?.freeTrialEnabled ? (
                <div className="rounded-[12px] border border-border-hairline bg-surface-base px-3.5 py-2.5 font-mono text-[12px] text-text-secondary">
                  Lượt miễn phí hôm nay:{" "}
                  <strong className="font-semibold text-accent-amber-text">
                    {freeTrialQuota.remainingGenerate}/{freeTrialQuota.limitGenerate}
                  </strong>
                </div>
              ) : null}

              {scanSummary ? (
                <div
                  data-testid="mobile-empty-ocr-banner"
                  className="space-y-2.5 rounded-[12px] border border-border-accent bg-accent-amber-soft p-3.5"
                >
                  <div className="flex items-start gap-2 text-[14px] leading-[1.5] text-accent-amber-text">
                    <ScanText
                      className="mt-0.5 h-4 w-4 shrink-0"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    <span>
                      Phát hiện {scanSummary.pendingCount}/{scanSummary.totalPages} trang PDF scan ảnh. Nên chạy OCR trước khi dựng bản đồ.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isOcrRunning}
                    onClick={() => void runPdfOcr()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-border-accent bg-surface-card px-3 text-[14px] font-medium text-accent-amber-text disabled:opacity-50"
                  >
                    {isOcrRunning ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ScanText className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                    )}
                    <span>
                      {isOcrRunning
                        ? `Đang OCR (${ocrState.completed}/${ocrState.total})…`
                        : "OCR bằng Gemini Vision"}
                    </span>
                  </button>
                </div>
              ) : null}

              <div className="space-y-2 pt-1">
                {activeDocument && units.length > 0 ? (
                  <button
                    type="button"
                    data-testid="mobile-generate-atlas-btn"
                    disabled={isStreaming}
                    onClick={() => void generateAtlas({ mode: "initial" })}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent-amber px-4 text-[15px] font-semibold text-text-on-accent active:bg-accent-amber-hover disabled:opacity-50"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>Tạo bản đồ tri thức</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="mobile-load-demo-btn"
                    onClick={() => void loadInstantDemo()}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[12px] bg-accent-amber px-4 text-[15px] font-semibold text-text-on-accent active:bg-accent-amber-hover"
                  >
                    <BookMarked className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    <span>Mở tài liệu mẫu tức thì</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : searchQuery.trim().length > 0 ? (
          /* Flat Cross-Hierarchy Search Results */
          <div
            data-testid="mobile-explorer-search-results"
            className="atlas-micro-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain touch-pan-y p-3.5"
          >
            <div className="flex items-center justify-between px-0.5 font-mono text-[11.5px] text-text-tertiary">
              <span>Kết quả tìm kiếm xuyên tầng</span>
              <span className="tabular-nums">{searchResults.length} thẻ</span>
            </div>

            {searchResults.length === 0 ? (
              <div className="rounded-[16px] border border-border-hairline bg-surface-card p-6 text-center">
                <p className="text-[15px] leading-[1.55] text-text-secondary">
                  Không tìm thấy thẻ nào khớp với “{searchQuery.trim()}”.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="mt-3 inline-flex min-h-[44px] items-center rounded-[10px] border border-border-default bg-surface-elevated px-4 text-[14px] font-medium text-text-primary"
                >
                  Xóa bộ lọc
                </button>
              </div>
            ) : (
              searchResults.map((node) => (
                <ChildNodeRow
                  key={node.id}
                  node={node}
                  format={format}
                  descendantCount={drilldown.descendantCountById[node.id] ?? 0}
                  isDuplicateWarning={Boolean(duplicateWarningsByNodeId[node.id])}
                  onActivate={() => onOpenNodeDetail(node.id, "expanded")}
                  onOpenSource={(anchor) =>
                    onOpenSource({
                      node,
                      documentId: anchor?.documentId ?? node.data.documentId,
                      unitIndex: anchor?.unitIndex ?? node.data.unitRange[0],
                      anchor,
                    })
                  }
                />
              ))
            )}
          </div>
        ) : (
          /* Hierarchical Drill-down View */
          <div
            data-testid="mobile-drilldown-view"
            className="atlas-micro-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y"
          >
            {/* Horizontal Breadcrumb Rail */}
            {drilldown.breadcrumbs.length > 0 ? (
              <nav
                aria-label="Đường dẫn phân cấp"
                data-testid="mobile-breadcrumbs"
                className="mobile-scroll-rail flex items-center gap-1 overflow-x-auto border-b border-border-hairline bg-surface-base/75 px-3.5 py-2"
              >
                {drilldown.breadcrumbs.map((crumb, idx) => {
                  const isCurrent = idx === drilldown.breadcrumbs.length - 1;
                  return (
                    <div
                      key={crumb.id}
                      className="flex shrink-0 items-center gap-1"
                    >
                      {idx > 0 ? (
                        <ChevronRight
                          className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                      ) : null}
                      <button
                        type="button"
                        data-testid={`mobile-breadcrumb-${idx}`}
                        data-node-id={crumb.id}
                        aria-current={isCurrent ? "location" : undefined}
                        onClick={() => onDrilldownFocusChange(crumb.id)}
                        className={`inline-flex min-h-[36px] max-w-[180px] items-center rounded-[8px] px-2 text-[13px] transition-colors ${
                          isCurrent
                            ? "border border-border-accent bg-accent-amber-soft font-semibold text-accent-amber-text"
                            : "text-text-secondary active:bg-surface-subtle"
                        }`}
                      >
                        <span className="truncate">
                          {idx === 0 ? "Tài liệu" : crumb.data.title}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </nav>
            ) : null}

            <div className="space-y-4 p-3.5 pb-6">
              {/* Focus Hero Card */}
              {drilldown.focusNode ? (() => {
                const focus = drilldown.focusNode;
                const kindStyle =
                  MOBILE_KIND_STYLE[focus.data.kind] ?? MOBILE_KIND_STYLE.concept;
                const verification = getNodeVerificationSummary(focus.data);
                const primaryAnchor =
                  verification.primaryAnchor ?? focus.data.anchors[0] ?? null;
                const unitChip = formatMobileAnchorChip(
                  primaryAnchor,
                  format,
                  focus.data.unitRange,
                );
                const reviewStatus: NodeReviewStatus =
                  focus.data.reviewStatus ?? "unreviewed";
                const reviewMeta = REVIEW_STATUS_META[reviewStatus];
                const matchPct =
                  verification.matchScore !== null
                    ? Math.round(verification.matchScore * 100)
                    : null;

                return (
                  <article
                    data-testid="mobile-hero-card"
                    data-node-id={focus.id}
                    className="relative overflow-hidden rounded-[16px] border border-border-default bg-surface-card shadow-[var(--shadow-elevated)]"
                  >
                    <div
                      aria-hidden="true"
                      className={`h-1 w-full ${kindStyle.barClass}`}
                    />
                    <div className="space-y-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 rounded-full ${kindStyle.dotClass}`}
                            aria-hidden="true"
                          />
                          <span
                            className={`font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] ${kindStyle.textClass}`}
                          >
                            {kindStyle.label}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                          {unitChip}
                        </span>
                      </div>

                      <h1 className="font-editorial text-[19px] font-medium leading-[1.3] tracking-[-0.015em] text-text-primary">
                        {focus.data.title}
                      </h1>

                      {focus.data.summary ? (
                        <p className="text-[15px] leading-[1.55] text-text-secondary">
                          {focus.data.summary}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 font-mono text-[10.5px] font-medium ${verification.meta.badgeClass}`}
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

                        {reviewStatus !== "unreviewed" ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 font-mono text-[10.5px] font-medium ${reviewMeta.badgeClass}`}
                          >
                            <span>{reviewMeta.label}</span>
                          </span>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          data-testid="mobile-hero-open-source-btn"
                          onClick={() =>
                            onOpenSource({
                              node: focus,
                              documentId:
                                primaryAnchor?.documentId ?? focus.data.documentId,
                              unitIndex:
                                primaryAnchor?.unitIndex ?? focus.data.unitRange[0],
                              anchor: primaryAnchor,
                            })
                          }
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] bg-accent-amber px-3 text-[13.5px] font-semibold text-text-on-accent active:bg-accent-amber-hover"
                        >
                          <Crosshair
                            className="h-4 w-4 shrink-0"
                            strokeWidth={1.7}
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            Xem đoạn gốc ({unitChip})
                          </span>
                        </button>

                        <button
                          type="button"
                          data-testid="mobile-hero-detail-btn"
                          onClick={() => onOpenNodeDetail(focus.id, "expanded")}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-border-default bg-surface-elevated px-3 text-[13.5px] font-medium text-text-primary active:bg-surface-subtle"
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
              })() : null}

              {/* Direct Children Section */}
              <section aria-label="Các nhánh con trực tiếp" className="space-y-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                    <GitBranch className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                    <span>Nhánh con trực tiếp</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                    {drilldown.children.length} mục
                  </span>
                </div>

                {drilldown.children.length === 0 ? (
                  <div className="rounded-[14px] border border-dashed border-border-default bg-surface-base px-4 py-4 text-center text-[14.5px] leading-[1.55] text-text-tertiary">
                    Nút này là nhánh cuối cùng. Chạm <strong>Chi tiết &amp; Sửa</strong> để đọc trích dẫn đầy đủ hoặc Đào sâu AI.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {drilldown.children.map((child) => {
                      const descCount =
                        drilldown.descendantCountById[child.id] ?? 0;
                      return (
                        <ChildNodeRow
                          key={child.id}
                          node={child}
                          format={format}
                          descendantCount={descCount}
                          isDuplicateWarning={Boolean(
                            duplicateWarningsByNodeId[child.id],
                          )}
                          onActivate={() => {
                            if (descCount > 0) {
                              onDrilldownFocusChange(child.id);
                            } else {
                              onOpenNodeDetail(child.id, "expanded");
                            }
                          }}
                          onOpenSource={(anchor) =>
                            onOpenSource({
                              node: child,
                              documentId:
                                anchor?.documentId ?? child.data.documentId,
                              unitIndex:
                                anchor?.unitIndex ?? child.data.unitRange[0],
                              anchor,
                            })
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Orphan Nodes (surfaced at root level so nothing is ever hidden) */}
              {drilldown.orphanNodes.length > 0 ? (
                <section
                  aria-label="Nút độc lập"
                  data-testid="mobile-orphan-nodes-section"
                  className="space-y-2.5 pt-1"
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                      Nút độc lập
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                      {drilldown.orphanNodes.length} mục
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {drilldown.orphanNodes.map((orphan) => {
                      const descCount =
                        drilldown.descendantCountById[orphan.id] ?? 0;
                      return (
                        <ChildNodeRow
                          key={orphan.id}
                          node={orphan}
                          format={format}
                          descendantCount={descCount}
                          isDuplicateWarning={Boolean(
                            duplicateWarningsByNodeId[orphan.id],
                          )}
                          onActivate={() => {
                            if (descCount > 0) {
                              onDrilldownFocusChange(orphan.id);
                            } else {
                              onOpenNodeDetail(orphan.id, "expanded");
                            }
                          }}
                          onOpenSource={(anchor) =>
                            onOpenSource({
                              node: orphan,
                              documentId:
                                anchor?.documentId ?? orphan.data.documentId,
                              unitIndex:
                                anchor?.unitIndex ?? orphan.data.unitRange[0],
                              anchor,
                            })
                          }
                        />
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        )
      ) : (
        /* MODE 2: GRAPH OVERVIEW (Embedded KnowledgeCanvas + Minimal Floating Controls) */
        <div
          data-testid="mobile-graph-overview"
          className="relative min-h-0 flex-1 overflow-hidden"
        >
          <div className="absolute inset-0">
            <KnowledgeCanvas
              compactMobile
              autoFitNonce={graphViewNonce}
              onMobileNodeTap={(nodeId) => onOpenNodeDetail(nodeId, "peek")}
            />
          </div>

          {hasNodes ? (
            <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 z-20 flex items-center justify-end gap-2">
              <div className="pointer-events-auto flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="mobile-graph-fit-btn"
                  onClick={requestCanvasFit}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-border-default bg-surface-overlay px-3 text-[13px] font-medium text-text-primary shadow-[var(--shadow-elevated)] active:bg-surface-subtle"
                >
                  <Maximize2
                    className="h-4 w-4 text-accent-amber"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <span>Căn vừa khung</span>
                </button>

                <button
                  type="button"
                  data-testid="mobile-graph-relayout-btn"
                  disabled={isLayouting}
                  onClick={() => void relayoutGraph()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-border-default bg-surface-overlay px-3 text-[13px] font-medium text-text-primary shadow-[var(--shadow-elevated)] active:bg-surface-subtle disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${isLayouting ? "animate-spin text-status-streaming" : "text-text-secondary"}`}
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <span>Sắp xếp lại</span>
                </button>
              </div>
            </div>
          ) : null}

          {/* Floating Inspect Bar when a node is selected on canvas & sheet is dismissed */}
          {hasNodes && selectedGraphNode && !detailOpen ? (
            <div className="pointer-events-none absolute right-3 bottom-3 left-3 z-20">
              <button
                type="button"
                data-testid="mobile-graph-inspect-pill"
                onClick={() => onOpenNodeDetail(selectedGraphNode.id, "peek")}
                className="pointer-events-auto flex min-h-[48px] w-full items-center justify-between gap-2 rounded-[14px] border border-border-accent bg-surface-overlay px-3.5 text-left shadow-[var(--shadow-overlay)] active:bg-surface-subtle"
              >
                <span className="min-w-0 truncate text-[14px] font-medium text-text-primary">
                  <span className="text-accent-amber-text">Xem chi tiết: </span>
                  {selectedGraphNode.data.title}
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-accent-amber"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
