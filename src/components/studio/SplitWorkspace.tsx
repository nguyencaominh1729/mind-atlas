"use client";

import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ClipboardCheck,
  Crosshair,
  KeyRound,
  Layers,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import {
  Group,
  Panel,
  Separator,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import { KnowledgeCanvas } from "@/components/canvas/KnowledgeCanvas";
import { SourceReaderPane } from "@/components/reader/SourceReaderPane";
import { AnchorTestBenchPanel } from "@/components/studio/AnchorTestBenchPanel";
import { SynthesisInspector } from "@/components/studio/SynthesisInspector";
import { summarizeGraphReviewStatus } from "@/lib/ai/verification";
import { useAtlasStore, type ReviewFilter } from "@/store/useAtlasStore";

interface SplitWorkspaceProps {
  readerPanelRef: RefObject<PanelImperativeHandle | null>;
  onReaderCollapsedChange: (collapsed: boolean) => void;
}

const COMPACT_MEDIA_QUERY = "(max-width: 1023px)";
const VISIBLE_RIGHT_TABS = ["canvas", "outline"] as const;
type VisibleRightTab = (typeof VISIBLE_RIGHT_TABS)[number];

function subscribeCompactViewport(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(COMPACT_MEDIA_QUERY);
  mql.addEventListener("change", onStoreChange);
  return () => mql.removeEventListener("change", onStoreChange);
}

function getCompactViewportSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(COMPACT_MEDIA_QUERY).matches;
}

function getCompactViewportServerSnapshot(): boolean {
  return false;
}

