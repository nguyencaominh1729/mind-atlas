"use client";

import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Maximize2,
  Minus,
  MoreHorizontal,
  MoveHorizontal,
  PanelLeft,
  Plus,
  Presentation,
  Printer,
  RotateCw,
  ScanText,
  Search,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReaderPageSearchHighlight } from "@/components/reader/AnchorHighlightOverlay";
import { DocumentDropzone } from "@/components/reader/DocumentDropzone";
import {
  PdfViewer,
  type ActiveSearchScrollTarget,
} from "@/components/reader/PdfViewer";
import { PptxSlideViewer } from "@/components/reader/PptxSlideViewer";
import { SoftLimitRangePanel } from "@/components/reader/SoftLimitRangePanel";
import {
  formatShortDocumentLabel,
  getCrossDocumentAccent,
} from "@/lib/ai/cross-atlas";
import { MIN_SOURCE_SELECTION_LENGTH } from "@/lib/graph/mutations";
import { mergeLineRects, normalizeRect } from "@/lib/parsers/geometry";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import { searchDocumentUnits } from "@/lib/reader/in-doc-search";
import {
  clampPageNumber,
  inverseTransformNormalizedRectFromRotation,
  normalizeRotation,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  READER_ZOOM_PRESETS,
  stepReaderZoom,
  type ReaderRotation,
  type ReaderZoomMode,
} from "@/lib/reader/reader-controls";
import { useAtlasStore } from "@/store/useAtlasStore";
import type {
  AtlasFlowNode,
  AtlasNodeKind,
  DocumentFormat,
  DocumentUnit,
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

interface ReaderSearchState {
  docId: string | null;
  query: string;
  activeIdx: number;
  scrollNonce: number;
}

const SELECTION_BAR_ESTIMATED_WIDTH = 216;
const SELECTION_BAR_ESTIMATED_HEIGHT = 36;
const OBJECT_URL_TAB_REVOKE_MS = 60_000;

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

  const rawRot = stageEl.dataset.rotation
    ? Number.parseInt(stageEl.dataset.rotation, 10)
    : 0;
  const stageRotation = normalizeRotation(rawRot);

  const rawRects: NormalizedRect[] = [];
  for (const clientRect of Array.from(range.getClientRects())) {
    if (clientRect.width < 1 || clientRect.height < 1) continue;
    const visualNorm = normalizeRect({
      x: (clientRect.left - stageRect.left) / stageRect.width,
      y: (clientRect.top - stageRect.top) / stageRect.height,
      w: clientRect.width / stageRect.width,
      h: clientRect.height / stageRect.height,
    });
    const canonicalNorm =
      stageRotation === 0
        ? visualNorm
        : inverseTransformNormalizedRectFromRotation(visualNorm, stageRotation);
    if (canonicalNorm.w > 0.002 && canonicalNorm.h > 0.002) {
      rawRects.push(canonicalNorm);
    }
  }
  return mergeLineRects(rawRects);
}

function buildUnitExcerpt(unit: DocumentUnit, format: DocumentFormat): string {
  const heading = unit.heading?.replace(/\s+/g, " ").trim() ?? "";
  const plain = unit.plainText.replace(/\s+/g, " ").trim();
  if (heading.length >= 16) return heading;
  if (plain.length > 0) return plain.slice(0, 140);
  if (heading.length > 0) return heading;
  return format === "pptx" ? "Slide trống" : "Trang chưa có lớp văn bản";
}

function formatDrawerUnitTag(format: DocumentFormat, unitIndex: number): string {
  const padded = String(unitIndex).padStart(2, "0");
  return format === "pptx" ? `sl. ${padded}` : `p. ${padded}`;
}

interface PageNavigatorDrawerProps {
  open: boolean;
  format: DocumentFormat;
  units: readonly DocumentUnit[];
  activeUnitIndex: number;
  linkedNodeCountsByUnit: ReadonlyMap<number, number>;
  searchMatchCountsByUnit: ReadonlyMap<number, number>;
  onSelectUnit: (unitIndex: number) => void;
  onClose: () => void;
}

