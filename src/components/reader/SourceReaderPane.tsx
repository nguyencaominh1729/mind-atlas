"use client";

import {
  AlertCircle,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eraser,
  FileText,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Minus,
  Plus,
  Presentation,
  RotateCcw,
  ScanText,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DocumentDropzone } from "@/components/reader/DocumentDropzone";
import { PdfViewer } from "@/components/reader/PdfViewer";
import { PptxSlideViewer } from "@/components/reader/PptxSlideViewer";
import { SoftLimitRangePanel } from "@/components/reader/SoftLimitRangePanel";
import {
  formatShortDocumentLabel,
  getCrossDocumentAccent,
} from "@/lib/ai/cross-atlas";
import { MIN_SOURCE_SELECTION_LENGTH } from "@/lib/graph/mutations";
import { mergeLineRects, normalizeRect } from "@/lib/parsers/geometry";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasFlowNode,
  AtlasNodeKind,
  NormalizedRect,
  SourceAnchor,
} from "@/types/atlas";

interface ReaderSelectionPopoverState {
  documentId: string;
  unitIndex: number;
  selectedText: string;
  fallbackRects: NormalizedRect[];
  left: number;
  top: number;
  placement: "above" | "below";
}

const SELECTION_BAR_ESTIMATED_WIDTH = 216;
const SELECTION_BAR_ESTIMATED_HEIGHT = 36;

function resolveUnitFromDomNode(
  node: Node | null,
  boundary: HTMLElement,
): { unitIndex: number; stageEl: HTMLElement | null } | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;

  const stageEl: HTMLElement | null = null;
  while (el && boundary.contains(el)) {
    const stageAttr = el.dataset.readerStageUnit;
    if (stageAttr) {
      const idx = Number.parseInt(stageAttr, 10);
      if (Number.isFinite(idx) && idx >= 1) {
        return { unitIndex: idx, stageEl: el };
      }
    }
    const unitAttr = el.dataset.unitIndex;
    if (unitAttr) {
      const idx = Number.parseInt(unitAttr, 10);
      if (Number.isFinite(idx) && idx >= 1) {
        return { unitIndex: idx, stageEl };
      }
    }
    el = el.parentElement;
  }
  return null;
}

function measureNormalizedRangeRects(
  range: Range,
  stageEl: HTMLElement | null,
): NormalizedRect[] {
  if (!stageEl) return [];
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return [];

  const rawRects: NormalizedRect[] = [];
  for (const clientRect of Array.from(range.getClientRects())) {
    if (clientRect.width < 1 || clientRect.height < 1) continue;
    const norm = normalizeRect({
      x: (clientRect.left - stageRect.left) / stageRect.width,
      y: (clientRect.top - stageRect.top) / stageRect.height,
      w: clientRect.width / stageRect.width,
      h: clientRect.height / stageRect.height,
    });
    if (norm.w > 0.002 && norm.h > 0.002) {
      rawRects.push(norm);
    }
  }
  return mergeLineRects(rawRects);
}

