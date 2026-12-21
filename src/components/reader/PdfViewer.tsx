"use client";

import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";
import { AlertCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AnchorHighlightOverlay,
  SearchHighlightOverlay,
  type ReaderPageSearchHighlight,
} from "@/components/reader/AnchorHighlightOverlay";
import { loadPdfJsClient } from "@/lib/parsers/pdf-parser";
import {
  computeReaderFitScale,
  normalizeRotation,
  transformNormalizedRectForRotation,
  type ReaderRotation,
  type ReaderSize,
  type ReaderZoomMode,
} from "@/lib/reader/reader-controls";
import type { DocumentUnit, NormalizedRect, SourceAnchor } from "@/types/atlas";

export interface ActiveSearchScrollTarget {
  unitIndex: number;
  rect?: NormalizedRect;
  nonce: number;
}

interface PdfViewerProps {
  blob: Blob;
  units: DocumentUnit[];
  zoomMode: ReaderZoomMode;
  customZoom: number;
  rotation: ReaderRotation;
  activeUnitIndex: number;
  scrollRequestNonce: number;
  activeAnchor: SourceAnchor | null;
  anchorPulseNonce: number;
  searchHighlightsByUnit?: ReadonlyMap<number, readonly ReaderPageSearchHighlight[]>;
  activeSearchTarget?: ActiveSearchScrollTarget | null;
  onVisibleUnitChange: (unitIndex: number) => void;
  onEffectiveZoomChange?: (scale: number) => void;
  onWheelZoom?: (direction: "in" | "out") => void;
  onFocusActiveAnchorNode?: () => void;
}

interface PdfPageStageProps {
  pdf: PDFDocumentProxy;
  unit: DocumentUnit;
  pageWidth: number;
  rotation: ReaderRotation;
  shouldRender: boolean;
  anchor: SourceAnchor | null;
  anchorPulseNonce: number;
  searchHighlights: readonly ReaderPageSearchHighlight[];
  registerPageElement: (unitIndex: number, el: HTMLDivElement | null) => void;
  onFocusActiveAnchorNode?: () => void;
}

const DEFAULT_PDF_BASE_WIDTH = 595;
const WHEEL_ZOOM_COOLDOWN_MS = 70;

function isRenderCancelled(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  return name === "RenderingCancelledException";
}

