"use client";

import { useReactFlow, useViewportStore } from "@xyflow/react";
import {
  HelpCircle,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ZOOM_TIER_META,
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
 * tabindex fallback). Supports both automatic Semantic Zoom and explicit
 * one-click display tier locks (Tổng quan / Tóm tắt / Chi tiết).
 */
export function ZoomHud({
  showMiniMap,
  onToggleMiniMap,
  onAfterRelayout,
}: ZoomHudProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [showTierHelp, setShowTierHelp] = useState(false);
  const helpRegionId = useId();

  const zoom = useViewportStore((s) => s.transform[2]);
  const zoomTier = useAtlasStore((s) => s.zoomTier);
  const zoomTierMode = useAtlasStore((s) => s.zoomTierMode);
  const isLayouting = useAtlasStore((s) => s.isLayouting);
  const isStreaming = useAtlasStore((s) => s.synthesisState.status === "streaming");
  const canUndo = useAtlasStore((s) => s.graphHistory.past.length > 0);
  const canRedo = useAtlasStore((s) => s.graphHistory.future.length > 0);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);

  const setZoomTierMode = useAtlasStore((s) => s.setZoomTierMode);
  const relayoutGraph = useAtlasStore((s) => s.relayoutGraph);
  const undoGraph = useAtlasStore((s) => s.undoGraph);
  const redoGraph = useAtlasStore((s) => s.redoGraph);
  const addManualNode = useAtlasStore((s) => s.addManualNode);

  const { zoomIn, zoomOut, fitView, screenToFlowPosition } = useReactFlow<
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

  // Dismiss inline help tip on Escape
  useEffect(() => {
    if (!showTierHelp) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowTierHelp(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [showTierHelp]);

  const handleSelectAuto = useCallback(() => {
    setZoomTierMode("auto", Number.isFinite(zoom) ? zoom : 0.8);
  }, [setZoomTierMode, zoom]);

  const handleToggleLockTier = useCallback(
    (tier: ZoomTier) => {
      if (zoomTierMode === tier) {
        setZoomTierMode("auto", Number.isFinite(zoom) ? zoom : 0.8);
      } else {
        setZoomTierMode(tier, Number.isFinite(zoom) ? zoom : 0.8);
      }
    },
    [zoomTierMode, setZoomTierMode, zoom],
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
  const isLocked = zoomTierMode !== "auto";

  return (
    <div className="flex max-w-full flex-col items-start gap-1.5">
      {/* Compact 1-line explanation popover when user clicks `?` */}
      {showTierHelp ? (
        <div
          id={helpRegionId}
          role="note"
          data-testid="zoom-tier-help-popover"
          className="pointer-events-auto flex w-full max-w-[540px] items-center gap-2 rounded-[8px] border border-border-accent bg-surface-overlay px-3 py-1.5 text-[12.5px] leading-[1.45] text-text-secondary shadow-[var(--shadow-elevated)]"
        >
          <span>
            <strong className="font-medium text-text-primary">Chế độ hiển thị:</strong>{" "}
            Tự động đổi theo thu phóng (Tổng quan &lt; 50% · Tóm tắt 50% – dưới 105% · Chi tiết ≥ 105%), hoặc bấm chọn 1 mức để khóa cố định.
          </span>
          <button
            type="button"
            onClick={() => setShowTierHelp(false)}
            aria-label="Đóng giải thích chế độ hiển thị"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="Điều khiển hiển thị, thu phóng và bố cục bản đồ tri thức"
        {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
        className="pointer-events-auto flex w-fit max-w-full flex-wrap items-center gap-1 rounded-[8px] border border-border-default bg-surface-elevated px-1.5 py-1 shadow-[var(--shadow-elevated)]"
      >
        {/* Display Detail Mode: Auto + Explicit Lock Tiers */}
        <div
          role="group"
          aria-label="Chế độ hiển thị độ chi tiết thẻ"
          className="flex items-center gap-0.5"
        >
          <button
            type="button"
            data-testid="zoom-mode-auto"
            aria-pressed={zoomTierMode === "auto"}
            title="Tự động đổi theo mức thu phóng: Tổng quan (< 50%), Tóm tắt (50% – dưới 105%), Chi tiết (≥ 105%)"
            onClick={handleSelectAuto}
            className="inline-flex min-h-[26px] items-center justify-center whitespace-nowrap rounded-[5px] border border-transparent px-1.5 text-[11.5px] font-medium text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-pressed:border-border-accent aria-pressed:bg-accent-amber-soft aria-pressed:text-accent-amber-text"
          >
            Tự động
          </button>

          {TIERS.map((tier) => {
            const meta = ZOOM_TIER_META[tier];
            const isTierLocked = zoomTierMode === tier;
            const isAutoActive = zoomTierMode === "auto" && zoomTier === tier;
            return (
              <button
                key={tier}
                type="button"
                data-testid={`zoom-mode-${tier}`}
                aria-pressed={isTierLocked}
                title={
                  isTierLocked
                    ? `Đang khóa ở chế độ ${meta.label} (${meta.rangeLabel}). Bấm lại để mở khóa về Tự động.`
                    : `Khóa chế độ ${meta.label} (${meta.rangeLabel}): ${meta.description}`
                }
                onClick={() => handleToggleLockTier(tier)}
                className={`inline-flex min-h-[26px] items-center justify-center gap-1 whitespace-nowrap rounded-[5px] border px-1.5 text-[11.5px] font-medium transition-colors duration-100 ${
                  isTierLocked
                    ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                    : isAutoActive
                      ? "border-border-default bg-surface-subtle text-text-primary hover:border-border-strong"
                      : "border-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                }`}
              >
                {isTierLocked ? (
                  <Lock className="h-2.5 w-2.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                ) : null}
                <span>{meta.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="zoom-tier-help-btn"
            aria-expanded={showTierHelp}
            aria-controls={helpRegionId}
            onClick={() => setShowTierHelp((prev) => !prev)}
            aria-label="Giải thích chế độ hiển thị theo mức thu phóng"
            title="Giải thích các mức Tổng quan / Tóm tắt / Chi tiết"
            className={`inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] border transition-colors duration-100 ${
              showTierHelp
                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                : "border-transparent text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 hidden h-4 border-l border-border-hairline sm:block"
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
            aria-label="Thu nhỏ bản đồ"
            title="Thu nhỏ (-)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
          >
            <Minus className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>

          <span
            data-testid="canvas-zoom-readout"
            title={`${currentMeta.label} (${currentMeta.rangeLabel})${isLocked ? " · Đang khóa cố định" : " · Tự động"}`}
            className="inline-flex min-w-0 items-center justify-center gap-1 whitespace-nowrap px-1 font-mono text-[11px] font-medium tabular-nums text-text-primary select-none sm:min-w-[82px]"
          >
            <span>{zoomPercent}%</span>
            <span className="text-text-tertiary" aria-hidden="true">
              ·
            </span>
            <span className="text-accent-amber-text">{currentMeta.label}</span>
          </span>

          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Phóng to bản đồ"
            title="Phóng to (+)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleFitView}
            aria-label="Vừa khung toàn bộ bản đồ tri thức"
            title="Vừa khung toàn bộ bản đồ (0)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] font-medium text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary"
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span className="hidden 2xl:inline">Vừa khung</span>
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 hidden h-4 border-l border-border-hairline sm:block"
        />

        {/* Direct Graph Editing: Undo / Redo / + Thêm thẻ */}
        <div
          role="group"
          aria-label="Lịch sử hoàn tác và thêm thẻ mới"
          className="flex items-center gap-0.5"
        >
          <button
            type="button"
            data-testid="hud-undo-btn"
            aria-disabled={!canUndo || isLayouting || isStreaming || undefined}
            onClick={handleUndo}
            aria-label="Hoàn tác thao tác bản đồ"
            title="Hoàn tác (Ctrl+Z)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="hud-redo-btn"
            aria-disabled={!canRedo || isLayouting || isStreaming || undefined}
            onClick={handleRedo}
            aria-label="Làm lại thao tác bản đồ"
            title="Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="hud-add-node-btn"
            aria-disabled={isStreaming || undefined}
            onClick={handleAddNode}
            aria-label="Thêm thẻ tri thức mới vào bản đồ"
            title="Thêm thẻ tri thức mới (nối từ thẻ đang chọn hoặc giữa khung nhìn)"
            className="inline-flex min-h-[26px] items-center gap-1 whitespace-nowrap rounded-[5px] border border-border-accent bg-accent-amber-soft px-1.5 text-[11.5px] font-medium text-accent-amber-text transition-colors duration-100 hover:bg-accent-amber hover:text-text-on-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-40 sm:px-2"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Thêm thẻ</span>
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="mx-0.5 hidden h-4 border-l border-border-hairline sm:block"
        />

        {/* Auto-layout & MiniMap Toggle */}
        <div
          role="group"
          aria-label="Tự động sắp xếp và bản đồ thu nhỏ"
          className="flex items-center gap-0.5"
        >
          <button
            type="button"
            aria-disabled={isLayouting || undefined}
            onClick={() => void handleRelayoutAll()}
            aria-label="Tự động sắp xếp lại toàn bộ bố cục bản đồ"
            title="Tự động sắp xếp lại toàn bộ bản đồ (gỡ ghim thủ công)"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] font-medium text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-disabled:opacity-50"
          >
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span className="hidden xl:inline">
              {isLayouting ? "Đang xếp…" : "Sắp xếp"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={showMiniMap}
            onClick={onToggleMiniMap}
            aria-label="Bật hoặc tắt bản đồ thu nhỏ"
            title="Bản đồ thu nhỏ"
            className="inline-flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] border border-transparent text-text-secondary transition-colors duration-100 hover:bg-surface-subtle hover:text-text-primary aria-pressed:border-border-accent aria-pressed:bg-accent-amber-soft aria-pressed:text-accent-amber-text"
          >
            <MapIcon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