const KIND_DOT_CLASS: Record<AtlasNodeKind, string> = {
  root: "bg-accent-amber",
  section: "bg-accent-stone",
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
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const activeReaderDocumentId = useAtlasStore((s) => s.activeReaderDocumentId);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const isHydrating = useAtlasStore((s) => s.isHydrating);
  const parseStatus = useAtlasStore((s) => s.parseState.status);
  const ocrState = useAtlasStore((s) => s.ocrState);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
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
  const switchReaderDocument = useAtlasStore((s) => s.switchReaderDocument);
  const clearActiveAnchor = useAtlasStore((s) => s.clearActiveAnchor);
  const focusNodeInCanvas = useAtlasStore((s) => s.focusNodeInCanvas);
  const createNodeFromSelection = useAtlasStore(
    (s) => s.createNodeFromSelection,
  );
  const runPdfOcr = useAtlasStore((s) => s.runPdfOcr);
  const cancelPdfOcr = useAtlasStore((s) => s.cancelPdfOcr);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);

  const [zoom, setZoom] = useState<number>(1.0);
  const [selectionPopover, setSelectionPopover] =
    useState<ReaderSelectionPopoverState | null>(null);
  const readerBodyRef = useRef<HTMLDivElement | null>(null);

  const isCrossWorkspace =
    activeDocument?.workspaceKind === "cross" &&
    crossSourceDocuments.length > 0;

  const readerDocument = useMemo(() => {
    if (!isCrossWorkspace) return activeDocument;
    return (
      crossSourceDocuments.find((doc) => doc.id === activeReaderDocumentId) ??
      crossSourceDocuments[0] ??
      activeDocument
    );
  }, [
    isCrossWorkspace,
    crossSourceDocuments,
    activeReaderDocumentId,
    activeDocument,
  ]);

  const visibleActiveAnchor = useMemo(() => {
    if (!activeAnchor) return null;
    if (!isCrossWorkspace || !readerDocument) return activeAnchor;
    if (
      activeAnchor.documentId &&
      activeAnchor.documentId !== readerDocument.id
    ) {
      return null;
    }
    return activeAnchor;
  }, [activeAnchor, isCrossWorkspace, readerDocument]);

  const evaluateReaderSelection = useCallback(() => {
    const container = readerBodyRef.current;
    if (!container || !readerDocument || units.length === 0) {
      setSelectionPopover(null);
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionPopover(null);
      return;
    }

    const range = selection.getRangeAt(0);
    if (
      !container.contains(range.startContainer) ||
      !container.contains(range.endContainer)
    ) {
      setSelectionPopover(null);
      return;
    }

    const cleanedText = selection.toString().replace(/\s+/g, " ").trim();
    if (cleanedText.length < MIN_SOURCE_SELECTION_LENGTH) {
      setSelectionPopover(null);
      return;
    }

    const resolved =
      resolveUnitFromDomNode(range.startContainer, container) ??
      resolveUnitFromDomNode(range.commonAncestorContainer, container) ??
      resolveUnitFromDomNode(range.endContainer, container);
    if (!resolved) {
      setSelectionPopover(null);
      return;
    }

    const selRect =
      range.getBoundingClientRect().width > 0 ||
      range.getBoundingClientRect().height > 0
        ? range.getBoundingClientRect()
        : range.getClientRects()[0];

    if (!selRect || (selRect.width === 0 && selRect.height === 0)) {
      setSelectionPopover(null);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const isOutOfView =
      selRect.bottom < containerRect.top ||
      selRect.top > containerRect.bottom ||
      selRect.right < containerRect.left ||
      selRect.left > containerRect.right;
    if (isOutOfView) {
      setSelectionPopover(null);
      return;
    }

    const rawCenterX =
      selRect.left - containerRect.left + selRect.width / 2;
    const maxLeft = Math.max(
      8,
      containerRect.width - SELECTION_BAR_ESTIMATED_WIDTH - 8,
    );
    const left = Math.round(
      Math.max(8, Math.min(maxLeft, rawCenterX - SELECTION_BAR_ESTIMATED_WIDTH / 2)),
    );

    const aboveTop = selRect.top - containerRect.top - SELECTION_BAR_ESTIMATED_HEIGHT - 8;
    const placement: "above" | "below" = aboveTop >= 8 ? "above" : "below";
    const belowTop = Math.min(
      Math.max(8, containerRect.height - SELECTION_BAR_ESTIMATED_HEIGHT - 8),
      selRect.bottom - containerRect.top + 8,
    );
    const top = Math.round(placement === "above" ? aboveTop : belowTop);

    const fallbackRects = measureNormalizedRangeRects(range, resolved.stageEl);

    setSelectionPopover({
      documentId: readerDocument.id,
      unitIndex: resolved.unitIndex,
      selectedText: cleanedText,
      fallbackRects,
      left,
      top,
      placement,
    });
  }, [readerDocument, units.length]);

  useEffect(() => {
    const container = readerBodyRef.current;
    if (!container) return;

    let rafId = 0;
    const scheduleEvaluate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        evaluateReaderSelection();
      });
    };

    const handleScroll = () => {
      setSelectionPopover(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectionPopover(null);
      }
    };

    document.addEventListener("selectionchange", scheduleEvaluate);
    container.addEventListener("mouseup", scheduleEvaluate);
    container.addEventListener("keyup", scheduleEvaluate);
    container.addEventListener("scroll", handleScroll, { capture: true });
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("selectionchange", scheduleEvaluate);
      container.removeEventListener("mouseup", scheduleEvaluate);
      container.removeEventListener("keyup", scheduleEvaluate);
      container.removeEventListener("scroll", handleScroll, { capture: true });
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [evaluateReaderSelection]);

  const handleCreateNodeFromSelection = useCallback(() => {
    if (!selectionPopover) return;
    createNodeFromSelection({
      unitIndex: selectionPopover.unitIndex,
      selectedText: selectionPopover.selectedText,
      fallbackRects: selectionPopover.fallbackRects,
    });
    window.getSelection()?.removeAllRanges();
    setSelectionPopover(null);
  }, [selectionPopover, createNodeFromSelection]);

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
      const exactAnchor = node.data.anchors.find((anchor) => {
        if (anchor.unitIndex !== activeUnitIndex) return false;
        if (isCrossWorkspace && readerDocument) {
          return anchor.documentId === readerDocument.id;
        }
        return true;
      });
      if (exactAnchor) {
        results.push({ node, anchor: exactAnchor });
        continue;
      }
      if (
        !isCrossWorkspace &&
        node.data.kind !== "root" &&
        node.data.unitRange[0] === activeUnitIndex &&
        node.data.unitRange[1] === activeUnitIndex
      ) {
        results.push({ node });
      }
    }

    return results;
  }, [graph, activeUnitIndex, isCrossWorkspace, readerDocument]);

  const activeAnchorOwnerNodeId = useMemo(() => {
    if (!visibleActiveAnchor || !graph) return null;
    const owner = graph.nodes.find((node) =>
      node.data.anchors.some((anchor) => anchor.id === visibleActiveAnchor.id),
    );
    return owner?.id ?? null;
  }, [visibleActiveAnchor, graph]);

  const handleFocusActiveAnchorNode = useCallback(() => {
    if (activeAnchorOwnerNodeId) {
      focusNodeInCanvas(activeAnchorOwnerNodeId);
    }
  }, [activeAnchorOwnerNodeId, focusNodeInCanvas]);

  const currentUnitLabel =
    readerDocument?.format === "pptx"
      ? `sl. ${String(activeUnitIndex).padStart(2, "0")}`
      : `p. ${activeUnitIndex}`;

  // v1.4 Scanned PDF detection (pure client-side, 0 API calls)
  const scanInfo = useMemo(() => {
    if (isCrossWorkspace) return null;
    if (readerDocument?.format !== "pdf" || units.length === 0) return null;
    return detectScannedUnits(units);
  }, [isCrossWorkspace, readerDocument?.format, units]);

  const scannedCount = scanInfo?.scannedIndices.length ?? 0;
  const isOcrRunning =
    !isCrossWorkspace &&
    ocrState.status === "running" &&
    Boolean(activeDocument && ocrState.documentId === activeDocument.id);
  const isOcrError =
    !isCrossWorkspace &&
    ocrState.status === "error" &&
    Boolean(activeDocument && ocrState.documentId === activeDocument.id) &&
    Boolean(ocrState.errorMessage);
  const showOcrBanner = Boolean(
    !isCrossWorkspace &&
      activeDocument?.format === "pdf" &&
      activeBlob &&
      (scannedCount > 0 || isOcrRunning || isOcrError),
  );
  const ocrProgressPct =
    ocrState.total > 0
      ? Math.min(100, Math.round((ocrState.completed / ocrState.total) * 100))
      : 0;
  const isOcrAuthOrQuotaError =
    ocrState.errorCode === "FREE_QUOTA_EXCEEDED" ||
    ocrState.errorCode === "MISSING_API_KEY" ||
    ocrState.errorCode === "INVALID_API_KEY";

  return (
    <aside
      aria-label="Trình đọc tài liệu nguồn"
      className="flex h-full min-w-0 flex-col bg-surface-base"
    >
      {/* 36px Source Scrubber Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
        <div className="flex min-w-0 items-center gap-2">
          {readerDocument?.format === "pptx" ? (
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
            {readerDocument ? readerDocument.format.toUpperCase() : "TÀI LIỆU GỐC"}
          </span>
          {isCrossWorkspace ? (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
              <GitCompareArrows
                className="h-2.5 w-2.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              {crossSourceDocuments.length} nguồn
            </span>
          ) : isDemoMode ? (
            <span className="shrink-0 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
              Tài liệu mẫu
            </span>
          ) : null}
        </div>

        {readerDocument && units.length > 0 ? (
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
                    {readerDocument.format === "pdf" ? "p." : "sl."} {u.unitIndex}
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
                  aria-label="Bỏ đánh dấu đoạn trích dẫn"
                  className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 font-mono text-[10px] font-medium text-accent-amber-text transition-colors hover:bg-accent-amber hover:text-text-on-accent"
                >
                  <Eraser className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                  Bỏ chọn
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* v2.0 Cross-Atlas Document Switcher Tabs */}
      {isCrossWorkspace ? (
        <div
          data-testid="cross-reader-tabs"
          role="tablist"
          aria-label="Chuyển đổi tài liệu nguồn trong Cross-Atlas"
          className="studio-scroll flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-hairline bg-surface-elevated px-2 py-1"
        >
          {crossSourceDocuments.map((doc, idx) => {
            const accent = getCrossDocumentAccent(idx);
            const isTabActive = readerDocument?.id === doc.id;
            return (
              <button
                key={doc.id}
                type="button"
                role="tab"
                data-testid="cross-reader-tab"
                data-doc-id={doc.id}
                data-doc-key={accent.docKey}
                aria-selected={isTabActive}
                title={`${accent.shortTag}: ${doc.title} (${doc.format.toUpperCase()} · ${doc.unitCount} ${doc.format === "pdf" ? "trang" : "slide"})`}
                onClick={() => {
                  if (!isTabActive) {
                    void switchReaderDocument(doc.id);
                  }
                }}
                className={`studio-tab inline-flex h-7 max-w-[210px] shrink-0 items-center gap-1.5 rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors duration-100 ${
                  isTabActive
                    ? "border-border-default bg-surface-subtle text-text-primary"
                    : "border-transparent bg-transparent text-text-secondary hover:border-border-hairline hover:bg-surface-overlay hover:text-text-primary"
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: accent.hex }}
                  aria-hidden="true"
                />
                <span className="shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.04em] text-text-tertiary">
                  {accent.shortTag}
                </span>
                <span className="truncate">
                  {formatShortDocumentLabel(doc.title, 18)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* v1.4 Scanned PDF OCR Studio Banner (never triggers API calls automatically) */}
      {showOcrBanner ? (
        <div
          data-testid="reader-ocr-banner"
          role="region"
          aria-label="Nhận diện chữ OCR cho trang PDF scan"
          className={`shrink-0 border-b px-3 py-2 ${
            isOcrError && !isOcrRunning
              ? "border-status-danger/45 bg-surface-elevated"
              : "border-border-accent/60 bg-accent-amber-soft"
          }`}
        >
          {isOcrRunning ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-amber"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[12px] font-medium text-text-primary">
                    {ocrState.phase ??
                      `Đang OCR trang ${Math.min(ocrState.completed + 1, Math.max(1, ocrState.total))}/${ocrState.total}…`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-[10.5px] font-medium tabular-nums text-accent-amber">
                    {ocrState.completed}/{ocrState.total}
                  </span>
                  <button
                    type="button"
                    data-testid="reader-ocr-cancel-btn"
                    onClick={cancelPdfOcr}
                    aria-label="Hủy quá trình OCR"
                    className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-border-default bg-surface-base px-2 text-[11px] font-medium text-text-secondary transition-colors hover:border-status-danger/60 hover:text-status-danger"
                  >
                    <X className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    Hủy
                  </button>
                </div>
              </div>
              <div
                className="h-1 w-full overflow-hidden rounded-full bg-surface-base/90"
                role="progressbar"
                aria-valuenow={ocrProgressPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full bg-accent-amber transition-all duration-150"
                  style={{ width: `${Math.max(6, ocrProgressPct)}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                {isOcrError ? (
                  <AlertCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-danger"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                ) : (
                  <ScanText
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-amber"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-[12px] font-medium leading-[1.35] text-text-primary">
                    {isOcrError
                      ? ocrState.errorMessage
                      : `Phát hiện ${scannedCount} trang ảnh scan chưa có lớp chữ`}
                  </p>
                  {!hasByokKey ? (
                    <p className="mt-0.5 font-mono text-[10.5px] leading-[1.35] tabular-nums text-text-secondary">
                      {freeTrialQuota?.freeTrialEnabled
                        ? `Miễn phí dùng thử: còn ${freeTrialQuota.remainingOcrPages}/${freeTrialQuota.limitOcrPages} trang OCR hôm nay · BYOK không giới hạn`
                        : "Cần nhập Gemini API Key (BYOK) để chạy nhận diện chữ"}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isOcrError && isOcrAuthOrQuotaError ? (
                  <button
                    type="button"
                    onClick={() => setByokModalOpen(true)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-accent bg-surface-base px-2.5 text-[11.5px] font-medium text-accent-amber transition-colors hover:bg-surface-overlay"
                  >
                    <KeyRound className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    Nhập BYOK
                  </button>
                ) : null}

                {scannedCount > 0 ? (
                  <button
                    type="button"
                    data-testid="reader-ocr-trigger-btn"
                    onClick={() => {
                      void runPdfOcr();
                    }}
                    className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[6px] bg-accent-amber px-2.5 text-[11.5px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover"
                  >
                    <ScanText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                    <span>OCR bằng Gemini Vision</span>
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Bidirectional Reader -> Canvas Linked Nodes Strip */}
      {activeDocument && units.length > 0 && linkedNodesOnUnit.length > 0 ? (
        <div
          data-testid="reader-linked-nodes-strip"
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-elevated px-3 py-1.5"
        >
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary tabular-nums">
            <Compass className="h-3 w-3 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
            <span>
              {linkedNodesOnUnit.length} thẻ · {currentUnitLabel}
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
                  title={`Xem trên bản đồ: ${node.data.title}`}
                  aria-label={`Xem thẻ "${node.data.title}" trên bản đồ tri thức`}
                  className={`inline-flex min-h-[26px] max-w-[210px] items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-[12px] font-medium transition-colors duration-100 ${
                    isSelected
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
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
      <div
        ref={readerBodyRef}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        {selectionPopover &&
        readerDocument &&
        selectionPopover.documentId === readerDocument.id ? (
          <div
            data-testid="reader-selection-toolbar"
            data-placement={selectionPopover.placement}
            role="toolbar"
            aria-label="Tạo nút tri thức từ đoạn văn bản đã bôi đen"
            style={{
              left: `${selectionPopover.left}px`,
              top: `${selectionPopover.top}px`,
            }}
            onMouseDown={(e) => {
              // Keep browser selection alive until click handler executes
              e.preventDefault();
            }}
            className="absolute z-30 flex items-center gap-1.5 rounded-[8px] border border-border-accent bg-surface-overlay px-2 py-1 shadow-[var(--shadow-overlay)]"
          >
            <span className="font-mono text-[10px] font-medium tabular-nums text-text-tertiary">
              {readerDocument.format === "pptx"
                ? `sl. ${String(selectionPopover.unitIndex).padStart(2, "0")}`
                : `p. ${selectionPopover.unitIndex}`}
            </span>
            <button
              type="button"
              data-testid="create-node-from-selection-btn"
              onClick={handleCreateNodeFromSelection}
              aria-label="+ Tạo nút tri thức từ đoạn vừa bôi đen"
              className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[5px] bg-accent-amber px-2 text-[11.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
            >
              <Plus className="h-3 w-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>Tạo nút tri thức</span>
            </button>
          </div>
        ) : null}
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
        ) : readerDocument && units.length > 0 ? (
          readerDocument.format === "pdf" && activeBlob ? (
            <PdfViewer
              key={readerDocument.id}
              blob={activeBlob}
              units={units}
              zoom={zoom}
              activeUnitIndex={activeUnitIndex}
              scrollRequestNonce={navigationNonce}
              activeAnchor={visibleActiveAnchor}
              anchorPulseNonce={anchorPulseNonce}
              onVisibleUnitChange={handleVisibleUnitChange}
              onFocusActiveAnchorNode={
                activeAnchorOwnerNodeId ? handleFocusActiveAnchorNode : undefined
              }
            />
          ) : (
            <PptxSlideViewer
              key={readerDocument.id}
              blob={activeBlob}
              units={units}
              unitKind={readerDocument.format === "pdf" ? "pdf-page" : "pptx-slide"}
              zoom={zoom}
              activeUnitIndex={activeUnitIndex}
              scrollRequestNonce={navigationNonce}
              activeAnchor={visibleActiveAnchor}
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
