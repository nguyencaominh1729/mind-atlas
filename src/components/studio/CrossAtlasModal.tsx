"use client";

import {
  BookMarked,
  Check,
  FileText,
  GitCompareArrows,
  Loader2,
  Presentation,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  getCrossDocumentAccent,
} from "@/lib/ai/cross-atlas";
import { FREE_TRIAL_MAX_UNITS } from "@/lib/ai/rate-limit";
import {
  CROSS_ATLAS_MAX_SOURCES,
  CROSS_ATLAS_MIN_SOURCES,
} from "@/lib/ai/schemas";
import {
  createInstantDemoBundle,
  INSTANT_DEMO_DOCUMENT_ID,
} from "@/lib/demo/instant-demo";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { DocumentFormat } from "@/types/atlas";

interface SelectableCrossSource {
  id: string;
  title: string;
  fileName: string;
  format: DocumentFormat;
  unitCount: number;
  isDemo: boolean;
}

export function CrossAtlasModal() {
  const crossAtlasModalOpen = useAtlasStore((s) => s.crossAtlasModalOpen);
  const documents = useAtlasStore((s) => s.documents);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const isStreaming = useAtlasStore(
    (s) => s.synthesisState.status === "streaming",
  );
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const createCrossAtlasWorkspace = useAtlasStore(
    (s) => s.createCrossAtlasWorkspace,
  );

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const headingId = useId();
  const nameInputId = useId();

  const [customSelectedIds, setCustomSelectedIds] = useState<string[] | null>(
    null,
  );
  const [titleDraft, setTitleDraft] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectableSources = useMemo<SelectableCrossSource[]>(() => {
    const demo = createInstantDemoBundle().document;
    const singleDocs: SelectableCrossSource[] = documents
      .filter((doc) => doc.workspaceKind !== "cross" && doc.unitCount > 0)
      .map((doc) => ({
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        format: doc.format,
        unitCount: doc.unitCount,
        isDemo: false,
      }));

    return [
      ...singleDocs,
      {
        id: INSTANT_DEMO_DOCUMENT_ID,
        title: demo.title,
        fileName: demo.fileName,
        format: demo.format,
        unitCount: demo.unitCount,
        isDemo: true,
      },
    ];
  }, [documents]);

  const defaultSelectedIds = useMemo(() => {
    const availableIds = selectableSources.map((s) => s.id);
    const initialSelection: string[] = [];
    if (
      !isDemoMode &&
      activeDocument &&
      activeDocument.workspaceKind !== "cross" &&
      availableIds.includes(activeDocument.id)
    ) {
      initialSelection.push(activeDocument.id);
    } else if (isDemoMode && availableIds.includes(INSTANT_DEMO_DOCUMENT_ID)) {
      initialSelection.push(INSTANT_DEMO_DOCUMENT_ID);
    }
    for (const id of availableIds) {
      if (initialSelection.length >= CROSS_ATLAS_MIN_SOURCES) break;
      if (!initialSelection.includes(id)) {
        initialSelection.push(id);
      }
    }
    return initialSelection;
  }, [selectableSources, activeDocument, isDemoMode]);

  const selectedIds = useMemo(() => {
    const base = customSelectedIds ?? defaultSelectedIds;
    const validSet = new Set(selectableSources.map((s) => s.id));
    return base.filter((id) => validSet.has(id));
  }, [customSelectedIds, defaultSelectedIds, selectableSources]);

  // Sync Zustand modal flag with native top-layer <dialog>.showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (crossAtlasModalOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      titleInputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [crossAtlasModalOpen]);

  // Native <dialog> close sync + Modern Web Guidance fallback for browsers lacking `closedby="any"`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setCustomSelectedIds(null);
      setTitleDraft("");
      setIsSubmitting(false);
      setCrossAtlasModalOpen(false);
    };

    dialog.addEventListener("close", handleClose);

    const supportsClosedBy =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype;

    if (supportsClosedBy) {
      return () => {
        dialog.removeEventListener("close", handleClose);
      };
    }

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [setCrossAtlasModalOpen]);

  const toggleSource = (id: string) => {
    setCustomSelectedIds((prev) => {
      const current = prev ?? defaultSelectedIds;
      if (current.includes(id)) {
        return current.filter((item) => item !== id);
      }
      if (current.length >= CROSS_ATLAS_MAX_SOURCES) {
        return current;
      }
      return [...current, id];
    });
  };

  const selectedSources = useMemo(
    () =>
      selectedIds
        .map((id) => selectableSources.find((src) => src.id === id))
        .filter((src): src is SelectableCrossSource => Boolean(src)),
    [selectedIds, selectableSources],
  );

  const totalSelectedUnits = useMemo(
    () => selectedSources.reduce((acc, s) => acc + s.unitCount, 0),
    [selectedSources],
  );

  const autoPlaceholderTitle = useMemo(() => {
    if (selectedSources.length < 2) {
      return "Ví dụ: Đối chiếu Báo cáo Q4 & Kiến trúc v2";
    }
    const base = `${selectedSources[0].title} × ${selectedSources[1].title}`;
    return selectedSources.length > 2
      ? `${base} (+${selectedSources.length - 2})`
      : base;
  }, [selectedSources]);

  const canSubmit =
    selectedSources.length >= CROSS_ATLAS_MIN_SOURCES &&
    selectedSources.length <= CROSS_ATLAS_MAX_SOURCES &&
    !isSubmitting &&
    !isStreaming;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    const ok = await createCrossAtlasWorkspace(
      selectedSources.map((s) => s.id),
      titleDraft.trim() || undefined,
    );
    setIsSubmitting(false);
    if (ok) {
      dialogRef.current?.close();
    }
  };

  const closedByProp = { closedby: "any" } as Record<string, string>;
  const maxFreeUnits = freeTrialQuota?.maxFreeUnits ?? FREE_TRIAL_MAX_UNITS;

  return (
    <dialog
      ref={dialogRef}
      data-testid="cross-atlas-dialog"
      aria-labelledby={headingId}
      className="studio-dialog !max-w-[min(560px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] overflow-y-auto"
      {...closedByProp}
    >
      {/* Modal Header */}
      <div className="flex items-center justify-between gap-3 border-b border-border-hairline px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-accent bg-accent-amber-soft text-accent-amber-text">
            <GitCompareArrows
              className="h-3.5 w-3.5"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </span>
          <div>
            <h1
              id={headingId}
              className="text-[15.5px] font-semibold leading-[1.3] tracking-[-0.015em] text-text-primary"
            >
              Đối chiếu nhiều tài liệu (Cross-Atlas)
            </h1>
            <p className="text-[12px] text-text-tertiary">
              Chọn {CROSS_ATLAS_MIN_SOURCES}–{CROSS_ATLAS_MAX_SOURCES} tài liệu để tổng hợp &amp; so sánh luận điểm xuyên nguồn
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng hộp thoại tạo Cross-Atlas"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
        >
          <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      {/* Modal Form Body */}
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-4">
        {/* Workspace Title Input */}
        <div>
          <label
            htmlFor={nameInputId}
            className="mb-1.5 block text-[12.5px] font-medium text-text-secondary"
          >
            Tên không gian đối chiếu{" "}
            <span className="font-normal text-text-tertiary">(tùy chọn)</span>
          </label>
          <input
            ref={titleInputRef}
            id={nameInputId}
            data-testid="cross-atlas-title-input"
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder={autoPlaceholderTitle}
            maxLength={140}
            autoFocus
            className="h-9 w-full rounded-[6px] border border-border-default bg-surface-base px-3 text-[13px] text-text-primary placeholder:text-text-disabled focus:border-border-accent"
          />
        </div>

        {/* Source Document Selection List */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-text-secondary">
              Chọn tài liệu nguồn trong thư viện
            </span>
            <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
              Đã chọn{" "}
              <strong className="font-medium text-accent-amber-text">
                {selectedSources.length}/{CROSS_ATLAS_MAX_SOURCES}
              </strong>{" "}
              · {totalSelectedUnits} trang/slide
            </span>
          </div>

          {selectableSources.length < CROSS_ATLAS_MIN_SOURCES ? (
            <div className="rounded-[6px] border border-border-hairline bg-surface-base px-3.5 py-4 text-[12.5px] leading-[1.55] text-text-secondary">
              Cần ít nhất{" "}
              <strong className="font-medium text-text-primary">
                2 tài liệu
              </strong>{" "}
              (PDF, PPTX, bản nhập{" "}
              <code className="font-mono text-[11px]">.mindatlas.json</code>{" "}
              hoặc Instant Demo) để tạo không gian đối chiếu. Hãy tải thêm 1 tệp
              từ thanh công cụ phía trên.
            </div>
          ) : (
            <ul
              data-testid="cross-atlas-source-list"
              className="studio-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1"
            >
              {selectableSources.map((src) => {
                const selectedOrder = selectedIds.indexOf(src.id);
                const isSelected = selectedOrder !== -1;
                const isAtLimit =
                  !isSelected && selectedIds.length >= CROSS_ATLAS_MAX_SOURCES;
                const accent = isSelected
                  ? getCrossDocumentAccent(selectedOrder)
                  : null;

                return (
                  <li key={src.id}>
                    <label
                      data-testid="cross-atlas-source-option"
                      data-doc-id={src.id}
                      data-selected={isSelected ? "true" : "false"}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-[6px] border px-3 py-2 transition-colors duration-100 ${
                        isSelected
                          ? "border-border-accent bg-surface-elevated"
                          : isAtLimit
                            ? "cursor-not-allowed border-border-hairline bg-surface-base/60 opacity-45"
                            : "border-border-hairline bg-surface-base hover:border-border-default hover:bg-surface-elevated"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isAtLimit}
                        onChange={() => toggleSource(src.id)}
                        className="sr-only"
                      />

                      <span
                        aria-hidden="true"
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                          isSelected
                            ? "border-accent-amber bg-accent-amber text-text-on-accent"
                            : "border-border-strong bg-surface-overlay"
                        }`}
                      >
                        {isSelected ? (
                          <Check className="h-3 w-3" strokeWidth={2.2} />
                        ) : null}
                      </span>

                      {src.isDemo ? (
                        <BookMarked
                          className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      ) : src.format === "pptx" ? (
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

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-text-primary">
                            {src.title}
                          </span>
                          {src.isDemo ? (
                            <span className="shrink-0 rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.2 font-mono text-[9.5px] uppercase tracking-[0.06em] text-accent-amber-text">
                              Mẫu
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] tabular-nums text-text-tertiary">
                          <span>{src.format.toUpperCase()}</span>
                          <span>
                            {src.unitCount}{" "}
                            {src.format === "pdf" ? "trang" : "slide"}
                          </span>
                          <span className="truncate opacity-75">
                            {src.fileName}
                          </span>
                        </div>
                      </div>

                      {accent ? (
                        <span
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-primary"
                          title={`Mã định danh đối chiếu ${accent.docKey}`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: accent.hex }}
                            aria-hidden="true"
                          />
                          {accent.shortTag}
                        </span>
                      ) : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Quota / Fair-Split Info Strip */}
        <div className="rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2.5 text-[12.5px] leading-[1.55] text-text-secondary">
          {!hasByokKey && freeTrialQuota?.freeTrialEnabled ? (
            <span>
              Chế độ dùng thử: tính vào hạn mức{" "}
              <strong className="font-medium text-text-primary">
                tạo Atlas ({freeTrialQuota.remainingGenerate}/
                {freeTrialQuota.limitGenerate} lượt còn lại)
              </strong>
              {totalSelectedUnits > maxFreeUnits
                ? ` · tự phân bổ đều tối đa ${maxFreeUnits} trang/slide giữa các tài liệu đã chọn.`
                : ` · phân bổ đều tối đa ${maxFreeUnits} trang/slide (BYOK không giới hạn).`}
            </span>
          ) : (
            <span>
              Cross-Atlas chỉ lưu liên kết{" "}
              <code className="font-mono text-[10.5px] text-text-primary">
                sourceDocumentIds
              </code>{" "}
              trong IndexedDB (không nhân bản tệp PDF/PPTX gốc) và tự chuyển tab
              Source Reader khi bạn bấm chip trích dẫn.
            </span>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 border-t border-border-hairline pt-3">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="inline-flex h-8 items-center rounded-[6px] border border-border-default bg-surface-elevated px-3 text-[12.5px] font-medium text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            Hủy
          </button>
          <button
            type="submit"
            data-testid="cross-atlas-submit-btn"
            disabled={!canSubmit}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSubmitting ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                strokeWidth={1.7}
                aria-hidden="true"
              />
            ) : (
              <Sparkles
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            )}
            <span>Tạo bản đồ đối chiếu</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
