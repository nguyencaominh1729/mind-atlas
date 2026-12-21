"use client";

import { ChevronRight, Image as ImageIcon, StickyNote } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AnchorHighlightOverlay,
  SearchHighlightOverlay,
  type ReaderPageSearchHighlight,
} from "@/components/reader/AnchorHighlightOverlay";
import type { ActiveSearchScrollTarget } from "@/components/reader/PdfViewer";
import { createPptxMediaSession } from "@/lib/parsers/pptx-parser";
import {
  computeReaderFitScale,
  type ReaderSize,
  type ReaderZoomMode,
} from "@/lib/reader/reader-controls";
import type { DocumentUnit, SourceAnchor, SourceUnitKind } from "@/types/atlas";

interface PptxSlideViewerProps {
  blob?: Blob | null;
  units: DocumentUnit[];
  unitKind?: SourceUnitKind;
  zoomMode: ReaderZoomMode;
  customZoom: number;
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

const DEFAULT_SLIDE_BASE_WIDTH = 640;
const WHEEL_ZOOM_COOLDOWN_MS = 70;

export function PptxSlideViewer({
  blob,
  units,
  unitKind = "pptx-slide",
  zoomMode,
  customZoom,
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
}: PptxSlideViewerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const slideElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const ignoreObserverUntilRef = useRef<number>(0);
  const lastWheelZoomAtRef = useRef<number>(0);
  const [containerSize, setContainerSize] = useState<ReaderSize>({
    width: 480,
    height: 680,
  });
  const [mediaState, setMediaState] = useState<{
    blob: Blob | null;
    urls: Record<string, string>;
  }>({ blob: null, urls: {} });

  const baseSlideSize: ReaderSize = useMemo(() => {
    const aspect = units[0]?.aspectRatio || 16 / 9;
    return {
      width: DEFAULT_SLIDE_BASE_WIDTH,
      height: Math.max(200, Math.round(DEFAULT_SLIDE_BASE_WIDTH / aspect)),
    };
  }, [units]);

  const effectiveScale = useMemo(() => {
    if (zoomMode === "custom") {
      return customZoom;
    }
    return computeReaderFitScale(zoomMode, containerSize, baseSlideSize, {
      paddingX: 36,
      paddingY: 64,
    });
  }, [zoomMode, customZoom, containerSize, baseSlideSize]);

  useEffect(() => {
    onEffectiveZoomChange?.(effectiveScale);
  }, [effectiveScale, onEffectiveZoomChange]);

  const uniqueMediaPaths = useMemo(() => {
    const paths = new Set<string>();
    for (const unit of units) {
      if (!unit.media) continue;
      for (const item of unit.media) {
        paths.add(item.path);
      }
    }
    return Array.from(paths);
  }, [units]);

  // StrictMode-safe ObjectURL lifecycle: fresh session per effect mount,
  // clean URL.revokeObjectURL on cleanup/blob switch/unmount.
  useEffect(() => {
    if (!blob || uniqueMediaPaths.length === 0) return;

    let cancelled = false;
    const session = createPptxMediaSession(blob);

    const resolveAllMedia = async () => {
      const entries = await Promise.all(
        uniqueMediaPaths.map(async (path) => {
          const url = await session.getUrl(path);
          return [path, url] as const;
        }),
      );
      if (cancelled) return;

      const resolved: Record<string, string> = {};
      for (const [path, url] of entries) {
        if (url) resolved[path] = url;
      }
      setMediaState({ blob, urls: resolved });
    };

    void resolveAllMedia();

    return () => {
      cancelled = true;
      session.dispose();
    };
  }, [blob, uniqueMediaPaths]);

  const mediaUrls = blob && mediaState.blob === blob ? mediaState.urls : {};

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
  }, []);

  // Scoped Ctrl/Cmd + Wheel zoom inside Slide reader without affecting Canvas zoom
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
  }, [onWheelZoom]);

  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const rawIdx = (entry.target as HTMLElement).dataset.unitIndex;
          const idx = rawIdx ? Number.parseInt(rawIdx, 10) : Number.NaN;
          if (!Number.isFinite(idx)) continue;
          if (entry.isIntersecting) {
            ratios.set(idx, entry.intersectionRatio);
          } else {
            ratios.delete(idx);
          }
        }
        let primary = -1;
        let maxRatio = -1;
        for (const [idx, r] of ratios.entries()) {
          if (r > maxRatio) {
            maxRatio = r;
            primary = idx;
          }
        }
        if (primary > 0 && Date.now() >= ignoreObserverUntilRef.current) {
          onVisibleUnitChange(primary);
        }
      },
      { root, threshold: [0.1, 0.5] },
    );

    for (const el of slideElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [units, onVisibleUnitChange]);

  const slideWidth = Math.max(
    220,
    Math.round(baseSlideSize.width * effectiveScale),
  );
  const slideTypographyScale = slideWidth / DEFAULT_SLIDE_BASE_WIDTH;
  const titleFontPx = Math.max(
    8,
    Math.round(21 * slideTypographyScale * 10) / 10,
  );
  const bodyFontPx = Math.max(
    6.5,
    Math.round(15.5 * slideTypographyScale * 10) / 10,
  );

  useEffect(() => {
    if (scrollRequestNonce === 0) return;
    ignoreObserverUntilRef.current = Date.now() + 600;
    const container = scrollContainerRef.current;
    const target = slideElementsRef.current.get(activeUnitIndex);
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

  useEffect(() => {
    if (!activeAnchor || activeAnchor.unitKind !== unitKind) return;
    ignoreObserverUntilRef.current = Date.now() + 650;
    const container = scrollContainerRef.current;
    const target = slideElementsRef.current.get(activeAnchor.unitIndex);
    if (!container || !target) return;

    const scrollToAnchor = (instant: boolean) => {
      if (container.clientHeight <= 0) return;
      const firstRect = activeAnchor.rects[0];
      const yRatio = firstRect ? firstRect.y : 0;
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
  }, [activeAnchor, anchorPulseNonce, unitKind, slideWidth]);

  // Scroll smoothly to active in-document search result
  useEffect(() => {
    if (!activeSearchTarget || activeSearchTarget.nonce === 0) return;
    ignoreObserverUntilRef.current = Date.now() + 650;
    const container = scrollContainerRef.current;
    const target = slideElementsRef.current.get(activeSearchTarget.unitIndex);
    if (!container || !target) return;

    const raf = window.requestAnimationFrame(() => {
      if (container.clientHeight <= 0) return;
      const yRatio = activeSearchTarget.rect ? activeSearchTarget.rect.y : 0;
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
  }, [activeSearchTarget]);

  return (
    <div
      ref={scrollContainerRef}
      data-testid="pptx-viewer-scroll"
      className="studio-scroll relative h-full overflow-auto bg-surface-base px-4 py-5"
    >
      <div className="mx-auto flex w-fit flex-col items-center gap-6">
        {units.map((unit) => {
          const hasAnchor =
            activeAnchor !== null &&
            activeAnchor.unitKind === unitKind &&
            activeAnchor.unitIndex === unit.unitIndex;
          const searchHighlights =
            searchHighlightsByUnit?.get(unit.unitIndex) ?? [];

          return (
            <div
              key={unit.unitIndex}
              ref={(el) => {
                if (el) {
                  slideElementsRef.current.set(unit.unitIndex, el);
                } else {
                  slideElementsRef.current.delete(unit.unitIndex);
                }
              }}
              data-unit-index={unit.unitIndex}
              style={{ width: `${slideWidth}px` }}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between px-0.5">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary tabular-nums">
                  {unitKind === "pdf-page" ? "PAGE" : "SLIDE"}{" "}
                  {String(unit.unitIndex).padStart(2, "0")}
                </span>
                <span className="max-w-[75%] truncate text-[11px] text-text-tertiary">
                  {unit.heading ?? `${unit.spans.length} khối văn bản`}
                </span>
              </div>

              {/* Structural Slide Frame honoring exact OOXML aspectRatio */}
              <div
                data-reader-stage-unit={unit.unitIndex}
                data-rotation={0}
                style={{
                  width: `${slideWidth}px`,
                  aspectRatio: String(unit.aspectRatio || 16 / 9),
                }}
                className={`relative overflow-hidden rounded-[6px] border bg-surface-elevated ${
                  hasAnchor ? "border-border-accent" : "border-border-hairline"
                }`}
              >
                {/* Embedded slide media */}
                {unit.media?.map((img, idx) => {
                  const resolvedUrl = mediaUrls[img.path];
                  return (
                    <div
                      key={`${unit.unitIndex}-img-${idx}-${img.path}`}
                      style={{
                        left: `${img.rect.x * 100}%`,
                        top: `${img.rect.y * 100}%`,
                        width: `${img.rect.w * 100}%`,
                        height: `${img.rect.h * 100}%`,
                      }}
                      className="absolute overflow-hidden rounded-[4px] border border-border-hairline bg-surface-base/80"
                    >
                      {resolvedUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolvedUrl}
                          alt={
                            img.alt ?? `Hình minh họa slide ${unit.unitIndex}`
                          }
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-text-disabled">
                          <ImageIcon
                            className="h-4 w-4"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Positioned OOXML text blocks */}
                {unit.spans.map((span, idx) => {
                  const isLikelyTitle =
                    idx === 0 &&
                    unit.heading !== undefined &&
                    span.text === unit.heading;

                  return (
                    <div
                      key={`${unit.unitIndex}-span-${idx}-${span.start}`}
                      style={{
                        left: `${span.rect.x * 100}%`,
                        top: `${span.rect.y * 100}%`,
                        width: `${Math.max(span.rect.w * 100, 4)}%`,
                        height: `${Math.max(span.rect.h * 100, 2)}%`,
                        fontSize: `${isLikelyTitle ? titleFontPx : bodyFontPx}px`,
                      }}
                      className={`absolute overflow-hidden px-1 py-0.5 leading-[1.3] select-text cursor-text selection:bg-accent-amber/30 selection:text-text-primary ${
                        isLikelyTitle
                          ? "font-editorial font-medium text-text-primary"
                          : "text-text-secondary"
                      }`}
                    >
                      {span.text}
                    </div>
                  );
                })}

                {unit.spans.length === 0 &&
                (!unit.media || unit.media.length === 0) ? (
                  <div className="flex h-full w-full items-center justify-center font-mono text-[11px] text-text-disabled">
                    Slide trống
                  </div>
                ) : null}

                {searchHighlights.length > 0 ? (
                  <SearchHighlightOverlay
                    highlights={searchHighlights}
                    rotation={0}
                    label={`Kết quả tìm kiếm tại slide ${unit.unitIndex}`}
                  />
                ) : null}

                {hasAnchor && activeAnchor ? (
                  <AnchorHighlightOverlay
                    rects={activeAnchor.rects}
                    pulseNonce={anchorPulseNonce}
                    confidence={activeAnchor.confidence}
                    label={`Trích dẫn nổi bật tại slide ${unit.unitIndex}`}
                    onClickHighlight={onFocusActiveAnchorNode}
                  />
                ) : null}
              </div>

              {/* Collapsible Speaker Notes disclosure (native <details>, no heading inside <summary>) */}
              {unit.speakerNotes ? (
                <details className="group rounded-[6px] border border-border-hairline bg-surface-elevated">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12px] font-medium text-text-secondary select-none hover:text-text-primary [&::-webkit-details-marker]:hidden">
                    <ChevronRight
                      className="h-3.5 w-3.5 text-text-tertiary transition-transform duration-150 group-open:rotate-90"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <StickyNote
                      className="h-3.5 w-3.5 text-accent-sand"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Speaker Notes</span>
                    <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.06em] text-text-tertiary">
                      SL. {String(unit.unitIndex).padStart(2, "0")}
                    </span>
                  </summary>
                  <div className="border-t border-border-hairline px-3 py-2.5 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-text-secondary select-text selection:bg-accent-amber/30 selection:text-text-primary">
                    {unit.speakerNotes}
                  </div>
                </details>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
