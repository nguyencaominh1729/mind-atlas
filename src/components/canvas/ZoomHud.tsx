"use client";

import { useReactFlow, useViewportStore } from "@xyflow/react";
import {
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import {
  ZOOM_TIER_META,
  ZOOM_TIER_TARGET_ZOOM,
  type ZoomTier,
} from "@/lib/layout/semantic-zoom";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasFlowEdge, AtlasFlowNode } from "@/types/atlas";

interface ZoomHudProps {
  showMiniMap: boolean;
  onToggleMiniMap: () => void;
  onAfterRelayout?: () => void;
}

const TIERS: readonly ZoomTier[] = ["macro", "meso", "micro"];

function getMotionDuration(defaultMs: number): number {
  if (typeof window === "undefined") return 0;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : defaultMs;
}

/**
 * Minimalist floating Editorial HUD built with WCAG 2.2 toolbar semantics
 * (`role="toolbar"`, `role="group"`, `focusgroup="toolbar wrap"` + roving
 * tabindex fallback). Subscribes to live zoom solely inside this HUD so nodes
 * remain untouched during continuous zooming.
 */
export function ZoomHud({
  showMiniMap,
  onToggleMiniMap,
  onAfterRelayout,
}: ZoomHudProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const zoom = useViewportStore((s) => s.transform[2]);
  const zoomTier = useAtlasStore((s) => s.zoomTier);
  const isLayouting = useAtlasStore((s) => s.isLayouting);
  const isStreaming = useAtlasStore((s) => s.synthesisState.status === "streaming");
  const canUndo = useAtlasStore((s) => s.graphHistory.past.length > 0);
  const canRedo = useAtlasStore((s) => s.graphHistory.future.length > 0);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const syncZoomTier = useAtlasStore((s) => s.syncZoomTier);
  const relayoutGraph = useAtlasStore((s) => s.relayoutGraph);
  const undoGraph = useAtlasStore((s) => s.undoGraph);
  const redoGraph = useAtlasStore((s) => s.redoGraph);
  const addManualNode = useAtlasStore((s) => s.addManualNode);
  const { zoomIn, zoomOut, zoomTo, fitView, screenToFlowPosition } = useReactFlow<
    AtlasFlowNode,
    AtlasFlowEdge
  >();

  // Roving tabindex fallback only when native `focusgroup` is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    if ("focusGroup" in HTMLElement.prototype) return;

    const getButtons = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));

    const initial = getButtons();
    initial.forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1;
    });

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement)) return;
      const buttons = getButtons();
      if (!buttons.includes(target)) return;
      buttons.forEach((btn) => {
        btn.tabIndex = btn === target ? 0 : -1;
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const buttons = getButtons();
      const currentIdx = buttons.findIndex((b) => b === document.activeElement);
      if (currentIdx === -1) return;

      const rtl = getComputedStyle(bar).direction === "rtl";
      let nextIdx: number | null = null;

      if (event.key === "ArrowRight") {
        nextIdx = (currentIdx + (rtl ? -1 : 1) + buttons.length) % buttons.length;
      } else if (event.key === "ArrowLeft") {
        nextIdx = (currentIdx + (rtl ? 1 : -1) + buttons.length) % buttons.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = buttons.length - 1;
      }

      if (nextIdx !== null) {
        event.preventDefault();
        buttons.forEach((btn, idx) => {
          btn.tabIndex = idx === nextIdx ? 0 : -1;
        });
        buttons[nextIdx]?.focus();
      }
    };

    bar.addEventListener("focusin", handleFocusIn);
    bar.addEventListener("keydown", handleKeyDown);
    return () => {
      bar.removeEventListener("focusin", handleFocusIn);
      bar.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleSelectTier = useCallback(
    (tier: ZoomTier) => {
      const targetZoom = ZOOM_TIER_TARGET_ZOOM[tier];
      syncZoomTier(targetZoom, true);
      void zoomTo(targetZoom, { duration: getMotionDuration(260) });
    },
    [syncZoomTier, zoomTo],
  );

  const handleZoomOut = useCallback(() => {
    void zoomOut({ duration: getMotionDuration(180) });
  }, [zoomOut]);

  const handleZoomIn = useCallback(() => {
    void zoomIn({ duration: getMotionDuration(180) });
  }, [zoomIn]);

  const handleFitView = useCallback(() => {
    void fitView({
      padding: 0.14,
      duration: getMotionDuration(320),
      maxZoom: 1.0,
    });
  }, [fitView]);

  const handleRelayoutAll = useCallback(async () => {
    if (isLayouting) return;
    await relayoutGraph({ resetPinned: true });
    onAfterRelayout?.();
  }, [isLayouting, relayoutGraph, onAfterRelayout]);

  const handleUndo = useCallback(() => {
    if (!canUndo || isLayouting || isStreaming) return;
    undoGraph();
  }, [canUndo, isLayouting, isStreaming, undoGraph]);

  const handleRedo = useCallback(() => {
    if (!canRedo || isLayouting || isStreaming) return;
    redoGraph();
  }, [canRedo, isLayouting, isStreaming, redoGraph]);

  const handleAddNode = useCallback(() => {
    if (isStreaming) return;
    let preferredPosition: { x: number; y: number } | undefined;
    if (!selectedNodeId && typeof document !== "undefined") {
      const canvasEl = document.querySelector<HTMLElement>("[data-testid='knowledge-canvas']");
      if (canvasEl) {
        const rect = canvasEl.getBoundingClientRect();
        preferredPosition = screenToFlowPosition({
          x: rect.left + rect.width * 0.5,
          y: rect.top + rect.height * 0.45,
        });
      }
    }
    addManualNode({
      parentId: selectedNodeId,
      position: preferredPosition,
      pinnedPosition: true,
      openEditor: true,
    });
  }, [isStreaming, selectedNodeId, screenToFlowPosition, addManualNode]);

  const zoomPercent = Math.round((Number.isFinite(zoom) ? zoom : 0.8) * 100);
  const currentMeta = ZOOM_TIER_META[zoomTier];

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Điều khiển Semantic Zoom và bố cục Knowledge Canvas"
      {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
      className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-[8px] border border-border-default bg-surface-elevated px-1.5 py-1 shadow-[0_12px_32px_rgba(0,0,0,0.42)]"
    >
      {/* Semantic Zoom Tier Switcher */}
      <div
        role="group"
        aria-label="Tầng Semantic Zoom"
        className="flex items-center gap-0.5"
      >
        {TIERS.map((tier) => {
          const meta = ZOOM_TIER_META[tier];
          const isCurrent = zoomTier === tier;
          return (
            <button
              key={tier}
              type="button"
              aria-pressed={isCurrent}
              title={meta.description}
              onClick={() => handleSelectTier(tier)}
              className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] border border-transparent px-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-text-tertiary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-pressed:border-border-accent aria-pressed:bg-accent-amber-soft aria-pressed:text-accent-amber"
            >
              {meta.label}
            </button>
          );
        })}
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-0.5 h-4 border-l border-border-hairline"
      />

      {/* Zoom Step Controls + Live Percentage */}
      <div
        role="group"
        aria-label="Thu phóng tỷ lệ"
        className="flex items-center gap-0.5"
      >
        <button
          type="button"
          onClick={handleZoomOut}
          aria-label="Thu nhỏ canvas"
          title="Thu nhỏ (-)"
          className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <span
          data-testid="canvas-zoom-readout"
          className="inline-flex min-w-[92px] items-center justify-center gap-1 px-1.5 font-mono text-[11px] font-medium tabular-nums text-text-primary select-none"
        >
          <span>{zoomPercent}%</span>
          <span className="text-text-tertiary" aria-hidden="true">
            ·
          </span>
          <span className="text-accent-amber">{currentMeta.code}</span>
        </span>

        <button
          type="button"
          onClick={handleZoomIn}
          aria-label="Phóng to canvas"
          title="Phóng to (+)"
          className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={handleFitView}
          aria-label="Vừa khung toàn bộ bản đồ tri thức"
          title="Vừa khung toàn bộ bản đồ (0)"
          className="inline-flex min-h-[26px] min-w-[26px] items-center gap-1 rounded-[5px] px-2 font-mono text-[10.5px] font-medium text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
        >
          <Maximize2 className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
          <span>Fit</span>
        </button>
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-0.5 h-4 border-l border-border-hairline"
      />

      {/* Direct Graph Editing: Undo / Redo / + Thêm nút */}
      <div
        role="group"
        aria-label="Lịch sử hoàn tác và thêm nút mới"
        className="flex items-center gap-0.5"
      >
        <button
          type="button"
          data-testid="hud-undo-btn"
          aria-disabled={!canUndo || isLayouting || isStreaming || undefined}
          onClick={handleUndo}
          aria-label="Hoàn tác thao tác đồ thị"
          title="Hoàn tác (Ctrl+Z)"
          className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-35"
        >
          <Undo2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="hud-redo-btn"
          aria-disabled={!canRedo || isLayouting || isStreaming || undefined}
          onClick={handleRedo}
          aria-label="Làm lại thao tác đồ thị"
          title="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
          className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-35"
        >
          <Redo2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="hud-add-node-btn"
          aria-disabled={isStreaming || undefined}
          onClick={handleAddNode}
          aria-label="Thêm nút tri thức mới vào đồ thị"
          title="Thêm nút tri thức mới (gắn vào nút đang chọn hoặc gần khung nhìn)"
          className="inline-flex min-h-[26px] items-center gap-1 rounded-[5px] border border-border-accent/70 bg-accent-amber-soft px-2 font-mono text-[10.5px] font-medium text-accent-amber transition-colors duration-100 hover:bg-accent-amber hover:text-text-on-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
        >
          <Plus className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
          <span>Thêm nút</span>
        </button>
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-0.5 h-4 border-l border-border-hairline"
      />

      {/* ELK Re-layout All & MiniMap Toggle */}
      <div
        role="group"
        aria-label="Bố cục tự động và bản đồ thu nhỏ"
        className="flex items-center gap-0.5"
      >
        <button
          type="button"
          aria-disabled={isLayouting || undefined}
          onClick={() => void handleRelayoutAll()}
          aria-label="Sắp xếp lại toàn bộ bố cục bằng ELK (bỏ ghim vị trí)"
          title="Re-layout All — sắp xếp lại toàn bộ bằng ELK"
          className="inline-flex min-h-[26px] min-w-[26px] items-center gap-1 rounded-[5px] px-2 font-mono text-[10.5px] font-medium text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:opacity-50"
        >
          <LayoutGrid className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
          <span>{isLayouting ? "Laying out…" : "Re-layout"}</span>
        </button>

        <button
          type="button"
          aria-pressed={showMiniMap}
          onClick={onToggleMiniMap}
          aria-label="Bật hoặc tắt bản đồ thu nhỏ MiniMap"
          title="Bản đồ thu nhỏ MiniMap"
          className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] border border-transparent text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-pressed:border-border-accent aria-pressed:bg-accent-amber-soft aria-pressed:text-accent-amber"
        >
          <MapIcon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
