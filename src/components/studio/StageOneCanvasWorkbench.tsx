"use client";

import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  Database,
  FileSearch,
  Hash,
  Layers,
  ListTree,
  Quote,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatByteSize } from "@/lib/db";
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

  // Prefer a body line if available so users immediately see precise box placement
  const candidate = lines.length > 1 ? lines[1] : lines[0];
  return candidate.slice(0, 140);
}

export function StageOneCanvasWorkbench() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const activeAnchor = useAtlasStore((s) => s.activeAnchor);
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
  const isStateForCurrentDoc = benchState.docId === currentDocId;
  const benchUnitIndex = isStateForCurrentDoc
    ? benchState.unitIndex
    : (units[0]?.unitIndex ?? 1);
  const quoteInput = isStateForCurrentDoc ? benchState.quoteInput : "";
  const lastResult = isStateForCurrentDoc ? benchState.lastResult : null;

  const setBenchUnitIndex = (unitIndex: number) => {
    setBenchState((prev) => ({
      docId: currentDocId,
      unitIndex,
      quoteInput: prev.docId === currentDocId ? prev.quoteInput : "",
      lastResult: prev.docId === currentDocId ? prev.lastResult : null,
    }));
  };

  const setQuoteInput = (quote: string) => {
    setBenchState((prev) => ({
      docId: currentDocId,
      unitIndex:
        prev.docId === currentDocId
          ? prev.unitIndex
          : (units[0]?.unitIndex ?? 1),
      quoteInput: quote,
      lastResult: prev.docId === currentDocId ? prev.lastResult : null,
    }));
  };

  const setLastResult = (
    result: {
      unitIndex: number;
      query: string;
      alignment: AnchorAlignmentResult;
    } | null,
  ) => {
    setBenchState((prev) => ({
      docId: currentDocId,
      unitIndex:
        prev.docId === currentDocId
          ? prev.unitIndex
          : (units[0]?.unitIndex ?? 1),
      quoteInput: prev.docId === currentDocId ? prev.quoteInput : "",
      lastResult: result,
    }));
  };

  const selectedUnit = useMemo(() => {
    return (
      units.find((u) => u.unitIndex === benchUnitIndex) ?? units[0] ?? null
    );
  }, [units, benchUnitIndex]);

  const docStats = useMemo(() => {
    let totalSpans = 0;
    let totalChars = 0;
    let totalNotes = 0;
    let totalMedia = 0;
    for (const unit of units) {
      totalSpans += unit.spans.length;
      totalChars += unit.plainText.length;
      if (unit.speakerNotes) totalNotes += 1;
      if (unit.media) totalMedia += unit.media.length;
    }
    return { totalSpans, totalChars, totalNotes, totalMedia };
  }, [units]);

  const handleLocateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeDocument || !selectedUnit) return;

    const trimmed = quoteInput.trim();
    if (!trimmed) return;

    const alignment = alignQuoteToAnchors(selectedUnit, trimmed);
    setLastResult({
      unitIndex: selectedUnit.unitIndex,
      query: trimmed,
      alignment,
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

  const handleInsertSample = () => {
    if (!selectedUnit) return;
    const sample = pickSampleQuoteFromText(selectedUnit.plainText);
    setQuoteInput(sample);
  };

  const unitLabel = activeDocument?.format === "pptx" ? "Slide" : "Trang";

  return (
    <section
      aria-label="Khu vực kiểm chứng Chặng 1 và Anchor Test Bench"
      className="atlas-dot-grid studio-scroll h-full overflow-auto p-6"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        {/* Stage 1 Workbench Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-[8px] border border-border-hairline bg-surface-elevated p-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber">
                STAGE 1 · CANVAS PLACEHOLDER &amp; ANCHOR BENCH
              </span>
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-border-hairline bg-surface-base px-1.5 py-0.5 font-mono text-[10px] text-status-success">
                <Database className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                IndexedDB Local
              </span>
            </div>
            <h1 className="mt-2 font-editorial text-[24px] font-medium leading-[1.3] tracking-[-0.02em] text-text-primary">
              {activeDocument ? activeDocument.title : "Editorial Knowledge Studio"}
            </h1>
            <p className="mt-1.5 text-[13px] leading-[1.55] text-text-secondary">
              {activeDocument
                ? "Infinite Knowledge Canvas (@xyflow/react) và Gemini AI Streaming sẽ kết nối ở Chặng 2–3. Hiện tại bạn có thể kiểm tra chất lượng trích xuất và định vị SourceAnchor 0..1 ngay bên dưới."
                : "Tải lên một tệp .pdf hoặc .pptx ở bảng bên trái (hoặc nút Tải PDF / PPTX trên thanh công cụ) để kiểm tra trích xuất văn bản, thứ tự đọc 2 cột, Speaker Notes và Anchor Highlight 0..1."}
            </p>
          </div>
        </div>

        {!activeDocument ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-[8px] border border-border-hairline bg-surface-elevated p-4">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-accent-sand">
                <Layers className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                Client Ingestion
              </div>
              <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
                PDF (<code className="font-mono text-[12px] text-text-primary">pdfjs-dist</code>)
                và PPTX (<code className="font-mono text-[12px] text-text-primary">jszip</code>)
                được phân tích hoàn toàn trên trình duyệt với <code className="font-mono text-[12px] text-text-primary">AbortSignal</code>.
              </p>
            </div>

            <div className="rounded-[8px] border border-border-hairline bg-surface-elevated p-4">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-accent-sage">
                <Crosshair className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                0..1 Anchors
              </div>
              <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
                Mọi đoạn trích dẫn được quy đổi sang tọa độ chuẩn hóa{" "}
                <code className="font-mono text-[12px] text-text-primary">x, y, w, h ∈ [0,1]</code>{" "}
                nên bám khít ở mọi mức zoom 50%–200%.
              </p>
            </div>

            <div className="rounded-[8px] border border-border-hairline bg-surface-elevated p-4">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-accent-amber">
                <Database className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                F5 Persistence
              </div>
              <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
                Dexie lưu nguyên bản tệp, đơn vị trang/slide và mã SHA-256 chống trùng lặp —
                tải lại trang sẽ khôi phục ngay workspace gần nhất.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Parsed Document Diagnostics */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-[8px] border border-border-hairline bg-surface-elevated px-3.5 py-3">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary">
                  {activeDocument.format === "pdf" ? "Số trang" : "Số slide"}
                </div>
                <div className="mt-1 font-mono text-[18px] font-medium tabular-nums text-text-primary">
                  {units.length}
                </div>
                <div className="mt-0.5 font-mono text-[11px] tabular-nums text-text-tertiary">
                  {formatByteSize(activeDocument.byteSize)}
                </div>
              </div>

              <div className="rounded-[8px] border border-border-hairline bg-surface-elevated px-3.5 py-3">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary">
                  Text Spans
                </div>
                <div className="mt-1 font-mono text-[18px] font-medium tabular-nums text-text-primary">
                  {docStats.totalSpans.toLocaleString("en-US")}
                </div>
                <div className="mt-0.5 font-mono text-[11px] tabular-nums text-text-tertiary">
                  {docStats.totalChars.toLocaleString("en-US")} ký tự
                </div>
              </div>

              <div className="rounded-[8px] border border-border-hairline bg-surface-elevated px-3.5 py-3">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary">
                  Outline / Media
                </div>
                <div className="mt-1 font-mono text-[18px] font-medium tabular-nums text-text-primary">
                  {activeDocument.outline.length}
                </div>
                <div className="mt-0.5 font-mono text-[11px] tabular-nums text-text-tertiary">
                  {activeDocument.format === "pptx"
                    ? `${docStats.totalMedia} ảnh · ${docStats.totalNotes} notes`
                    : `Ngôn ngữ: ${activeDocument.language.toUpperCase()}`}
                </div>
              </div>

              <div className="rounded-[8px] border border-border-hairline bg-surface-elevated px-3.5 py-3">
                <div className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary">
                  <Hash className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                  SHA-256
                </div>
                <div className="mt-1 truncate font-mono text-[13px] font-medium text-text-primary">
                  {activeDocument.contentHash.slice(0, 12)}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-status-success">
                  Xác thực cục bộ
                </div>
              </div>
            </div>

            {/* Anchor Test Bench */}
            <div className="overflow-hidden rounded-[8px] border border-border-default bg-surface-elevated">
              <div className="h-[2px] w-full bg-accent-amber" aria-hidden="true" />
              <div className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-3">
                  <div className="flex items-center gap-2">
                    <Crosshair
                      className="h-4 w-4 text-accent-amber"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
                      Anchor Test Bench
                    </h2>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-tertiary">
                    EXACT + FUZZY TOKEN-WINDOW
                  </span>
                </div>

                <p className="mt-2.5 text-[13px] leading-[1.55] text-text-secondary">
                  Chọn {unitLabel.toLowerCase()} đích và dán một đoạn trích dẫn (kể cả sai nhẹ
                  dấu câu, dư khoảng trắng hoặc từ bị ngắt gạch nối 2 dòng) để kiểm chứng{" "}
                  <code className="font-mono text-[12px] text-text-primary">
                    alignQuoteToAnchors()
                  </code>{" "}
                  và hiệu ứng pulse highlight trên Source Reader.
                </p>

                <form onSubmit={handleLocateSubmit} className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-end gap-2.5">
                    <div className="min-w-[180px] flex-1">
                      <label
                        htmlFor="bench-unit-select"
                        className="mb-1 block font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary"
                      >
                        {unitLabel} mục tiêu
                      </label>
                      <select
                        id="bench-unit-select"
                        value={selectedUnit?.unitIndex ?? 1}
                        onChange={(e) => {
                          const idx = Number.parseInt(e.target.value, 10);
                          setBenchUnitIndex(idx);
                        }}
                        className="h-9 w-full truncate whitespace-nowrap rounded-[6px] border border-border-default bg-surface-base px-2.5 font-mono text-[12px] tabular-nums text-text-primary"
                      >
                        {units.map((u) => (
                          <option key={u.unitIndex} value={u.unitIndex}>
                            {unitLabel} {u.unitIndex}
                            {u.heading ? ` — ${u.heading.slice(0, 48)}` : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => setBenchUnitIndex(activeUnitIndex)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-base px-3 text-[12px] font-medium text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
                    >
                      <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      Theo trang đang xem ({activeUnitIndex})
                    </button>

                    <button
                      type="button"
                      onClick={handleInsertSample}
                      disabled={!selectedUnit || selectedUnit.plainText.length === 0}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-base px-3 text-[12px] font-medium text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary disabled:opacity-40"
                    >
                      <Quote className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      Chèn câu mẫu
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="bench-quote-input"
                      className="mb-1 block font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary"
                    >
                      Đoạn trích dẫn cần định vị
                    </label>
                    <textarea
                      id="bench-quote-input"
                      rows={3}
                      value={quoteInput}
                      onChange={(e) => setQuoteInput(e.target.value)}
                      placeholder="Dán đoạn trích dẫn tiếng Việt có dấu hoặc tiếng Anh từ tài liệu…"
                      className="studio-scroll w-full rounded-[6px] border border-border-default bg-surface-base px-3 py-2 text-[13px] leading-[1.55] text-text-primary placeholder:text-text-disabled"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={!selectedUnit || quoteInput.trim().length < 2}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[13px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Crosshair className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      Locate &amp; Highlight
                    </button>

                    {activeAnchor ? (
                      <button
                        type="button"
                        onClick={clearActiveAnchor}
                        className="inline-flex h-9 items-center rounded-[6px] border border-border-default bg-surface-base px-3 text-[12px] font-medium text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
                      >
                        Xóa highlight
                      </button>
                    ) : null}
                  </div>
                </form>

                {/* Alignment Telemetry Output */}
                {lastResult ? (
                  <div className="mt-4 rounded-[6px] border border-border-hairline bg-surface-base p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {lastResult.alignment.rects.length > 0 ? (
                          <CheckCircle2
                            className="h-4 w-4 text-status-success"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="h-4 w-4 text-accent-terracotta"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-[13px] font-medium text-text-primary">
                          {lastResult.alignment.rects.length > 0
                            ? `Đã định vị tại ${unitLabel} ${lastResult.unitIndex}`
                            : `Không tìm thấy đoạn khớp đủ ngưỡng trên ${unitLabel} ${lastResult.unitIndex}`}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                        <span className="rounded-[4px] border border-border-hairline bg-surface-elevated px-2 py-0.5 text-text-secondary">
                          confidence:{" "}
                          <strong className="text-accent-amber">
                            {lastResult.alignment.confidence.toFixed(4)}
                          </strong>
                        </span>
                        <span className="rounded-[4px] border border-border-hairline bg-surface-elevated px-2 py-0.5 text-text-secondary">
                          rects: {lastResult.alignment.rects.length}
                        </span>
                      </div>
                    </div>

                    {lastResult.alignment.matchedText ? (
                      <blockquote className="mt-3 border-l-2 border-accent-sage pl-3 font-editorial text-[13.5px] italic leading-[1.6] text-text-secondary">
                        “{lastResult.alignment.matchedText}”
                      </blockquote>
                    ) : null}

                    {lastResult.alignment.rects.length > 0 ? (
                      <div className="mt-3 space-y-1">
                        {lastResult.alignment.rects.map((rect, idx) => (
                          <div
                            key={`${idx}-${rect.x}-${rect.y}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-border-hairline bg-surface-elevated px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-tertiary"
                          >
                            <span className="text-accent-amber">RECT #{idx + 1}</span>
                            <span>
                              x={rect.x.toFixed(4)} · y={rect.y.toFixed(4)} · w=
                              {rect.w.toFixed(4)} · h={rect.h.toFixed(4)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-[12px] text-text-tertiary">
                        Hệ thống trả về mảng rỗng <code className="font-mono">[]</code> để tránh
                        highlight nhầm vị trí không có căn cứ.
                      </p>
                    )}
                  </div>
                ) : null}

                {/* Extracted PlainText Inspector for Selected Unit */}
                {selectedUnit ? (
                  <details className="group mt-4 rounded-[6px] border border-border-hairline bg-surface-base">
                    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12px] font-medium text-text-secondary select-none hover:text-text-primary [&::-webkit-details-marker]:hidden">
                      <ChevronRight
                        className="h-3.5 w-3.5 text-text-tertiary transition-transform duration-150 group-open:rotate-90"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <FileSearch
                        className="h-3.5 w-3.5 text-text-tertiary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>
                        Xem văn bản theo thứ tự đọc ({unitLabel} {selectedUnit.unitIndex})
                      </span>
                      <span className="ml-auto font-mono text-[10px] tabular-nums text-text-tertiary">
                        {selectedUnit.spans.length} spans
                      </span>
                    </summary>
                    <pre className="studio-scroll max-h-56 overflow-auto border-t border-border-hairline p-3 font-mono text-[11.5px] leading-[1.6] whitespace-pre-wrap text-text-secondary">
                      {selectedUnit.plainText || "(Không có văn bản trích xuất được trên trang này)"}
                    </pre>
                  </details>
                ) : null}
              </div>
            </div>

            {/* Extracted Outline List */}
            <div className="rounded-[8px] border border-border-hairline bg-surface-elevated p-5">
              <div className="flex items-center justify-between border-b border-border-hairline pb-3">
                <div className="flex items-center gap-2">
                  <ListTree
                    className="h-4 w-4 text-accent-sand"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <h2 className="text-[14px] font-semibold text-text-primary">
                    Mục lục trích xuất (Client Outline)
                  </h2>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                  {activeDocument.outline.length} mục
                </span>
              </div>

              {activeDocument.outline.length === 0 ? (
                <p className="mt-3 text-[13px] text-text-tertiary">
                  Tài liệu này không chứa mục lục nhúng (PDF bookmark / tiêu đề slide).
                </p>
              ) : (
                <ul className="mt-3 max-h-64 space-y-1 overflow-auto studio-scroll pr-1">
                  {activeDocument.outline.map((entry, index) => (
                    <li key={`${entry.unitIndex}-${index}-${entry.title}`}>
                      <button
                        type="button"
                        onClick={() => {
                          jumpToUnit(entry.unitIndex);
                          setBenchUnitIndex(entry.unitIndex);
                        }}
                        style={{
                          paddingLeft: `${10 + Math.min(entry.level, 4) * 14}px`,
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-[5px] py-1.5 pr-2.5 text-left text-[13px] transition-colors ${
                          entry.unitIndex === activeUnitIndex
                            ? "bg-surface-subtle text-text-primary"
                            : "text-text-secondary hover:bg-surface-overlay hover:text-text-primary"
                        }`}
                      >
                        <span className="truncate">{entry.title}</span>
                        <span className="shrink-0 rounded-[4px] bg-surface-base px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-text-tertiary">
                          {activeDocument.format === "pdf" ? "p." : "sl."}{" "}
                          {entry.unitIndex}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