function PageNavigatorDrawer({
  open,
  format,
  units,
  activeUnitIndex,
  linkedNodeCountsByUnit,
  searchMatchCountsByUnit,
  onSelectUnit,
  onClose,
}: PageNavigatorDrawerProps) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const activeBtn = listRef.current?.querySelector<HTMLElement>(
      `[data-drawer-unit="${activeUnitIndex}"]`,
    );
    activeBtn?.scrollIntoView({ block: "nearest" });
  }, [open, activeUnitIndex]);

  if (!open) return null;

  return (
    <>
      {/* Mobile overlay backdrop (< 768px) */}
      <button
        type="button"
        aria-label="Đóng danh sách trang"
        onClick={onClose}
        className="absolute inset-0 z-20 bg-[var(--dialog-backdrop)] md:hidden"
      />

      <nav
        data-testid="reader-page-drawer"
        aria-label={
          format === "pptx"
            ? "Danh sách slide tài liệu"
            : "Danh sách trang tài liệu"
        }
        className="absolute inset-y-0 left-0 z-30 flex w-60 max-w-[82%] shrink-0 flex-col border-r border-border-default bg-surface-overlay shadow-[var(--shadow-overlay)] md:static md:z-auto md:w-44 md:max-w-none md:border-border-hairline md:bg-surface-base md:shadow-none xl:w-48"
      >
        <div className="flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-border-hairline px-2.5">
          <span className="truncate font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary">
            {format === "pptx" ? "Danh sách slide" : "Danh sách trang"}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <span className="rounded-[4px] bg-surface-subtle px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums text-text-secondary">
              {units.length}
            </span>
            <button
              type="button"
              data-testid="reader-drawer-close"
              onClick={onClose}
              aria-label="Đóng ngăn kéo danh sách trang"
              title="Đóng danh sách trang"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          ref={listRef}
          className="studio-scroll flex-1 space-y-1 overflow-y-auto p-1.5"
        >
          {units.map((unit) => {
            const isActive = unit.unitIndex === activeUnitIndex;
            const nodeCount = linkedNodeCountsByUnit.get(unit.unitIndex) ?? 0;
            const searchHits = searchMatchCountsByUnit.get(unit.unitIndex) ?? 0;
            const excerpt = buildUnitExcerpt(unit, format);

            return (
              <button
                key={unit.unitIndex}
                type="button"
                data-testid="page-drawer-item"
                data-drawer-unit={unit.unitIndex}
                aria-current={isActive ? "page" : undefined}
                onClick={() => {
                  onSelectUnit(unit.unitIndex);
                  if (typeof window !== "undefined" && window.innerWidth < 768) {
                    onClose();
                  }
                }}
                className={`flex w-full flex-col gap-1 rounded-[6px] border px-2 py-1.5 text-left transition-colors duration-100 ${
                  isActive
                    ? "border-border-accent bg-accent-amber-soft text-text-primary"
                    : "border-transparent bg-transparent text-text-secondary hover:border-border-hairline hover:bg-surface-elevated hover:text-text-primary"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`font-mono text-[10.5px] font-medium tabular-nums ${
                      isActive ? "text-accent-amber-text" : "text-text-tertiary"
                    }`}
                  >
                    {formatDrawerUnitTag(format, unit.unitIndex)}
                  </span>

                  <div className="flex items-center gap-1">
                    {unit.ocrProcessed ? (
                      <span
                        title="Trang đã được OCR"
                        className="rounded-[3px] border border-border-accent bg-accent-amber-soft px-1 py-0.5 font-mono text-[9px] font-medium uppercase leading-none tracking-[0.04em] text-accent-amber-text"
                      >
                        OCR
                      </span>
                    ) : null}

                    {searchHits > 0 ? (
                      <span
                        title={`${searchHits} kết quả tìm kiếm`}
                        className="rounded-[3px] border border-[var(--reader-search-border)] bg-[var(--reader-search-bg)] px-1 py-0.5 font-mono text-[9.5px] font-medium leading-none tabular-nums text-status-streaming"
                      >
                        {searchHits}
                      </span>
                    ) : null}

                    {nodeCount > 0 ? (
                      <span
                        title={`${nodeCount} nút tri thức đang neo vào trang này`}
                        className="inline-flex items-center gap-1 rounded-[3px] bg-surface-subtle px-1 py-0.5 font-mono text-[9.5px] font-medium leading-none tabular-nums text-text-secondary"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-accent-amber"
                          aria-hidden="true"
                        />
                        {nodeCount}
                      </span>
                    ) : null}
                  </div>
                </div>

                <p className="line-clamp-2 text-[11.5px] leading-[1.35] text-text-secondary">
                  {excerpt}
                </p>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

const KIND_DOT_CLASS: Record<AtlasNodeKind, string> = {
  root: "bg-accent-amber",
  section: "bg-accent-stone",
  concept: "bg-accent-sand",
  evidence: "bg-accent-sage",
  question: "bg-accent-terracotta",
};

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
  const readerCommand = useAtlasStore((s) => s.readerCommand);
  const readerRotationByDoc = useAtlasStore((s) => s.readerRotationByDoc);
  const rotateReaderDocumentCw = useAtlasStore((s) => s.rotateReaderDocumentCw);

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

  // Browser-like Reader toolbar state
  const [zoomMode, setZoomMode] = useState<ReaderZoomMode>("fit-width");
  const [customZoom, setCustomZoom] = useState<number>(1.0);
  const [effectiveZoom, setEffectiveZoom] = useState<number>(1.0);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchState, setSearchState] = useState<ReaderSearchState>({
    docId: null,
    query: "",
    activeIdx: 0,
    scrollNonce: 0,
  });
  const [pageInputDraft, setPageInputDraft] = useState<string | null>(null);
  const [zoomMenuOpen, setZoomMenuOpen] = useState<boolean>(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string>("");

  const [selectionPopover, setSelectionPopover] =
    useState<ReaderSelectionPopoverState | null>(null);

  const readerBodyRef = useRef<HTMLDivElement | null>(null);
  const pageInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchCompositionEndRef = useRef<number | null>(null);
  const zoomMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement | null>(null);
  const zoomMenuListRef = useRef<HTMLDivElement | null>(null);
  const moreMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuListRef = useRef<HTMLDivElement | null>(null);
  const lastCommandNonceRef = useRef<number>(0);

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

  const readerDocId = readerDocument?.id ?? null;
  const isPdfWithBlob = Boolean(
    readerDocument?.format === "pdf" && activeBlob,
  );
  const pdfRotation: ReaderRotation =
    readerDocId && isPdfWithBlob ? (readerRotationByDoc[readerDocId] ?? 0) : 0;

  const activeSearchQuery =
    searchState.docId === readerDocId ? searchState.query : "";

  const searchMatches = useMemo(() => {
    if (!searchOpen || !activeSearchQuery.trim() || units.length === 0) {
      return [];
    }
    return searchDocumentUnits(units, activeSearchQuery);
  }, [searchOpen, activeSearchQuery, units]);

  const safeMatchIdx =
    searchMatches.length === 0
      ? -1
      : ((searchState.activeIdx % searchMatches.length) +
          searchMatches.length) %
        searchMatches.length;

  const activeSearchMatch =
    safeMatchIdx >= 0 ? searchMatches[safeMatchIdx] : null;

  const searchHighlightsByUnit = useMemo(() => {
    const byUnit = new Map<number, ReaderPageSearchHighlight[]>();
    if (!searchOpen || searchMatches.length === 0) return byUnit;

    for (let i = 0; i < searchMatches.length; i++) {
      const match = searchMatches[i];
      if (match.rects.length === 0) continue;
      const list = byUnit.get(match.unitIndex) ?? [];
      list.push({
        id: match.id,
        rects: match.rects,
        isActive: i === safeMatchIdx,
      });
      byUnit.set(match.unitIndex, list);
    }
    return byUnit;
  }, [searchOpen, searchMatches, safeMatchIdx]);

  const searchMatchCountsByUnit = useMemo(() => {
    const counts = new Map<number, number>();
    if (!searchOpen || searchMatches.length === 0) return counts;
    for (const match of searchMatches) {
      counts.set(match.unitIndex, (counts.get(match.unitIndex) ?? 0) + 1);
    }
    return counts;
  }, [searchOpen, searchMatches]);

  const activeSearchTarget: ActiveSearchScrollTarget | null = useMemo(() => {
    if (!searchOpen || !activeSearchMatch || searchState.scrollNonce === 0) {
      return null;
    }
    return {
      unitIndex: activeSearchMatch.unitIndex,
      rect: activeSearchMatch.rects[0],
      nonce: searchState.scrollNonce,
    };
  }, [searchOpen, activeSearchMatch, searchState.scrollNonce]);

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

  // Execute imperative reader commands from Command Palette (Ctrl+K)
  useEffect(() => {
    if (!readerCommand) return;
    if (readerCommand.nonce === lastCommandNonceRef.current) return;
    lastCommandNonceRef.current = readerCommand.nonce;

    const rafId = window.requestAnimationFrame(() => {
      if (readerCommand.type === "open-search") {
        setSearchOpen(true);
        setZoomMenuOpen(false);
        setMoreMenuOpen(false);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      } else if (readerCommand.type === "toggle-drawer") {
        setDrawerOpen((prev) => !prev);
      } else if (readerCommand.type === "rotate-cw") {
        if (readerDocId && isPdfWithBlob) {
          const next = rotateReaderDocumentCw(readerDocId);
          setStatusAnnouncement(`Đã xoay trang PDF sang ${next}°`);
        }
      } else if (readerCommand.type === "fit-width") {
        setZoomMode("fit-width");
        setStatusAnnouncement("Đã chuyển chế độ thu phóng sang vừa chiều rộng");
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [readerCommand, readerDocId, isPdfWithBlob, rotateReaderDocumentCw]);

  // Dropdown menu outside-click + Escape + Arrow/Home/End roving keyboard navigation
  useEffect(() => {
    if (!zoomMenuOpen && !moreMenuOpen) return;

    const activeContainer = zoomMenuOpen
      ? zoomMenuContainerRef.current
      : moreMenuContainerRef.current;
    const activeTrigger = zoomMenuOpen
      ? zoomTriggerRef.current
      : moreTriggerRef.current;
    const activeList = zoomMenuOpen
      ? zoomMenuListRef.current
      : moreMenuListRef.current;

    const closeAll = () => {
      setZoomMenuOpen(false);
      setMoreMenuOpen(false);
    };

    const handlePointerDown = (event: MouseEvent) => {
      if (activeContainer && !activeContainer.contains(event.target as Node)) {
        closeAll();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeAll();
        activeTrigger?.focus();
        return;
      }

      if (
        !activeList ||
        !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
      ) {
        return;
      }

      const items = Array.from(
        activeList.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitem"]:not(:disabled)',
        ),
      );
      if (items.length === 0) return;

      event.preventDefault();
      const currentIdx = items.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      let nextIdx = 0;
      if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = items.length - 1;
      } else if (event.key === "ArrowDown") {
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
      } else if (event.key === "ArrowUp") {
        nextIdx =
          currentIdx < 0
            ? items.length - 1
            : (currentIdx - 1 + items.length) % items.length;
      }
      items[nextIdx]?.focus();
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [zoomMenuOpen, moreMenuOpen]);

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

    const rawCenterX = selRect.left - containerRect.left + selRect.width / 2;
    const maxLeft = Math.max(
      8,
      containerRect.width - SELECTION_BAR_ESTIMATED_WIDTH - 8,
    );
    const left = Math.round(
      Math.max(
        8,
        Math.min(maxLeft, rawCenterX - SELECTION_BAR_ESTIMATED_WIDTH / 2),
      ),
    );

    const aboveTop =
      selRect.top - containerRect.top - SELECTION_BAR_ESTIMATED_HEIGHT - 8;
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

  const commitPageInput = useCallback(
    (rawValue: string) => {
      setPageInputDraft(null);
      if (units.length === 0) return;

      const trimmed = rawValue.trim();
      if (trimmed.length === 0) return;

      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) {
        const exactUnit = units.find((u) => u.unitIndex === Math.trunc(numeric));
        if (exactUnit) {
          jumpToUnit(exactUnit.unitIndex);
          return;
        }
      }

      const clampedPos1Based = clampPageNumber(
        trimmed,
        units.length,
        safePos + 1,
      );
      jumpToPos(clampedPos1Based - 1);
    },
    [units, safePos, jumpToUnit, jumpToPos],
  );

  const handleVisibleUnitChange = useCallback(
    (unitIndex: number) => {
      setActiveUnitIndex(unitIndex);
    },
    [setActiveUnitIndex],
  );

  const handleStepZoom = useCallback(
    (direction: "in" | "out") => {
      const baseScale = zoomMode === "custom" ? customZoom : effectiveZoom;
      const next = stepReaderZoom(baseScale, direction);
      setZoomMode("custom");
      setCustomZoom(next);
    },
    [zoomMode, customZoom, effectiveZoom],
  );

  const handleSelectZoomPreset = useCallback((scale: number) => {
    setZoomMode("custom");
    setCustomZoom(scale);
    setZoomMenuOpen(false);
    setStatusAnnouncement(`Đã đặt thu phóng ${Math.round(scale * 100)}%`);
  }, []);

  const handleSelectFitMode = useCallback((mode: "fit-width" | "fit-page") => {
    setZoomMode(mode);
    setZoomMenuOpen(false);
    setStatusAnnouncement(
      mode === "fit-width"
        ? "Đã bật chế độ vừa chiều rộng"
        : "Đã bật chế độ vừa trang",
    );
  }, []);

  const handleRotatePdf = useCallback(() => {
    if (!readerDocId || !isPdfWithBlob) return;
    setMoreMenuOpen(false);
    const next = rotateReaderDocumentCw(readerDocId);
    setStatusAnnouncement(`Đã xoay trang PDF sang ${next}°`);
  }, [readerDocId, isPdfWithBlob, rotateReaderDocumentCw]);

  const handleOpenInNewTab = useCallback(() => {
    if (!activeBlob) return;
    setMoreMenuOpen(false);
    const url = URL.createObjectURL(activeBlob);
    window.open(url, "_blank", "noopener,noreferrer");
    setStatusAnnouncement("Đã mở tài liệu gốc trong tab trình duyệt mới");
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, OBJECT_URL_TAB_REVOKE_MS);
  }, [activeBlob]);

  const handleDownloadOriginal = useCallback(() => {
    if (!activeBlob || !readerDocument) return;
    setMoreMenuOpen(false);
    const url = URL.createObjectURL(activeBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      readerDocument.fileName ||
      `${readerDocument.title}.${readerDocument.format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setStatusAnnouncement(`Đang tải xuống ${link.download}`);
  }, [activeBlob, readerDocument]);

  const handlePrintOriginal = useCallback(() => {
    if (!activeBlob || readerDocument?.format !== "pdf") return;
    setMoreMenuOpen(false);
    const url = URL.createObjectURL(activeBlob);
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    iframe.src = url;

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      URL.revokeObjectURL(url);
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        if (!win) {
          throw new Error("Print frame unavailable");
        }
        win.addEventListener("afterprint", cleanup, { once: true });
        win.focus();
        win.print();
        setStatusAnnouncement("Đã mở hộp thoại in tài liệu PDF gốc");
      } catch {
        // Fallback when browser PDF viewer disallows hidden iframe print()
        window.open(url, "_blank", "noopener,noreferrer");
        setStatusAnnouncement("Đã mở PDF ở tab mới để in tài liệu");
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }
    };

    document.body.appendChild(iframe);
    window.setTimeout(cleanup, OBJECT_URL_TAB_REVOKE_MS);
  }, [activeBlob, readerDocument]);

  const toggleSearchBar = useCallback(() => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
      return next;
    });
  }, []);

  const stepSearchMatch = useCallback(
    (delta: 1 | -1) => {
      if (searchMatches.length === 0) return;
      const total = searchMatches.length;
      const nextIdx =
        (((safeMatchIdx < 0 ? 0 : safeMatchIdx) + delta) % total + total) %
        total;
      const targetMatch = searchMatches[nextIdx];
      setSearchState((prev) => ({
        docId: readerDocId,
        query: prev.docId === readerDocId ? prev.query : "",
        activeIdx: nextIdx,
        scrollNonce: prev.scrollNonce + 1,
      }));
      if (targetMatch) {
        setActiveUnitIndex(targetMatch.unitIndex);
      }
    },
    [searchMatches, safeMatchIdx, readerDocId, setActiveUnitIndex],
  );

  // Bidirectional Reader -> Canvas: linked nodes per unit (for drawer badges + active unit strip)
  const linkedNodeCountsByUnit = useMemo(() => {
    const counts = new Map<number, number>();
    if (!graph || graph.nodes.length === 0) return counts;

    for (const node of graph.nodes) {
      const matchedUnits = new Set<number>();
      for (const anchor of node.data.anchors) {
        if (
          isCrossWorkspace &&
          readerDocument &&
          anchor.documentId !== readerDocument.id
        ) {
          continue;
        }
        matchedUnits.add(anchor.unitIndex);
      }
      if (
        matchedUnits.size === 0 &&
        !isCrossWorkspace &&
        node.data.kind !== "root" &&
        node.data.unitRange[0] === node.data.unitRange[1]
      ) {
        matchedUnits.add(node.data.unitRange[0]);
      }
      for (const unitIdx of matchedUnits) {
        counts.set(unitIdx, (counts.get(unitIdx) ?? 0) + 1);
      }
    }
    return counts;
  }, [graph, isCrossWorkspace, readerDocument]);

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

  const hasLoadedUnits = Boolean(readerDocument && units.length > 0);
  const displayedZoomPct = Math.round(
    (zoomMode === "custom" ? customZoom : effectiveZoom) * 100,
  );
  const canZoomOut =
    (zoomMode === "custom" ? customZoom : effectiveZoom) > READER_ZOOM_MIN + 0.005;
  const canZoomIn =
    (zoomMode === "custom" ? customZoom : effectiveZoom) < READER_ZOOM_MAX - 0.005;

  return (
    <aside
      aria-label="Trình đọc tài liệu nguồn"
      className="flex h-full min-w-0 flex-col bg-surface-base"
    >
      {/* Screen-reader live region for one-shot toolbar action confirmations */}
      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      {/* v2.0 Cross-Atlas Document Switcher Tabs (above the 36px Reader Toolbar in Cross-Atlas mode) */}
      {isCrossWorkspace ? (
        <div
          data-testid="cross-reader-tabs"
          role="tablist"
          aria-label="Chuyển đổi tài liệu nguồn trong Cross-Atlas"
          className="studio-scroll flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-hairline bg-surface-elevated px-2 py-1"
        >
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
            <GitCompareArrows
              className="h-2.5 w-2.5"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            {crossSourceDocuments.length} nguồn
          </span>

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

      {/* v2.3 Browser-Like Compact 36px Source Reader Toolbar */}
      <div
        role="toolbar"
        data-testid="reader-toolbar"
        aria-label="Thanh công cụ trình đọc tài liệu"
        className="flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border-hairline bg-surface-base px-1.5 sm:gap-1.5 sm:px-2.5"
      >
        {hasLoadedUnits && readerDocument ? (
          <>
            {/* Left cluster: Drawer toggle + Page jump + Zoom controls */}
            <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
              {/* Page Navigator Drawer Toggle */}
              <button
                type="button"
                data-testid="reader-drawer-toggle"
                onClick={() => setDrawerOpen((prev) => !prev)}
                aria-pressed={drawerOpen}
                aria-label="Mở hoặc đóng danh sách trang"
                title={
                  drawerOpen
                    ? "Đóng danh sách trang"
                    : "Mở danh sách trang"
                }
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-100 ${
                  drawerOpen
                    ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                    : "border-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                }`}
              >
                <PanelLeft
                  className="h-3.5 w-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>

              {isDemoMode && !isCrossWorkspace ? (
                <span className="hidden shrink-0 whitespace-nowrap rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.06em] text-accent-amber-text xl:inline-flex">
                  Mẫu
                </span>
              ) : null}

              <span
                role="separator"
                aria-orientation="vertical"
                className="h-3.5 w-px shrink-0 bg-border-hairline"
              />

              {/* Page Jump Navigation: ‹ [input] / N › */}
              <div
                role="group"
                aria-label="Điều hướng trang"
                className="flex shrink-0 items-center gap-0.5"
              >
                <button
                  type="button"
                  data-testid="reader-page-prev"
                  onClick={() => jumpToPos(safePos - 1)}
                  disabled={safePos <= 0}
                  aria-label="Trang hoặc slide trước"
                  title="Trang trước"
                  className="inline-flex h-7 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
                >
                  <ChevronLeft
                    className="h-3.5 w-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>

                <label htmlFor="reader-page-jump-input" className="sr-only">
                  Nhập số trang hoặc slide để nhảy tới
                </label>
                <input
                  ref={pageInputRef}
                  id="reader-page-jump-input"
                  data-testid="reader-page-input"
                  type="text"
                  inputMode="numeric"
                  aria-label="Số trang hiện tại"
                  value={pageInputDraft ?? String(activeUnitIndex)}
                  onFocus={(e) => {
                    setPageInputDraft(String(activeUnitIndex));
                    e.currentTarget.select();
                  }}
                  onChange={(e) => setPageInputDraft(e.target.value)}
                  onBlur={(e) => commitPageInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitPageInput(e.currentTarget.value);
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setPageInputDraft(null);
                      e.currentTarget.blur();
                    }
                  }}
                  className="h-6 w-9 rounded-[4px] border border-border-default bg-surface-elevated px-1 text-center font-mono text-[11px] font-medium tabular-nums text-text-primary transition-colors hover:border-border-strong focus:border-accent-amber"
                />

                <span
                  data-testid="reader-page-total"
                  className="shrink-0 whitespace-nowrap px-0.5 font-mono text-[11px] tabular-nums text-text-tertiary"
                >
                  / {units.length}
                </span>

                <button
                  type="button"
                  data-testid="reader-page-next"
                  onClick={() => jumpToPos(safePos + 1)}
                  disabled={safePos >= units.length - 1}
                  aria-label="Trang hoặc slide tiếp theo"
                  title="Trang sau"
                  className="inline-flex h-7 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
                >
                  <ChevronRight
                    className="h-3.5 w-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>
              </div>

              <span
                role="separator"
                aria-orientation="vertical"
                className="h-3.5 w-px shrink-0 bg-border-hairline"
              />

              {/* Zoom Controls: - [ Preset / Fit ▾ ] + */}
              <div
                role="group"
                aria-label="Thu phóng tài liệu"
                className="flex shrink-0 items-center gap-0.5"
              >
                <button
                  type="button"
                  data-testid="reader-zoom-out"
                  onClick={() => handleStepZoom("out")}
                  disabled={!canZoomOut}
                  aria-label="Thu nhỏ tài liệu"
                  title="Thu nhỏ"
                  className="inline-flex h-7 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
                >
                  <Minus
                    className="h-3.5 w-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>

                <div ref={zoomMenuContainerRef} className="relative">
                  <button
                    ref={zoomTriggerRef}
                    type="button"
                    data-testid="reader-zoom-menu-btn"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setZoomMenuOpen((prev) => !prev);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={zoomMenuOpen}
                    aria-label={`Mức thu phóng hiện tại ${displayedZoomPct}%, bấm để chọn preset hoặc chế độ vừa khung`}
                    title="Chọn tỷ lệ thu phóng hoặc vừa khung"
                    className={`inline-flex h-6 min-w-[54px] items-center justify-center gap-0.5 rounded-[4px] border px-1.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                      zoomMenuOpen
                        ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                        : "border-border-default bg-surface-elevated text-text-primary hover:border-border-strong hover:bg-surface-overlay"
                    }`}
                  >
                    <span>{displayedZoomPct}%</span>
                    <ChevronDown
                      className="h-3 w-3 shrink-0 text-text-tertiary"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  </button>

                  {zoomMenuOpen ? (
                    <div
                      ref={zoomMenuListRef}
                      role="menu"
                      data-testid="reader-zoom-menu"
                      aria-label="Chọn tỷ lệ thu phóng tài liệu"
                      className="absolute left-1/2 top-8 z-40 w-44 -translate-x-1/2 rounded-[8px] border border-border-default bg-surface-overlay p-1 shadow-[var(--shadow-overlay)]"
                    >
                      {READER_ZOOM_PRESETS.map((preset) => {
                        const isSelected =
                          zoomMode === "custom" &&
                          Math.abs(customZoom - preset) < 0.005;
                        const pct = Math.round(preset * 100);
                        return (
                          <button
                            key={preset}
                            type="button"
                            role="menuitem"
                            data-testid={`reader-zoom-preset-${pct}`}
                            onClick={() => handleSelectZoomPreset(preset)}
                            className={`flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left font-mono text-[11.5px] tabular-nums transition-colors ${
                              isSelected
                                ? "bg-accent-amber-soft font-medium text-accent-amber-text"
                                : "text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                            }`}
                          >
                            <span>{pct}%</span>
                            {isSelected ? (
                              <Check
                                className="h-3.5 w-3.5 text-accent-amber"
                                strokeWidth={1.8}
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                        );
                      })}

                      <div
                        role="separator"
                        className="my-1 h-px bg-border-hairline"
                      />

                      <button
                        type="button"
                        role="menuitem"
                        data-testid="reader-zoom-fit-width"
                        onClick={() => handleSelectFitMode("fit-width")}
                        className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                          zoomMode === "fit-width"
                            ? "bg-accent-amber-soft font-medium text-accent-amber-text"
                            : "text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <MoveHorizontal
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          Vừa chiều rộng
                        </span>
                        {zoomMode === "fit-width" ? (
                          <Check
                            className="h-3.5 w-3.5 text-accent-amber"
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        data-testid="reader-zoom-fit-page"
                        onClick={() => handleSelectFitMode("fit-page")}
                        className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                          zoomMode === "fit-page"
                            ? "bg-accent-amber-soft font-medium text-accent-amber-text"
                            : "text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Maximize2
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          Vừa trang
                        </span>
                        {zoomMode === "fit-page" ? (
                          <Check
                            className="h-3.5 w-3.5 text-accent-amber"
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  data-testid="reader-zoom-in"
                  onClick={() => handleStepZoom("in")}
                  disabled={!canZoomIn}
                  aria-label="Phóng to tài liệu"
                  title="Phóng to"
                  className="inline-flex h-7 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
                >
                  <Plus
                    className="h-3.5 w-3.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {/* Right cluster: In-Doc Search + Optional Clear Anchor + More Actions (⋯) */}
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              <button
                type="button"
                data-testid="reader-search-toggle"
                onClick={toggleSearchBar}
                aria-pressed={searchOpen}
                aria-label="Tìm văn bản trong tài liệu"
                title="Tìm trong tài liệu"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-[5px] border transition-colors duration-100 ${
                  searchOpen
                    ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                    : "border-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                }`}
              >
                <Search
                  className="h-3.5 w-3.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>

              {visibleActiveAnchor ? (
                <button
                  type="button"
                  data-testid="reader-clear-anchor-btn"
                  onClick={clearActiveAnchor}
                  aria-label="Bỏ đánh dấu đoạn trích dẫn"
                  title="Bỏ đánh dấu trích dẫn"
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-[5px] border border-border-accent bg-accent-amber-soft px-1.5 font-mono text-[10px] font-medium text-accent-amber-text transition-colors hover:bg-accent-amber hover:text-text-on-accent"
                >
                  <Eraser
                    className="h-3 w-3 shrink-0"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span className="hidden xl:inline">Bỏ chọn</span>
                </button>
              ) : null}

              {/* Overflow / Original File Actions Menu (⋯) */}
              <div ref={moreMenuContainerRef} className="relative">
                <button
                  ref={moreTriggerRef}
                  type="button"
                  data-testid="reader-more-menu-btn"
                  onClick={() => {
                    setZoomMenuOpen(false);
                    setMoreMenuOpen((prev) => !prev);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  aria-label="Tác vụ tệp gốc và xoay trang"
                  title="Tác vụ tệp gốc (Xoay, Mở tab mới, Tải, In)"
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-[5px] border transition-colors duration-100 ${
                    moreMenuOpen
                      ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                      : "border-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
                  }`}
                >
                  <MoreHorizontal
                    className="h-4 w-4"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>

                {moreMenuOpen ? (
                  <div
                    ref={moreMenuListRef}
                    role="menu"
                    data-testid="reader-more-menu"
                    aria-label="Tác vụ tệp gốc"
                    className="absolute right-0 top-8 z-40 w-56 rounded-[8px] border border-border-default bg-surface-overlay p-1 shadow-[var(--shadow-overlay)]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="reader-action-rotate"
                      disabled={!isPdfWithBlob}
                      onClick={handleRotatePdf}
                      title={
                        isPdfWithBlob
                          ? "Xoay các trang PDF theo chiều kim đồng hồ 90°"
                          : "Chỉ khả dụng cho tệp PDF"
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span className="inline-flex items-center gap-2">
                        <RotateCw
                          className="h-3.5 w-3.5 shrink-0 text-text-secondary"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>Xoay 90°</span>
                      </span>
                      {pdfRotation !== 0 ? (
                        <span className="rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-accent-amber-text">
                          {pdfRotation}°
                        </span>
                      ) : null}
                    </button>

                    <div
                      role="separator"
                      className="my-1 h-px bg-border-hairline"
                    />

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="reader-action-open-tab"
                      disabled={!activeBlob}
                      onClick={handleOpenInNewTab}
                      title={
                        activeBlob
                          ? "Mở tệp gốc trong trình xem mặc định của trình duyệt"
                          : "Tài liệu mẫu không kèm tệp nhị phân gốc"
                      }
                      className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ExternalLink
                        className="h-3.5 w-3.5 shrink-0 text-text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>Mở bằng trình duyệt (tab mới)</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="reader-action-download"
                      disabled={!activeBlob}
                      onClick={handleDownloadOriginal}
                      title={
                        activeBlob
                          ? `Tải xuống ${readerDocument.fileName}`
                          : "Tài liệu mẫu không kèm tệp nhị phân gốc"
                      }
                      className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Download
                        className="h-3.5 w-3.5 shrink-0 text-text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>Tải tệp gốc</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="reader-action-print"
                      disabled={!isPdfWithBlob}
                      onClick={handlePrintOriginal}
                      title={
                        isPdfWithBlob
                          ? "Mở hộp thoại in tài liệu PDF gốc"
                          : "Chỉ khả dụng cho tệp PDF gốc"
                      }
                      className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Printer
                        className="h-3.5 w-3.5 shrink-0 text-text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>In tài liệu</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </>
        ) : (
          <div className="flex min-w-0 items-center gap-2 px-1">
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
          </div>
        )}
      </div>

      {/* v2.3 Compact In-Document Search Bar (directly under Reader Toolbar) */}
      {searchOpen && hasLoadedUnits ? (
        <div
          data-testid="reader-search-bar"
          role="search"
          aria-label="Tìm kiếm văn bản trong tài liệu gốc"
          className="flex shrink-0 items-center gap-1.5 border-b border-border-hairline bg-surface-elevated px-2.5 py-1.5"
        >
          <Search
            className="h-3.5 w-3.5 shrink-0 text-status-streaming"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <label htmlFor="reader-in-doc-search-input" className="sr-only">
            Từ khóa tìm trong tài liệu
          </label>
          <input
            ref={searchInputRef}
            id="reader-in-doc-search-input"
            data-testid="reader-search-input"
            type="text"
            value={activeSearchQuery}
            onChange={(e) => {
              const nextQuery = e.target.value;
              const nextMatches =
                nextQuery.trim().length > 0
                  ? searchDocumentUnits(units, nextQuery)
                  : [];
              setSearchState((prev) => ({
                docId: readerDocId,
                query: nextQuery,
                activeIdx: 0,
                scrollNonce:
                  nextMatches.length > 0 ? prev.scrollNonce + 1 : prev.scrollNonce,
              }));
              if (nextMatches[0]) {
                setActiveUnitIndex(nextMatches[0].unitIndex);
              }
            }}
            onCompositionEnd={(e) => {
              searchCompositionEndRef.current = e.timeStamp;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setSearchOpen(false);
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                const nativeEv = e.nativeEvent as KeyboardEvent & {
                  keyCode?: number;
                };
                if (nativeEv.isComposing || nativeEv.keyCode === 229) return;
                if (
                  searchCompositionEndRef.current !== null &&
                  Math.abs(e.timeStamp - searchCompositionEndRef.current) < 50
                ) {
                  return;
                }
                stepSearchMatch(e.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Tìm trong tài liệu (hỗ trợ tiếng Việt không dấu)…"
            autoComplete="off"
            spellCheck={false}
            className="h-6 min-w-0 flex-1 bg-transparent text-[12.5px] text-text-primary placeholder:text-text-disabled focus:outline-none"
          />

          <span
            data-testid="reader-search-counter"
            aria-live="polite"
            className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-text-tertiary"
          >
            {activeSearchQuery.trim().length > 0
              ? searchMatches.length > 0
                ? `${safeMatchIdx + 1} / ${searchMatches.length}`
                : "0 / 0"
              : ""}
          </span>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-testid="reader-search-prev"
              disabled={searchMatches.length === 0}
              onClick={() => stepSearchMatch(-1)}
              aria-label="Kết quả tìm kiếm trước"
              title="Kết quả trước (Shift+Enter)"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
            >
              <ChevronUp
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              data-testid="reader-search-next"
              disabled={searchMatches.length === 0}
              onClick={() => stepSearchMatch(1)}
              aria-label="Kết quả tìm kiếm tiếp theo"
              title="Kết quả tiếp theo (Enter)"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary disabled:opacity-35"
            >
              <ChevronDown
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              data-testid="reader-search-close"
              onClick={() => setSearchOpen(false)}
              aria-label="Đóng thanh tìm kiếm"
              title="Đóng (Esc)"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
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
                    <X
                      className="h-3 w-3"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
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
                    <KeyRound
                      className="h-3 w-3"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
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
                    <ScanText
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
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
            <Compass
              className="h-3 w-3 text-accent-amber"
              strokeWidth={1.5}
              aria-hidden="true"
            />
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

      {/* Reader Content Body: Optional PageNavigatorDrawer + Live Viewer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {hasLoadedUnits && readerDocument ? (
          <PageNavigatorDrawer
            open={drawerOpen}
            format={readerDocument.format}
            units={units}
            activeUnitIndex={activeUnitIndex}
            linkedNodeCountsByUnit={linkedNodeCountsByUnit}
            searchMatchCountsByUnit={searchMatchCountsByUnit}
            onSelectUnit={(unitIdx) => jumpToUnit(unitIdx)}
            onClose={() => setDrawerOpen(false)}
          />
        ) : null}

        <div
          ref={readerBodyRef}
          className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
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
                <Plus
                  className="h-3 w-3 shrink-0"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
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
          ) : hasLoadedUnits && readerDocument ? (
            readerDocument.format === "pdf" && activeBlob ? (
              <PdfViewer
                key={readerDocument.id}
                blob={activeBlob}
                units={units}
                zoomMode={zoomMode}
                customZoom={customZoom}
                rotation={pdfRotation}
                activeUnitIndex={activeUnitIndex}
                scrollRequestNonce={navigationNonce}
                activeAnchor={visibleActiveAnchor}
                anchorPulseNonce={anchorPulseNonce}
                searchHighlightsByUnit={searchHighlightsByUnit}
                activeSearchTarget={activeSearchTarget}
                onVisibleUnitChange={handleVisibleUnitChange}
                onEffectiveZoomChange={setEffectiveZoom}
                onWheelZoom={handleStepZoom}
                onFocusActiveAnchorNode={
                  activeAnchorOwnerNodeId
                    ? handleFocusActiveAnchorNode
                    : undefined
                }
              />
            ) : (
              <PptxSlideViewer
                key={readerDocument.id}
                blob={activeBlob}
                units={units}
                unitKind={
                  readerDocument.format === "pdf" ? "pdf-page" : "pptx-slide"
                }
                zoomMode={zoomMode}
                customZoom={customZoom}
                activeUnitIndex={activeUnitIndex}
                scrollRequestNonce={navigationNonce}
                activeAnchor={visibleActiveAnchor}
                anchorPulseNonce={anchorPulseNonce}
                searchHighlightsByUnit={searchHighlightsByUnit}
                activeSearchTarget={activeSearchTarget}
                onVisibleUnitChange={handleVisibleUnitChange}
                onEffectiveZoomChange={setEffectiveZoom}
                onWheelZoom={handleStepZoom}
                onFocusActiveAnchorNode={
                  activeAnchorOwnerNodeId
                    ? handleFocusActiveAnchorNode
                    : undefined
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
      </div>
    </aside>
  );
}