function formatElapsedSeconds(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function AtlasWorkbenchPane() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const rightPaneTab = useAtlasStore((s) => s.rightPaneTab);
  const synthesisState = useAtlasStore((s) => s.synthesisState);
  const reviewMode = useAtlasStore((s) => s.reviewMode);
  const reviewFilter = useAtlasStore((s) => s.reviewFilter);
  const duplicateWarningsByNodeId = useAtlasStore(
    (s) => s.duplicateWarningsByNodeId,
  );

  const setRightPaneTab = useAtlasStore((s) => s.setRightPaneTab);
  const toggleReviewMode = useAtlasStore((s) => s.toggleReviewMode);
  const setReviewFilter = useAtlasStore((s) => s.setReviewFilter);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const stopSynthesis = useAtlasStore((s) => s.stopSynthesis);
  const clearSynthesisError = useAtlasStore((s) => s.clearSynthesisError);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);

  const [liveTickMs, setLiveTickMs] = useState<number>(0);

  const tabCanvasId = useId();
  const tabOutlineId = useId();

  const canvasTabRef = useRef<HTMLButtonElement | null>(null);
  const outlineTabRef = useRef<HTMLButtonElement | null>(null);

  const isStreaming = synthesisState.status === "streaming";
  const hasNodes = (graph?.nodes.length ?? 0) > 0;

  const reviewStats = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    const base = summarizeGraphReviewStatus(nodes);
    const potentialDuplicates = Object.keys(duplicateWarningsByNodeId).length;
    return {
      ...base,
      potentialDuplicates,
    };
  }, [graph, duplicateWarningsByNodeId]);

  const needsAttentionCount = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    let count = 0;
    for (const node of nodes) {
      const st = node.data.reviewStatus ?? "unreviewed";
      const hasDupWarn =
        Boolean(duplicateWarningsByNodeId[node.id]) && st !== "verified";
      if (
        st === "needs_edit" ||
        st === "unsupported" ||
        st === "duplicate" ||
        hasDupWarn
      ) {
        count++;
      }
    }
    return count;
  }, [graph, duplicateWarningsByNodeId]);

  useEffect(() => {
    if (!isStreaming || !synthesisState.startedAt) return;
    const start = synthesisState.startedAt;
    const interval = window.setInterval(() => {
      setLiveTickMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(interval);
  }, [isStreaming, synthesisState.startedAt]);

  const displayedElapsedMs = isStreaming
    ? Math.max(liveTickMs, synthesisState.elapsedMs)
    : synthesisState.elapsedMs;

  const focusTabButton = (tab: VisibleRightTab) => {
    if (tab === "canvas") canvasTabRef.current?.focus();
    else outlineTabRef.current?.focus();
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIdx = VISIBLE_RIGHT_TABS.indexOf(
      rightPaneTab === "outline" ? "outline" : "canvas",
    );
    let nextTab: VisibleRightTab | null = null;

    if (event.key === "ArrowRight") {
      nextTab = VISIBLE_RIGHT_TABS[(currentIdx + 1) % VISIBLE_RIGHT_TABS.length];
    } else if (event.key === "ArrowLeft") {
      nextTab =
        VISIBLE_RIGHT_TABS[
          (currentIdx - 1 + VISIBLE_RIGHT_TABS.length) % VISIBLE_RIGHT_TABS.length
        ];
    } else if (event.key === "Home") {
      nextTab = VISIBLE_RIGHT_TABS[0];
    } else if (event.key === "End") {
      nextTab = VISIBLE_RIGHT_TABS[VISIBLE_RIGHT_TABS.length - 1];
    }

    if (nextTab) {
      event.preventDefault();
      setRightPaneTab(nextTab);
      focusTabButton(nextTab);
    }
  };

  return (
    <section
      aria-label="Không gian Bản đồ Tri thức MindAtlas"
      className="flex h-full min-w-0 flex-col overflow-hidden bg-surface-void"
    >
      {/* Clean 42px Right-Pane Header: Bản đồ | Dàn ý + Tạo bản đồ / Dừng / Thử lại */}
      <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
        <div
          role="tablist"
          aria-label="Chế độ xem bản đồ tri thức"
          onKeyDown={handleTabKeyDown}
          className="flex h-[42px] items-stretch gap-1"
        >
          <button
            ref={canvasTabRef}
            id={tabCanvasId}
            data-testid="tab-canvas"
            type="button"
            role="tab"
            aria-selected={rightPaneTab === "canvas"}
            tabIndex={rightPaneTab === "outline" ? -1 : 0}
            onClick={() => setRightPaneTab("canvas")}
            className={`studio-tab inline-flex items-center gap-1.5 px-3 text-[13px] font-medium transition-colors ${
              rightPaneTab === "canvas"
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Network className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            <span>Bản đồ</span>
            {hasNodes ? (
              <span className="rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular-nums text-text-secondary">
                {graph?.nodes.length}
              </span>
            ) : null}
          </button>

          <button
            ref={outlineTabRef}
            id={tabOutlineId}
            data-testid="tab-outline"
            type="button"
            role="tab"
            aria-selected={rightPaneTab === "outline"}
            tabIndex={rightPaneTab === "outline" ? 0 : -1}
            onClick={() => setRightPaneTab("outline")}
            className={`studio-tab inline-flex items-center gap-1.5 px-3 text-[13px] font-medium transition-colors ${
              rightPaneTab === "outline"
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            <span>Dàn ý</span>
          </button>
        </div>

        {/* Live Synthesis & Review Mode Controls */}
        <div className="flex items-center gap-2 py-1.5">
          {hasNodes && !isStreaming ? (
            <button
              type="button"
              data-testid="review-mode-toggle"
              aria-pressed={reviewMode}
              onClick={toggleReviewMode}
              title={
                reviewMode
                  ? "Đang bật Chế độ kiểm duyệt — bấm để tắt"
                  : "Bật Chế độ kiểm duyệt để đánh dấu nhanh độ chính xác từng thẻ"
              }
              className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors ${
                reviewMode
                  ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                  : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <span>Kiểm duyệt</span>
              <span className="rounded-[4px] bg-surface-subtle px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums text-text-primary">
                {reviewStats.verified}/{reviewStats.total}
              </span>
            </button>
          ) : null}

          {isStreaming ? (
            <>
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-[6px] border border-status-streaming/50 bg-surface-elevated px-2.5 py-1 font-mono text-[11.5px] tabular-nums text-text-secondary"
              >
                <span
                  className="h-2 w-2 rounded-full bg-status-streaming"
                  aria-hidden="true"
                />
                <span>
                  Đang tạo · {synthesisState.nodeCount} thẻ ·{" "}
                  {synthesisState.edgeCount} liên kết ·{" "}
                  {formatElapsedSeconds(displayedElapsedMs)}
                </span>
              </div>

              <button
                type="button"
                onClick={stopSynthesis}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-status-danger/60 bg-surface-elevated px-2.5 text-[12.5px] font-medium text-status-danger transition-colors hover:bg-status-danger/10"
              >
                <Square className="h-3 w-3 fill-current" strokeWidth={1.5} aria-hidden="true" />
                Dừng
              </button>
            </>
          ) : synthesisState.status === "error" ? (
            <button
              type="button"
              disabled={!activeDocument || units.length === 0}
              onClick={() => void generateAtlas({ mode: "initial" })}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCw className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              Thử lại
            </button>
          ) : (
            <button
              type="button"
              data-testid="generate-atlas-btn"
              disabled={!activeDocument || units.length === 0}
              onClick={() => void generateAtlas({ mode: "initial" })}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {hasNodes ? (
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} aria-hidden="true" />
              )}
              <span>{hasNodes ? "Tạo lại bản đồ" : "Tạo bản đồ"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Review Mode Strip (shown on both Bản đồ & Dàn ý when Chế độ kiểm duyệt is active) */}
      {reviewMode && hasNodes ? (
        <div
          data-testid="review-mode-bar"
          role="region"
          aria-label="Thanh trạng thái Chế độ kiểm duyệt"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-accent bg-surface-overlay px-3.5 py-2"
        >
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span
              data-testid="review-progress-counter"
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-status-success/50 bg-status-success/10 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-status-success"
            >
              Đã kiểm chứng: {reviewStats.verified} / {reviewStats.total} nút
            </span>
            {reviewStats.needsEdit > 0 ? (
              <span className="font-mono text-[10.5px] tabular-nums text-accent-amber-text">
                · {reviewStats.needsEdit} cần sửa
              </span>
            ) : null}
            {reviewStats.unsupported > 0 ? (
              <span className="font-mono text-[10.5px] tabular-nums text-status-danger">
                · {reviewStats.unsupported} thiếu căn cứ
              </span>
            ) : null}
            {reviewStats.duplicate > 0 ? (
              <span className="font-mono text-[10.5px] tabular-nums text-accent-terracotta">
                · {reviewStats.duplicate} trùng lặp
              </span>
            ) : null}
            {reviewStats.potentialDuplicates > 0 ? (
              <span className="font-mono text-[10.5px] tabular-nums text-accent-terracotta">
                · {reviewStats.potentialDuplicates} trùng lặp tiềm năng
              </span>
            ) : null}
          </div>

          <div
            role="group"
            aria-label="Lọc nhanh nút kiểm duyệt"
            className="flex flex-wrap items-center gap-1"
          >
            {(
              [
                ["all", "Tất cả", reviewStats.total],
                ["unreviewed", "Chưa duyệt", reviewStats.unreviewed],
                ["needs_attention", "Cần xem lại", needsAttentionCount],
                ["verified", "Chính xác", reviewStats.verified],
              ] as ReadonlyArray<readonly [ReviewFilter, string, number]>
            ).map(([filterKey, label, count]) => {
              const active = reviewFilter === filterKey;
              return (
                <button
                  key={filterKey}
                  type="button"
                  data-testid={`review-filter-${filterKey}`}
                  aria-pressed={active}
                  onClick={() => setReviewFilter(filterKey)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-medium tabular-nums transition-colors ${
                    active
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                      : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[10px] opacity-80">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Inline synthesis error strip visible on Bản đồ tab */}
      {rightPaneTab === "canvas" &&
      synthesisState.status === "error" &&
      synthesisState.errorMessage ? (
        <div
          role="alert"
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-surface-overlay px-3.5 py-2 text-[13px] ${
            synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
              ? "border-border-accent"
              : "border-status-danger/50"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-text-secondary">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${
                synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "text-accent-amber"
                  : "text-status-danger"
              }`}
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <span
              className={
                synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "leading-[1.45]"
                  : "truncate"
              }
            >
              {synthesisState.errorMessage}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {synthesisState.errorCode === "MISSING_API_KEY" ||
            synthesisState.errorCode === "INVALID_API_KEY" ||
            synthesisState.errorCode === "FREE_QUOTA_EXCEEDED" ? (
              <button
                type="button"
                onClick={() => setByokModalOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-[5px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent hover:bg-accent-amber-hover"
              >
                <KeyRound className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                {synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "Nhập API Key cá nhân"
                  : "API Key"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={clearSynthesisError}
              aria-label="Đóng thông báo lỗi"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Panel 1: Bản đồ (Infinite Knowledge Canvas) */}
      {rightPaneTab === "canvas" ? (
        <div
          role="tabpanel"
          aria-labelledby={tabCanvasId}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <KnowledgeCanvas />
        </div>
      ) : null}

      {/* Panel 2: Dàn ý (Hierarchical Outline) */}
      {rightPaneTab === "outline" ? (
        <div
          role="tabpanel"
          aria-labelledby={tabOutlineId}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <SynthesisInspector embedded />
        </div>
      ) : null}

      {/* Dev-only Panel: Anchor Bench (hidden from main tabs; opened exclusively via Ctrl+K) */}
      {rightPaneTab === "bench" ? (
        <div
          data-testid="anchor-bench-view"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-accent bg-accent-amber-soft px-3.5 py-2">
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-accent-amber-text">
              <Crosshair className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <span>Anchor Bench · Công cụ kiểm tra tọa độ trích dẫn (Dev)</span>
            </div>
            <button
              type="button"
              onClick={() => setRightPaneTab("canvas")}
              className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-border-default bg-surface-elevated px-2.5 text-[12px] font-medium text-text-primary transition-colors hover:border-border-strong hover:bg-surface-subtle"
            >
              <ArrowLeft className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
              Quay lại Bản đồ
            </button>
          </div>
          <div className="studio-scroll min-h-0 flex-1 overflow-auto">
            <AnchorTestBenchPanel />
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function SplitWorkspace({
  readerPanelRef,
  onReaderCollapsedChange,
}: SplitWorkspaceProps) {
  const isCompactViewport = useSyncExternalStore(
    subscribeCompactViewport,
    getCompactViewportSnapshot,
    getCompactViewportServerSnapshot,
  );
  const compactActivePane = useAtlasStore((s) => s.compactActivePane);
  const setCompactActivePane = useAtlasStore((s) => s.setCompactActivePane);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const unitsCount = useAtlasStore((s) => s.units.length);
  const nodeCount = useAtlasStore((s) => s.graph?.nodes.length ?? 0);

  const compactReaderTabId = useId();
  const compactAtlasTabId = useId();

  // Compact mode (< 1024px): smooth 2-mode switcher bar instead of squeezed dual panes
  if (isCompactViewport) {
    const unitBadge =
      unitsCount > 0
        ? activeDocument?.format === "pptx"
          ? `sl. ${String(activeUnitIndex).padStart(2, "0")}/${unitsCount}`
          : `tr. ${activeUnitIndex}/${unitsCount}`
        : null;

    return (
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          data-testid="compact-workspace-switcher"
          role="tablist"
          aria-label="Chuyển giữa Tài liệu gốc và Bản đồ tri thức"
          className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-border-hairline bg-surface-base px-3 py-2"
        >
          <button
            id={compactReaderTabId}
            data-testid="compact-tab-reader"
            type="button"
            role="tab"
            aria-selected={compactActivePane === "reader"}
            onClick={() => setCompactActivePane("reader")}
            className={`inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[7px] border px-2 text-[12.5px] font-medium transition-colors duration-100 sm:gap-2 sm:px-3 sm:text-[13px] ${
              compactActivePane === "reader"
                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
            }`}
          >
            <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span className="truncate">Tài liệu gốc</span>
            {unitBadge ? (
              <span className="shrink-0 rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-text-secondary sm:text-[10.5px]">
                {unitBadge}
              </span>
            ) : null}
          </button>

          <button
            id={compactAtlasTabId}
            data-testid="compact-tab-atlas"
            type="button"
            role="tab"
            aria-selected={compactActivePane === "atlas"}
            onClick={() => setCompactActivePane("atlas")}
            className={`inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[7px] border px-2 text-[12.5px] font-medium transition-colors duration-100 sm:gap-2 sm:px-3 sm:text-[13px] ${
              compactActivePane === "atlas"
                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
            }`}
          >
            <Network className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span className="truncate">Bản đồ tri thức</span>
            {nodeCount > 0 ? (
              <span className="shrink-0 rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-text-secondary sm:text-[10.5px]">
                {nodeCount}
              </span>
            ) : null}
          </button>
        </div>

        <div
          role="tabpanel"
          aria-labelledby={compactReaderTabId}
          hidden={compactActivePane !== "reader"}
          className={
            compactActivePane === "reader"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <SourceReaderPane />
        </div>

        <div
          role="tabpanel"
          aria-labelledby={compactAtlasTabId}
          hidden={compactActivePane !== "atlas"}
          className={
            compactActivePane === "atlas"
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden"
          }
        >
          <AtlasWorkbenchPane />
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1 overflow-hidden">
      <Group
        id="mindatlas-studio-split"
        orientation="horizontal"
        className="h-full w-full"
      >
        <Panel
          id="source-reader"
          panelRef={readerPanelRef}
          defaultSize="38%"
          minSize="26%"
          maxSize="58%"
          collapsible
          collapsedSize="0%"
          onResize={(size) => {
            onReaderCollapsedChange(size.asPercentage < 1);
          }}
        >
          <SourceReaderPane />
        </Panel>

        <Separator
          id="studio-split-separator"
          className="studio-resize-separator"
          aria-label="Điều chỉnh độ rộng giữa tài liệu gốc và bản đồ tri thức"
        />

        <Panel id="knowledge-canvas" defaultSize="62%" minSize="42%">
          <AtlasWorkbenchPane />
        </Panel>
      </Group>
    </main>
  );
}
