"use client";

import {
  AlertTriangle,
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
import { useEffect, useId, useRef, useState, type RefObject } from "react";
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
import { useAtlasStore, type StudioRightTab } from "@/store/useAtlasStore";

interface SplitWorkspaceProps {
  readerPanelRef: RefObject<PanelImperativeHandle | null>;
  onReaderCollapsedChange: (collapsed: boolean) => void;
}

const RIGHT_TABS: readonly StudioRightTab[] = ["canvas", "outline", "bench"];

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

  const setRightPaneTab = useAtlasStore((s) => s.setRightPaneTab);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const stopSynthesis = useAtlasStore((s) => s.stopSynthesis);
  const clearSynthesisError = useAtlasStore((s) => s.clearSynthesisError);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);

  const [liveTickMs, setLiveTickMs] = useState<number>(0);

  const tabCanvasId = useId();
  const tabOutlineId = useId();
  const tabBenchId = useId();

  const canvasTabRef = useRef<HTMLButtonElement | null>(null);
  const outlineTabRef = useRef<HTMLButtonElement | null>(null);
  const benchTabRef = useRef<HTMLButtonElement | null>(null);

  const isStreaming = synthesisState.status === "streaming";
  const hasNodes = (graph?.nodes.length ?? 0) > 0;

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

  const focusTabButton = (tab: StudioRightTab) => {
    if (tab === "canvas") canvasTabRef.current?.focus();
    else if (tab === "outline") outlineTabRef.current?.focus();
    else benchTabRef.current?.focus();
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = RIGHT_TABS.indexOf(rightPaneTab);
    let nextTab: StudioRightTab | null = null;

    if (event.key === "ArrowRight") {
      nextTab = RIGHT_TABS[(idx + 1) % RIGHT_TABS.length];
    } else if (event.key === "ArrowLeft") {
      nextTab = RIGHT_TABS[(idx - 1 + RIGHT_TABS.length) % RIGHT_TABS.length];
    } else if (event.key === "Home") {
      nextTab = RIGHT_TABS[0];
    } else if (event.key === "End") {
      nextTab = RIGHT_TABS[RIGHT_TABS.length - 1];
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
      {/* Unified 40px Right-Pane Header: Canvas | Outline | Anchor Bench + Generate / Stop / Retry */}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
        <div
          role="tablist"
          aria-label="Chế độ xem Bản đồ Tri thức"
          onKeyDown={handleTabKeyDown}
          className="flex h-10 items-stretch gap-1"
        >
          <button
            ref={canvasTabRef}
            id={tabCanvasId}
            type="button"
            role="tab"
            aria-selected={rightPaneTab === "canvas"}
            tabIndex={rightPaneTab === "canvas" ? 0 : -1}
            onClick={() => setRightPaneTab("canvas")}
            className={`studio-tab inline-flex items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors ${
              rightPaneTab === "canvas"
                ? "text-text-primary"
                : "text-text-tertiary hover:text-text-secondary"
            }`}
          >
            <Network className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Canvas</span>
            {hasNodes ? (
              <span className="rounded-[4px] bg-surface-subtle px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-text-secondary">
                {graph?.nodes.length}
              </span>
            ) : null}
          </button>

          <button
            ref={outlineTabRef}
            id={tabOutlineId}
            type="button"
            role="tab"
            aria-selected={rightPaneTab === "outline"}
            tabIndex={rightPaneTab === "outline" ? 0 : -1}
            onClick={() => setRightPaneTab("outline")}
            className={`studio-tab inline-flex items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors ${
              rightPaneTab === "outline"
                ? "text-text-primary"
                : "text-text-tertiary hover:text-text-secondary"
            }`}
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Outline</span>
          </button>

          <button
            ref={benchTabRef}
            id={tabBenchId}
            type="button"
            role="tab"
            aria-selected={rightPaneTab === "bench"}
            tabIndex={rightPaneTab === "bench" ? 0 : -1}
            onClick={() => setRightPaneTab("bench")}
            className={`studio-tab inline-flex items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors ${
              rightPaneTab === "bench"
                ? "text-text-primary"
                : "text-text-tertiary hover:text-text-secondary"
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Anchor Bench</span>
          </button>
        </div>

        {/* Live Synthesis Controls (Generate Atlas / Stop / Retry) */}
        <div className="flex items-center gap-2 py-1.5">
          {isStreaming ? (
            <>
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-[6px] border border-status-streaming/50 bg-surface-elevated px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-secondary"
              >
                <span
                  className="h-2 w-2 rounded-full bg-status-streaming"
                  aria-hidden="true"
                />
                <span>
                  Streaming · {synthesisState.nodeCount} nút ·{" "}
                  {synthesisState.edgeCount} cạnh ·{" "}
                  {formatElapsedSeconds(displayedElapsedMs)}
                </span>
              </div>

              <button
                type="button"
                onClick={stopSynthesis}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-status-danger/60 bg-surface-elevated px-2.5 text-[12px] font-medium text-status-danger transition-colors hover:bg-status-danger/15"
              >
                <Square className="h-3 w-3 fill-current" strokeWidth={1.5} aria-hidden="true" />
                Stop
              </button>
            </>
          ) : synthesisState.status === "error" ? (
            <button
              type="button"
              disabled={!activeDocument || units.length === 0}
              onClick={() => void generateAtlas({ mode: "initial" })}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Retry
            </button>
          ) : (
            <button
              type="button"
              disabled={!activeDocument || units.length === 0}
              onClick={() => void generateAtlas({ mode: "initial" })}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {hasNodes ? (
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>Generate Atlas</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline synthesis error strip visible on Canvas tab */}
      {rightPaneTab === "canvas" &&
      synthesisState.status === "error" &&
      synthesisState.errorMessage ? (
        <div
          role="alert"
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-surface-overlay px-3 py-2 text-[12px] ${
            synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
              ? "border-border-accent"
              : "border-status-danger/50"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-text-secondary">
            <AlertTriangle
              className={`h-3.5 w-3.5 shrink-0 ${
                synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "text-accent-amber"
                  : "text-status-danger"
              }`}
              strokeWidth={1.5}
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
                className="inline-flex h-6 items-center gap-1 rounded-[4px] bg-accent-amber px-2 text-[11px] font-medium text-text-on-accent hover:bg-accent-amber-hover"
              >
                <KeyRound className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                {synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "Nhập API Key (BYOK)"
                  : "API Key"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={clearSynthesisError}
              aria-label="Đóng cảnh báo lỗi tổng hợp"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Tab Panel 1: Infinite Knowledge Canvas (Default Primary View) */}
      {rightPaneTab === "canvas" ? (
        <div
          role="tabpanel"
          aria-labelledby={tabCanvasId}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <KnowledgeCanvas />
        </div>
      ) : null}

      {/* Tab Panel 2: Hierarchical Outline (Stage 2 SynthesisInspector) */}
      {rightPaneTab === "outline" ? (
        <div
          role="tabpanel"
          aria-labelledby={tabOutlineId}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <SynthesisInspector embedded />
        </div>
      ) : null}

      {/* Tab Panel 3: Stage 1 Anchor Verification Bench */}
      {rightPaneTab === "bench" ? (
        <div
          role="tabpanel"
          aria-labelledby={tabBenchId}
          className="studio-scroll min-h-0 flex-1 overflow-auto"
        >
          <AnchorTestBenchPanel />
        </div>
      ) : null}
    </section>
  );
}

export function SplitWorkspace({
  readerPanelRef,
  onReaderCollapsedChange,
}: SplitWorkspaceProps) {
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
          aria-label="Điều chỉnh độ rộng giữa trình đọc tài liệu và bản đồ tri thức"
        />

        <Panel id="atlas-workbench" minSize="32%">
          <AtlasWorkbenchPane />
        </Panel>
      </Group>
    </main>
  );
}