function PdfPageStage({
  pdf,
  unit,
  pageWidth,
  rotation,
  shouldRender,
  anchor,
  anchorPulseNonce,
  searchHighlights,
  registerPageElement,
  onFocusActiveAnchorNode,
}: PdfPageStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [rendered, setRendered] = useState(false);

  const rawAspectRatio = unit.aspectRatio || 0.77;
  const effectiveAspectRatio =
    rotation === 90 || rotation === 270 ? 1 / rawAspectRatio : rawAspectRatio;
  const pageHeight = Math.max(120, Math.round(pageWidth / effectiveAspectRatio));

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;

    const renderPage = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Cancel any in-flight render task for this page before starting a new one
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore synchronous cancel edge cases
        }
        renderTaskRef.current = null;
      }

      try {
        const page = await pdf.getPage(unit.unitIndex);
        if (cancelled) {
          page.cleanup();
          return;
        }

        const effectiveRotation = normalizeRotation((page.rotate || 0) + rotation);
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: effectiveRotation,
        });
        const cssScale =
          baseViewport.width > 0 ? pageWidth / baseViewport.width : 1;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({
          scale: cssScale * dpr,
          rotation: effectiveRotation,
        });

        canvas.width = Math.max(1, Math.ceil(renderViewport.width));
        canvas.height = Math.max(1, Math.ceil(renderViewport.height));

        const task = page.render({
          canvas,
          viewport: renderViewport,
        });
        renderTaskRef.current = task;

        await task.promise;
        if (!cancelled) {
          setRendered(true);
        }
        page.cleanup();
      } catch (error) {
        if (!isRenderCancelled(error) && !cancelled) {
          setRendered(false);
        }
      } finally {
        renderTaskRef.current = null;
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cleanup cancellation errors
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdf, unit.unitIndex, pageWidth, rotation, shouldRender]);

  const hasAnchorOnPage =
    anchor !== null &&
    anchor.unitKind === "pdf-page" &&
    anchor.unitIndex === unit.unitIndex;

  return (
    <div
      ref={(el) => registerPageElement(unit.unitIndex, el)}
      data-unit-index={unit.unitIndex}
      className="flex flex-col items-center gap-1.5"
    >
      <div className="flex w-full max-w-full items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary tabular-nums">
            P. {String(unit.unitIndex).padStart(2, "0")}
          </span>
          {rotation !== 0 ? (
            <span className="rounded-[4px] border border-border-default bg-surface-subtle px-1 py-0.5 font-mono text-[9.5px] leading-none tabular-nums text-text-secondary">
              {rotation}°
            </span>
          ) : null}
          {unit.ocrProcessed ? (
            <span
              data-testid="pdf-page-ocr-badge"
              title="Trang đã được nhận diện chữ (OCR) bằng Gemini Vision"
              className="rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase leading-none tracking-[0.08em] text-accent-amber-text"
            >
              OCR
            </span>
          ) : null}
        </div>
        {unit.heading ? (
          <span className="max-w-[75%] truncate text-[11px] text-text-tertiary">
            {unit.heading}
          </span>
        ) : null}
      </div>

      <div
        data-reader-stage-unit={unit.unitIndex}
        data-rotation={rotation}
        style={{ width: `${pageWidth}px`, height: `${pageHeight}px` }}
        className={`relative overflow-hidden rounded-[6px] border bg-surface-elevated ${
          hasAnchorOnPage ? "border-border-accent" : "border-border-hairline"
        }`}
      >
        {shouldRender ? (
          <canvas
            ref={canvasRef}
            style={{ width: `${pageWidth}px`, height: `${pageHeight}px` }}
            className="block"
            aria-label={`Trang PDF ${unit.unitIndex}`}
          />
        ) : null}

        {/* Transparent normalized 0..1 selectable text layer enabling highlight-to-node on PDF pages */}
        {shouldRender && rendered && unit.spans.length > 0 ? (
          <div
            data-testid="pdf-text-layer"
            data-rotation={rotation}
            className="absolute inset-0 z-10 overflow-hidden select-text cursor-text"
          >
            {unit.spans.map((span, idx) => {
              const tRect =
                rotation === 0
                  ? span.rect
                  : transformNormalizedRectForRotation(span.rect, rotation);
              const approxFontPx =
                rotation === 90 || rotation === 270
                  ? Math.max(8, Math.round(tRect.w * pageWidth * 0.85))
                  : Math.max(8, Math.round(tRect.h * pageHeight * 0.85));

              return (
                <span
                  key={`${unit.unitIndex}-pdfspan-${idx}-${span.start}`}
                  style={{
                    left: `${tRect.x * 100}%`,
                    top: `${tRect.y * 100}%`,
                    width: `${Math.max(tRect.w * 100, 0.5)}%`,
                    height: `${Math.max(tRect.h * 100, 1.2)}%`,
                    fontSize: `${approxFontPx}px`,
                  }}
                  className="absolute overflow-hidden whitespace-pre leading-none text-transparent selection:bg-accent-amber/30 selection:text-transparent"
                >
                  {span.text}{" "}
                </span>
              );
            })}
          </div>
        ) : null}

        {!rendered ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-elevated/90">
            <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
              {shouldRender
                ? `Đang kết xuất trang ${unit.unitIndex}…`
                : `Trang ${unit.unitIndex}`}
            </span>
          </div>
        ) : null}

        {searchHighlights.length > 0 ? (
          <SearchHighlightOverlay
            highlights={searchHighlights}
            rotation={rotation}
            label={`Kết quả tìm kiếm tại trang ${unit.unitIndex}`}
          />
        ) : null}

        {hasAnchorOnPage && anchor ? (
          <AnchorHighlightOverlay
            rects={anchor.rects}
            pulseNonce={anchorPulseNonce}
            confidence={anchor.confidence}
            rotation={rotation}
            label={`Trích dẫn nổi bật tại trang ${unit.unitIndex}`}
            onClickHighlight={onFocusActiveAnchorNode}
          />
        ) : null}
      </div>
    </div>
  );
}

