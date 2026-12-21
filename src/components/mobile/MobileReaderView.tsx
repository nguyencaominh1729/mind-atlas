"use client";

import { useMemo } from "react";
import { SourceReaderPane } from "@/components/reader/SourceReaderPane";
import { getAnchoredUnitIndices } from "@/lib/ui/mobile-navigation";
import { useAtlasStore } from "@/store/useAtlasStore";

/**
 * One-handed mobile Source Reader wrapper.
 * Keeps `SourceReaderPane` mounted across tab switches (preserving pdf.js canvas,
 * zoom, rotation, and scroll offset) and appends a tactile bottom Page Scrubber
 * with warm amber citation indicators whenever a document has > 1 page/slide.
 */
export function MobileReaderView() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const activeReaderDocumentId = useAtlasStore((s) => s.activeReaderDocumentId);
  const units = useAtlasStore((s) => s.units);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const graph = useAtlasStore((s) => s.graph);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);

  const readerDoc = useMemo(() => {
    if (activeDocument?.workspaceKind === "cross" && activeReaderDocumentId) {
      return (
        crossSourceDocuments.find((d) => d.id === activeReaderDocumentId) ??
        crossSourceDocuments[0] ??
        activeDocument
      );
    }
    return activeDocument;
  }, [activeDocument, activeReaderDocumentId, crossSourceDocuments]);

  const effectiveDocId = readerDoc?.id ?? activeDocument?.id ?? null;

  const anchoredZeroBased = useMemo(
    () => getAnchoredUnitIndices(graph, effectiveDocId),
    [graph, effectiveDocId],
  );

  const totalUnits = units.length;
  const currentPos = useMemo(() => {
    if (totalUnits === 0) return 0;
    const found = units.findIndex((u) => u.unitIndex === activeUnitIndex);
    if (found >= 0) return found;
    return Math.max(0, Math.min(totalUnits - 1, activeUnitIndex - 1));
  }, [units, totalUnits, activeUnitIndex]);

  const dotPositionsPct = useMemo(() => {
    if (totalUnits <= 1 || anchoredZeroBased.length === 0) return [];
    const denominator = totalUnits - 1;
    const seenPos = new Set<number>();
    const results: Array<{ pos: number; pct: number; unitNumber: number }> = [];

    for (const zeroIdx of anchoredZeroBased) {
      const unitNumber = zeroIdx + 1;
      const mappedPos = units.findIndex((u) => u.unitIndex === unitNumber);
      const pos =
        mappedPos >= 0
          ? mappedPos
          : zeroIdx >= 0 && zeroIdx < totalUnits
            ? zeroIdx
            : -1;
      if (pos < 0 || seenPos.has(pos)) continue;
      seenPos.add(pos);
      results.push({
        pos,
        pct: (pos / denominator) * 100,
        unitNumber: units[pos]?.unitIndex ?? unitNumber,
      });
    }
    return results;
  }, [anchoredZeroBased, totalUnits, units]);

  const isPptx = (readerDoc?.format ?? activeDocument?.format) === "pptx";
  const currentUnitNumber = units[currentPos]?.unitIndex ?? activeUnitIndex;
  const progressPct =
    totalUnits > 1 ? (currentPos / (totalUnits - 1)) * 100 : 0;

  return (
    <div
      data-testid="mobile-reader-view"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-void"
    >
      <div className="min-h-0 flex-1 overflow-hidden">
        <SourceReaderPane />
      </div>

      {totalUnits > 1 ? (
        <div
          data-testid="mobile-page-scrubber"
          className="shrink-0 border-t border-border-hairline bg-surface-base px-3.5 py-2"
        >
          <div className="flex items-center justify-between gap-2 pb-0.5">
            <label
              htmlFor="mobile-page-scrubber-input"
              className="font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
            >
              Trượt nhanh {isPptx ? "slide" : "trang"}
            </label>
            <span
              data-testid="mobile-scrubber-label"
              className="font-mono text-[11.5px] font-medium tabular-nums text-text-primary"
            >
              {isPptx ? "sl." : "p."}{" "}
              {String(currentUnitNumber).padStart(2, "0")} / {totalUnits}
            </span>
          </div>

          <div className="relative flex items-center">
            {/* Amber citation dots aligned along scrubber track */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[10px] top-1/2 z-0 h-2 -translate-y-1/2"
            >
              {dotPositionsPct.map((dot) => (
                <span
                  key={dot.pos}
                  data-testid="mobile-scrubber-anchor-dot"
                  data-unit-index={dot.unitNumber}
                  style={{ left: `${dot.pct}%` }}
                  className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface-base bg-accent-amber"
                />
              ))}
            </div>

            <input
              id="mobile-page-scrubber-input"
              data-testid="mobile-page-scrubber-input"
              type="range"
              min={0}
              max={totalUnits - 1}
              step={1}
              value={currentPos}
              aria-valuetext={`${isPptx ? "Slide" : "Trang"} ${currentUnitNumber} trên ${totalUnits}`}
              style={
                {
                  "--slider-progress": `${progressPct}%`,
                } as React.CSSProperties
              }
              onChange={(e) => {
                const nextPos = Number.parseInt(e.target.value, 10);
                const nextUnit = units[nextPos];
                if (nextUnit) {
                  jumpToUnit(nextUnit.unitIndex);
                }
              }}
              className="mobile-scrubber-range relative z-10"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
