"use client";

import {
  CheckCircle2,
  ChevronRight,
  Crosshair,
  FileSearch,
  ListTree,
  Quote,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  alignQuoteToAnchors,
  type AnchorAlignmentResult,
} from "@/lib/parsers/anchor-aligner";
import { useAtlasStore } from "@/store/useAtlasStore";

function pickSampleQuoteFromText(plainText: string): string {
  const lines = plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 12);

  if (lines.length === 0) {
    return plainText.trim().slice(0, 110);
  }

  const candidate = lines.length > 1 ? lines[1] : lines[0];
  return candidate.slice(0, 140);
}

export function AnchorTestBenchPanel() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const focusAnchor = useAtlasStore((s) => s.focusAnchor);
  const clearActiveAnchor = useAtlasStore((s) => s.clearActiveAnchor);

  const [benchState, setBenchState] = useState<{
    docId: string | null;
    unitIndex: number;
    quoteInput: string;
    lastResult: {
      unitIndex: number;
      query: string;
      alignment: AnchorAlignmentResult;
    } | null;
  }>({
    docId: null,
    unitIndex: 1,
    quoteInput: "",
    lastResult: null,
  });

  const currentDocId = activeDocument?.id ?? null;
  const isForCurrentDoc = benchState.docId === currentDocId;
  const benchUnitIndex = isForCurrentDoc
    ? benchState.unitIndex
    : (units[0]?.unitIndex ?? 1);
  const quoteInput = isForCurrentDoc ? benchState.quoteInput : "";
  const lastResult = isForCurrentDoc ? benchState.lastResult : null;

  const selectedUnit = useMemo(
    () => units.find((u) => u.unitIndex === benchUnitIndex) ?? units[0] ?? null,
    [units, benchUnitIndex],
  );

  const updateBench = (
    patch: Partial<{
      unitIndex: number;
      quoteInput: string;
      lastResult: {
        unitIndex: number;
        query: string;
        alignment: AnchorAlignmentResult;
      } | null;
    }>,
  ) => {
    setBenchState((prev) => ({
      docId: currentDocId,
      unitIndex:
        patch.unitIndex ??
        (prev.docId === currentDocId ? prev.unitIndex : (units[0]?.unitIndex ?? 1)),
      quoteInput:
        patch.quoteInput ?? (prev.docId === currentDocId ? prev.quoteInput : ""),
      lastResult:
        patch.lastResult !== undefined
          ? patch.lastResult
          : prev.docId === currentDocId
            ? prev.lastResult
            : null,
    }));
  };

  if (!activeDocument || units.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-text-tertiary">
        Chưa có tài liệu nào để kiểm thử căn chỉnh tọa độ trích dẫn 0..1.
      </div>
    );
  }

  const unitPrefix = activeDocument.format === "pdf" ? "p." : "sl.";

  const handleLocateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUnit) return;
    const trimmed = quoteInput.trim();
    if (!trimmed) return;

    const alignment = alignQuoteToAnchors(selectedUnit, trimmed);
    updateBench({
      lastResult: {
        unitIndex: selectedUnit.unitIndex,
        query: trimmed,
        alignment,
      },
    });

    if (alignment.rects.length > 0) {
      focusAnchor({
        id: `bench_${activeDocument.id}_u${selectedUnit.unitIndex}_${Date.now()}`,
        documentId: activeDocument.id,
        unitKind: activeDocument.format === "pdf" ? "pdf-page" : "pptx-slide",
        unitIndex: selectedUnit.unitIndex,
        rects: alignment.rects,
        quote: trimmed,
        charRange: alignment.charRange,
        confidence: alignment.confidence,
      });
    } else {
      clearActiveAnchor();
    }
  };

  return (
    <div className="space-y-4 p-4">
      {/* Interactive Anchor Aligner Bench */}
      <div className="rounded-[8px] border border-border-default bg-surface-elevated p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-2.5">
          <div className="flex items-center gap-2">
            <Crosshair
              className="h-4 w-4 text-accent-amber"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <h2 className="text-[13.5px] font-semibold text-text-primary">
              Anchor Test Bench (0..1 Debug)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              const target =
                units.find((u) => u.unitIndex === activeUnitIndex) ?? selectedUnit;
              if (!target) return;
              updateBench({
                unitIndex: target.unitIndex,
                quoteInput: pickSampleQuoteFromText(target.plainText),
                lastResult: null,
              });
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-border-default bg-surface-base px-2.5 font-mono text-[11px] text-text-secondary transition-colors hover:border-border-accent hover:text-accent-amber"
          >
            <Quote className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            Lấy câu mẫu từ {unitPrefix} {activeUnitIndex}
          </button>
        </div>

        <form onSubmit={handleLocateSubmit} className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[140px_1fr]">
            <div>
              <label
                htmlFor="bench-unit-select"
                className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary"
              >
                Trang / Slide
              </label>
              <select
                id="bench-unit-select"
                value={benchUnitIndex}
                onChange={(e) => {
                  const nextIdx = Number.parseInt(e.target.value, 10);
                  updateBench({ unitIndex: nextIdx, lastResult: null });
                }}
                className="h-8 w-full rounded-[6px] border border-border-default bg-surface-base px-2 font-mono text-[12px] tabular-nums text-text-primary"
              >
                {units.map((u) => (
                  <option key={u.unitIndex} value={u.unitIndex}>
                    {unitPrefix} {u.unitIndex}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="bench-quote-input"
                className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary"
              >
                Đoạn trích kiểm thử (bảo toàn dấu tiếng Việt)
              </label>
              <input
                id="bench-quote-input"
                type="text"
                value={quoteInput}
                onChange={(e) =>
                  updateBench({ quoteInput: e.target.value, lastResult: null })
                }
                placeholder="Dán đoạn trích nguyên văn từ trang/slide đã chọn…"
                className="h-8 w-full rounded-[6px] border border-border-default bg-surface-base px-2.5 text-[12.5px] text-text-primary placeholder:text-text-disabled"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={quoteInput.trim().length < 2}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileSearch className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Định vị &amp; Highlight 0..1
            </button>

            <button
              type="button"
              onClick={() => {
                clearActiveAnchor();
                updateBench({ lastResult: null });
              }}
              className="inline-flex h-8 items-center rounded-[6px] border border-border-default bg-surface-base px-2.5 text-[12px] font-medium text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary"
            >
              Xóa highlight
            </button>
          </div>
        </form>

        {lastResult ? (
          <div className="mt-3 rounded-[6px] border border-border-hairline bg-surface-base p-3">
            {lastResult.alignment.rects.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-status-success">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    Khớp tại {unitPrefix} {lastResult.unitIndex}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-accent-amber">
                    Confidence: {(lastResult.alignment.confidence * 100).toFixed(1)}% ·{" "}
                    {lastResult.alignment.rects.length} rect(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {lastResult.alignment.rects.map((rect, idx) => (
                    <span
                      key={idx}
                      className="rounded-[4px] border border-border-hairline bg-surface-elevated px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-text-secondary"
                    >
                      [{rect.x.toFixed(3)}, {rect.y.toFixed(3)}, {rect.w.toFixed(3)},{" "}
                      {rect.h.toFixed(3)}]
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[12px] text-status-danger">
                <XCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                Không tìm thấy khớp đủ độ tin cậy tại {unitPrefix} {lastResult.unitIndex}.
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Document Outline Quick-Jump */}
      {activeDocument.outline.length > 0 ? (
        <div className="rounded-[8px] border border-border-hairline bg-surface-elevated p-4">
          <div className="mb-2.5 flex items-center justify-between border-b border-border-hairline pb-2">
            <div className="flex items-center gap-2">
              <ListTree className="h-3.5 w-3.5 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />
              <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-text-secondary">
                Mục lục tài liệu ({activeDocument.outline.length})
              </h3>
            </div>
          </div>
          <ul className="space-y-1">
            {activeDocument.outline.map((item, idx) => (
              <li key={`${item.unitIndex}-${idx}`}>
                <button
                  type="button"
                  onClick={() => jumpToUnit(item.unitIndex)}
                  style={{ paddingLeft: `${8 + Math.min(item.level, 3) * 14}px` }}
                  className="flex w-full items-center justify-between gap-2 rounded-[5px] py-1.5 pr-2 text-left text-[12.5px] text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ChevronRight
                      className="h-3 w-3 shrink-0 text-text-tertiary"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.title}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-text-tertiary">
                    {unitPrefix} {item.unitIndex}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