export function PdfViewer({
  blob,
  units,
  zoomMode,
  customZoom,
  rotation,
  activeUnitIndex,
  scrollRequestNonce,
  activeAnchor,
  anchorPulseNonce,
  searchHighlightsByUnit,
  activeSearchTarget,
  onVisibleUnitChange,
  onEffectiveZoomChange,
  onWheelZoom,
  onFocusActiveAnchorNode,
}: PdfViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const ignoreObserverUntilRef = useRef<number>(0);
  const lastWheelZoomAtRef = useRef<number>(0);
  const [pdfState, setPdfState] = useState<{
    blob: Blob | null;
    doc: PDFDocumentProxy | null;
    baseSize: ReaderSize | null;
    error: string | null;
  }>({ blob: null, doc: null, baseSize: null, error: null });
  const [containerSize, setContainerSize] = useState<ReaderSize>({
    width: 480,
    height: 680,
  });
  const [visibleUnits, setVisibleUnits] = useState<Set<number>>(
    () => new Set([units[0]?.unitIndex ?? 1]),
  );

  const pdfProxy = pdfState.blob === blob ? pdfState.doc : null;
  const loadError = pdfState.blob === blob ? pdfState.error : null;

  const naturalBaseSize: ReaderSize = useMemo(() => {
    if (pdfState.blob === blob && pdfState.baseSize) {
      return pdfState.baseSize;
    }
    const aspect = units[0]?.aspectRatio || 0.77;
    return {
      width: DEFAULT_PDF_BASE_WIDTH,
      height: Math.max(200, Math.round(DEFAULT_PDF_BASE_WIDTH / aspect)),
    };
  }, [pdfState.blob, pdfState.baseSize, blob, units]);

  const rotatedBaseSize: ReaderSize = useMemo(() => {
    if (rotation === 90 || rotation === 270) {
      return {
        width: naturalBaseSize.height,
        height: naturalBaseSize.width,
      };
    }
    return naturalBaseSize;
  }, [naturalBaseSize, rotation]);

  const effectiveScale = useMemo(() => {
    if (zoomMode === "custom") {
      return customZoom;
    }
    return computeReaderFitScale(zoomMode, containerSize, rotatedBaseSize, {
      paddingX: 36,
      paddingY: 64,
    });
  }, [zoomMode, customZoom, containerSize, rotatedBaseSize]);

  useEffect(() => {
    onEffectiveZoomChange?.(effectiveScale);
  }, [effectiveScale, onEffectiveZoomChange]);

  // Open PDFDocumentProxy lazily in browser and dispose cleanly on change/unmount
  useEffect(() => {
    let disposed = false;
    let activeTask: PDFDocumentLoadingTask | null = null;

    const openDocument = async () => {
      try {
        const pdfjs = await loadPdfJsClient();
        const raw = await blob.arrayBuffer();
        if (disposed) return;

        const copy = new Uint8Array(raw);
        const loadingTask = pdfjs.getDocument({ data: copy });
        activeTask = loadingTask;
        const doc = await loadingTask.promise;
        if (disposed) {
          await loadingTask.destroy();
          return;
        }

        let detectedBaseSize: ReaderSize | null = null;
        try {
          const firstUnitIdx = Math.max(
            1,
            Math.min(doc.numPages, units[0]?.unitIndex ?? 1),
          );
          const firstPage = await doc.getPage(firstUnitIdx);
          const vp = firstPage.getViewport({ scale: 1 });
          if (vp.width > 0 && vp.height > 0) {
            detectedBaseSize = { width: vp.width, height: vp.height };
          }
          firstPage.cleanup();
        } catch {
          detectedBaseSize = null;
        }

        if (!disposed) {
          setPdfState({
            blob,
            doc,
            baseSize: detectedBaseSize,
            error: null,
          });
        }
      } catch (error) {
        if (!disposed) {
          setPdfState({
            blob,
            doc: null,
            baseSize: null,
            error:
              error instanceof Error
                ? error.message
                : "Không thể hiển thị tệp PDF này.",
          });
        }
      }
    };

    void openDocument();

    return () => {
      disposed = true;
      if (activeTask) {
        void activeTask.destroy();
      }
    };
  }, [blob, units]);

  // Observe available pane width & height for accurate fit-width and fit-page scaling
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const updateSize = () => {
      if (container.clientWidth <= 0) return;
      setContainerSize({
        width: container.clientWidth,
        height: container.clientHeight,
      });
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [pdfProxy]);

  // Scoped Ctrl/Cmd + Wheel zoom inside PDF reader without hijacking Canvas zoom
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !onWheelZoom) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.deltaY === 0) return;

      const now = Date.now();
      if (now - lastWheelZoomAtRef.current < WHEEL_ZOOM_COOLDOWN_MS) return;
      lastWheelZoomAtRef.current = now;
      onWheelZoom(event.deltaY < 0 ? "in" : "out");
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [onWheelZoom, pdfProxy]);

  // Track visible pages so only visible + ±1 adjacent pages render onto <canvas>
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;

    const visibleMap = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const rawIdx = (entry.target as HTMLElement).dataset.unitIndex;
          const idx = rawIdx ? Number.parseInt(rawIdx, 10) : Number.NaN;
          if (!Number.isFinite(idx)) continue;

          if (entry.isIntersecting) {
            visibleMap.set(idx, entry.intersectionRatio);
          } else {
            visibleMap.delete(idx);
          }
        }

        const nextVisible = new Set<number>(visibleMap.keys());
        if (nextVisible.size > 0) {
          setVisibleUnits(nextVisible);
          let primaryUnit = -1;
          let maxRatio = -1;
          for (const [unitIdx, ratio] of visibleMap.entries()) {
            if (ratio > maxRatio) {
              maxRatio = ratio;
              primaryUnit = unitIdx;
            }
          }
          if (primaryUnit > 0 && Date.now() >= ignoreObserverUntilRef.current) {
            onVisibleUnitChange(primaryUnit);
          }
        }
      },
      {
        root,
        rootMargin: "220px 0px",
        threshold: [0.05, 0.25, 0.6],
      },
    );

    for (const el of pageElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [units, pdfProxy, onVisibleUnitChange]);

  // Scroll smoothly to target page when user navigates via page scrubber or drawer
  useEffect(() => {
    if (scrollRequestNonce === 0) return;
    ignoreObserverUntilRef.current = Date.now() + 600;
    const container = scrollContainerRef.current;
    const target = pageElementsRef.current.get(activeUnitIndex);
    if (!container || !target) return;

    const raf = window.requestAnimationFrame(() => {
      if (container.clientHeight <= 0) return;
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      container.scrollTo({
        top: Math.max(0, target.offsetTop - 16),
        behavior: reducedMotion ? "auto" : "smooth",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeUnitIndex, scrollRequestNonce]);

  // Scroll smoothly to exact anchor y-position (accounting for rotation) when Locate & Highlight fires
  useEffect(() => {
    if (!activeAnchor || activeAnchor.unitKind !== "pdf-page") return;
    ignoreObserverUntilRef.current = Date.now() + 650;
    const container = scrollContainerRef.current;
    const target = pageElementsRef.current.get(activeAnchor.unitIndex);
    if (!container || !target) return;

    const scrollToAnchor = (instant: boolean) => {
      if (container.clientHeight <= 0) return;
      const rawRect = activeAnchor.rects[0];
      const mappedRect = rawRect
        ? transformNormalizedRectForRotation(rawRect, rotation)
        : null;
      const yRatio = mappedRect ? mappedRect.y : 0;
      const targetTop =
        target.offsetTop +
        yRatio * target.clientHeight -
        container.clientHeight * 0.28;
      const reducedMotion =
        instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: reducedMotion ? "auto" : "smooth",
      });
    };

    const raf1 = window.requestAnimationFrame(() => {
      scrollToAnchor(false);
    });
    const timer = window.setTimeout(() => {
      scrollToAnchor(true);
    }, 180);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
    };
  }, [activeAnchor, anchorPulseNonce, containerSize.width, effectiveScale, rotation]);

  // Scroll smoothly to active in-document search result
  useEffect(() => {
    if (!activeSearchTarget || activeSearchTarget.nonce === 0) return;
    ignoreObserverUntilRef.current = Date.now() + 650;
    const container = scrollContainerRef.current;
    const target = pageElementsRef.current.get(activeSearchTarget.unitIndex);
    if (!container || !target) return;

    const raf = window.requestAnimationFrame(() => {
      if (container.clientHeight <= 0) return;
      const mappedRect = activeSearchTarget.rect
        ? transformNormalizedRectForRotation(activeSearchTarget.rect, rotation)
        : null;
      const yRatio = mappedRect ? mappedRect.y : 0;
      const targetTop =
        target.offsetTop +
        yRatio * target.clientHeight -
        container.clientHeight * 0.3;
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: reducedMotion ? "auto" : "smooth",
      });
    });

    return () => window.cancelAnimationFrame(raf);
  }, [activeSearchTarget, rotation]);

  const renderSet = useMemo(() => {
    const allowed = new Set<number>();
    const unitIndices = units.map((u) => u.unitIndex);
    const indexPos = new Map<number, number>();
    unitIndices.forEach((u, i) => indexPos.set(u, i));

    const addWithNeighbors = (uIdx: number) => {
      const pos = indexPos.get(uIdx);
      if (pos === undefined) return;
      allowed.add(unitIndices[pos]);
      if (pos > 0) allowed.add(unitIndices[pos - 1]);
      if (pos < unitIndices.length - 1) allowed.add(unitIndices[pos + 1]);
    };

    for (const v of visibleUnits) addWithNeighbors(v);
    addWithNeighbors(activeUnitIndex);
    if (activeAnchor) addWithNeighbors(activeAnchor.unitIndex);
    if (activeSearchTarget) addWithNeighbors(activeSearchTarget.unitIndex);

    return allowed;
  }, [units, visibleUnits, activeUnitIndex, activeAnchor, activeSearchTarget]);

  const registerPageElement = (unitIndex: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(unitIndex, el);
    } else {
      pageElementsRef.current.delete(unitIndex);
    }
  };

  const pageWidth = Math.max(
    180,
    Math.round(rotatedBaseSize.width * effectiveScale),
  );

  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div
          role="alert"
          className="flex max-w-sm items-start gap-2.5 rounded-[8px] border border-status-danger/50 bg-surface-elevated p-4 text-[13px] text-text-secondary"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-status-danger"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div>
            <p className="font-medium text-text-primary">
              Không thể mở trình xem PDF
            </p>
            <p className="mt-1 text-[12px] text-text-tertiary">{loadError}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!pdfProxy) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="font-mono text-[12px] text-text-tertiary">
          Đang khởi tạo PDF worker cục bộ…
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      data-testid="pdf-viewer-scroll"
      className="studio-scroll relative h-full overflow-auto bg-surface-base px-4 py-5"
    >
      <div className="mx-auto flex w-fit flex-col items-center gap-6">
        {units.map((unit) => (
          <PdfPageStage
            key={unit.unitIndex}
            pdf={pdfProxy}
            unit={unit}
            pageWidth={pageWidth}
            rotation={rotation}
            shouldRender={renderSet.has(unit.unitIndex)}
            anchor={activeAnchor}
            anchorPulseNonce={anchorPulseNonce}
            searchHighlights={searchHighlightsByUnit?.get(unit.unitIndex) ?? []}
            registerPageElement={registerPageElement}
            onFocusActiveAnchorNode={onFocusActiveAnchorNode}
          />
        ))}
      </div>
    </div>
  );
}
