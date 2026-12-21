"use client";

import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eraser,
  FileText,
  Minus,
  Plus,
  Presentation,
  RotateCcw,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DocumentDropzone } from "@/components/reader/DocumentDropzone";
import { PdfViewer } from "@/components/reader/PdfViewer";
import { PptxSlideViewer } from "@/components/reader/PptxSlideViewer";
import { SoftLimitRangePanel } from "@/components/reader/SoftLimitRangePanel";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasFlowNode, AtlasNodeKind, SourceAnchor } from "@/types/atlas";

const KIND_DOT_CLASS: Record<AtlasNodeKind, string> = {
  root: "bg-accent-amber",
  section: "bg-[#C8C4BA]",
  concept: "bg-accent-sand",
  evidence: "bg-accent-sage",
  question: "bg-accent-terracotta",
};

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.15;

function clampZoom(value: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
}

export function SourceReaderPane() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const activeBlob = useAtlasStore((s) => s.activeBlob);
  const units = useAtlasStore((s) => s.units);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const isHydrating = useAtlasStore((s) => s.isHydrating);
  const parseStatus = useAtlasStore((s) => s.parseState.status);
  const softLimitPrompt = useAtlasStore((s) => s.softLimitPrompt);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const navigationNonce = useAtlasStore((s) => s.navigationNonce);
  const activeAnchor = useAtlasStore((s) => s.activeAnchor);
  const anchorPulseNonce = useAtlasStore((s) => s.anchorPulseNonce);
  const graph = useAtlasStore((s) => s.graph);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);

  const ingestFile = useAtlasStore((s) => s.ingestFile);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const confirmSoftLimitPrompt = useAtlasStore((s) => s.confirmSoftLimitPrompt);
  const dismissSoftLimitPrompt = useAtlasStore((s) => s.dismissSoftLimitPrompt);
  const setActiveUnitIndex = useAtlasStore((s) => s.setActiveUnitIndex);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const clearActiveAnchor = useAtlasStore((s) => s.clearActiveAnchor);
  const focusNodeInCanvas = useAtlasStore((s) => s.focusNodeInCanvas);

  const [zoom, setZoom] = useState<number>(1.0);

  const isBusy = parseStatus === "inspecting" || parseStatus === "parsing";

  const currentPos = units.findIndex((u) => u.unitIndex === activeUnitIndex);
  const safePos = currentPos >= 0 ? currentPos : 0;

  const jumpToPos = useCallback(
    (nextPos: number) => {
      if (units.length === 0) return;
      const clampedPos = Math.max(0, Math.min(units.length - 1, nextPos));
      jumpToUnit(units[clampedPos].unitIndex);
    },
    [units, jumpToUnit],
  );

  const handleVisibleUnitChange = useCallback(
    (unitIndex: number) => {
      setActiveUnitIndex(unitIndex);
    },
    [setActiveUnitIndex],
  );

  // Bidirectional Reader -> Canvas: find nodes anchored on the active page/slide
  const linkedNodesOnUnit = useMemo(() => {
    if (!graph || graph.nodes.length === 0) return [];
    const results: Array<{ node: AtlasFlowNode; anchor?: SourceAnchor }> = [];

    for (const node of graph.nodes) {
      const exactAnchor = node.data.anchors.find(
        (anchor) => anchor.unitIndex === activeUnitIndex,
      );
      if (exactAnchor) {
        results.push({ node, anchor: exactAnchor });
        continue;
      }
      if (
        node.data.kind !== "root" &&
        node.data.unitRange[0] === activeUnitIndex &&
        node.data.unitRange[1] === activeUnitIndex
      ) {
        results.push({ node });
      }
    }

    return results;
  }, [graph, activeUnitIndex]);

  const activeAnchorOwnerNodeId = useMemo(() => {
    if (!activeAnchor || !graph) return null;
    const owner = graph.nodes.find((node) =>
      node.data.anchors.some((anchor) => anchor.id === activeAnchor.id),
    );
    return owner?.id ?? null;
  }, [activeAnchor, graph]);

  const handleFocusActiveAnchorNode = useCallback(() => {
    if (activeAnchorOwnerNodeId) {
      focusNodeInCanvas(activeAnchorOwnerNodeId);
    }
  }, [activeAnchorOwnerNodeId, focusNodeInCanvas]);

  const currentUnitLabel =
    activeDocument?.format === "pptx"
      ? `sl. ${String(activeUnitIndex).padStart(2, "0")}`
      : `p. ${activeUnitIndex}`;

  return (
    <aside
      aria-label="Trình đọc tài liệu nguồn"
      className="flex h-full min-w-0 flex-col bg-surface-base"
    >
      {/* 36px Source Scrubber Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
        <div className="flex min-w-0 items-center gap-2">
          {activeDocument?.format === "pptx" ? (
            <Presentation
              className="h-3.5 w-3.5 shrink-0 text-accent-sage"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          ) : (
            <FileText
              className="h-3.5 w-3.5 shrink-0 text-accent-sand"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
          <span className="truncate font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-secondary">
            {activeDocument ? activeDocument.format.toUpperCase() : "SOURCE READER"}
          </span>
          {isDemoMode ? (
            <span className="shrink-0 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.06em] text-accent-amber">
              Demo · 0 API
            </span>
          ) : null}
        </div>

        {activeDocument && units.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Unit Scrubber */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => jumpToPos(safePos - 1)}
                disabled={safePos <= 0}
                aria-label="Trang hoặc slide trước"
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>

              <label htmlFor="reader-unit-select" className="sr-only">
                Chọn trang hoặc slide
              </label>
              <select
                id="reader-unit-select"
                value={units[safePos]?.unitIndex ?? 1}
                onChange={(e) => {
                  const targetUnit = Number.parseInt(e.target.value, 10);
                  const pos = units.findIndex((u) => u.unitIndex === targetUnit);
                  if (pos >= 0) jumpToPos(pos);
                }}
                className="h-6 shrink-0 whitespace-nowrap rounded-[4px] border border-border-default bg-surface-elevated px-1.5 font-mono text-[11px] tabular-nums text-text-primary"
              >
                {units.map((u) => (
                  <option key={u.unitIndex} value={u.unitIndex}>
                    {activeDocument.format === "pdf" ? "p." : "sl."} {u.unitIndex}
                  </option>
                ))}
              </select>

              <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-text-tertiary">
                / {units.length}
              </span>

              <button
                type="button"
                onClick={() => jumpToPos(safePos + 1)}
                disabled={safePos >= units.length - 1}
                aria-label="Trang hoặc slide tiếp theo"
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div className="h-3.5 w-px bg-border-hairline" aria-hidden="true" />

            {/* Zoom Controls (50% - 200%) */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
                disabled={zoom <= MIN_ZOOM}
                aria-label="Thu nhỏ tài liệu"
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
              >
                <Minus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>

              <span className="min-w-10 text-center font-mono text-[11px] tabular-nums text-text-secondary">
                {Math.round(zoom * 100)}%
              </span>

              <button
                type="button"
                onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Phóng to tài liệu"
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>

              {zoom !== 1 ? (
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  aria-label="Đặt lại thu phóng 100%"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
                >
                  <RotateCcw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {activeAnchor ? (
              <>
                <div className="h-3.5 w-px bg-border-hairline" aria-hidden="true" />
                <button
                  type="button"
                  onClick={clearActiveAnchor}
                  aria-label="Xóa vùng đánh dấu trích dẫn"
                  className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 font-mono text-[10px] font-medium text-accent-amber transition-colors hover:bg-accent-amber hover:text-text-on-accent"
                >
                  <Eraser className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                  Clear
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Bidirectional Reader -> Canvas Linked Nodes Strip */}
      {activeDocument && units.length > 0 && linkedNodesOnUnit.length > 0 ? (
        <div
          data-testid="reader-linked-nodes-strip"
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-elevated px-3 py-1.5"
        >
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary tabular-nums">
            <Compass className="h-3 w-3 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
            <span>
              {linkedNodesOnUnit.length} nút · {currentUnitLabel}
            </span>
          </span>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {linkedNodesOnUnit.map(({ node, anchor }) => {
              const isSelected = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  data-testid="reader-linked-node-chip"
                  data-node-id={node.id}
                  onClick={() => focusNodeInCanvas(node.id, anchor)}
                  title={`Focus in Canvas: ${node.data.title}`}
                  aria-label={`Tập trung vào nút "${node.data.title}" trên Knowledge Canvas`}
                  className={`inline-flex min-h-[24px] max-w-[205px] items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] font-medium transition-colors duration-100 ${
                    isSelected
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber"
                      : "border-border-default bg-surface-base text-text-secondary hover:border-border-accent hover:text-text-primary"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${KIND_DOT_CLASS[node.data.kind]}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{node.data.title}</span>
                  <ArrowUpRight
                    className="h-3 w-3 shrink-0 opacity-75"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Reader Content Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {softLimitPrompt ? (
          <SoftLimitRangePanel
            prompt={softLimitPrompt}
            onConfirmRange={(range) => {
              void confirmSoftLimitPrompt(range);
            }}
            onConfirmAll={() => {
              void confirmSoftLimitPrompt(undefined);
            }}
            onDismiss={dismissSoftLimitPrompt}
          />
        ) : isHydrating ? (
          <div className="flex h-full items-center justify-center p-6">
            <span className="font-mono text-[12px] text-text-tertiary">
              Đang khôi phục thư viện cục bộ từ IndexedDB…
            </span>
          </div>
        ) : activeDocument && units.length > 0 ? (
          activeDocument.format === "pdf" && activeBlob ? (
            <PdfViewer
              key={activeDocument.id}
              blob={activeBlob}
              units={units}
              zoom={zoom}
              activeUnitIndex={activeUnitIndex}
              scrollRequestNonce={navigationNonce}
              activeAnchor={activeAnchor}
              anchorPulseNonce={anchorPulseNonce}
              onVisibleUnitChange={handleVisibleUnitChange}
              onFocusActiveAnchorNode={
                activeAnchorOwnerNodeId ? handleFocusActiveAnchorNode : undefined
              }
            />
          ) : (
            <PptxSlideViewer
              key={activeDocument.id}
              blob={activeBlob}
              units={units}
              unitKind={activeDocument.format === "pdf" ? "pdf-page" : "pptx-slide"}
              zoom={zoom}
              activeUnitIndex={activeUnitIndex}
              scrollRequestNonce={navigationNonce}
              activeAnchor={activeAnchor}
              anchorPulseNonce={anchorPulseNonce}
              onVisibleUnitChange={handleVisibleUnitChange}
              onFocusActiveAnchorNode={
                activeAnchorOwnerNodeId ? handleFocusActiveAnchorNode : undefined
              }
            />
          )
        ) : (
          <DocumentDropzone
            disabled={isBusy}
            onSelectFile={(file) => {
              void ingestFile(file);
            }}
            onOpenDemo={() => void loadInstantDemo()}
          />
        )}
      </div>
    </aside>
  );
}
