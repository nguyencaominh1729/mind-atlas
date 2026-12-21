"use client";

import {
  CheckCircle2,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { isValidGeminiApiKeyFormat } from "@/lib/ai/byok-storage";
import { useAtlasStore } from "@/store/useAtlasStore";

export function ByokSettingsModal() {
  const byokModalOpen = useAtlasStore((s) => s.byokModalOpen);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const maskedByokKey = useAtlasStore((s) => s.maskedByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const saveByokKey = useAtlasStore((s) => s.saveByokKey);
  const removeByokKey = useAtlasStore((s) => s.removeByokKey);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const inputId = useId();

  const [keyDraft, setKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Sync Zustand modal flag with native top-layer <dialog>.showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (byokModalOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [byokModalOpen]);

  // Native close event sync + Modern Web Guidance fallback for browsers lacking `closedby="any"`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setKeyDraft("");
      setShowKey(false);
      setValidationError(null);
      setByokModalOpen(false);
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
  }, [setByokModalOpen]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = keyDraft.trim();
    if (!trimmed) return;
    if (!isValidGeminiApiKeyFormat(trimmed)) {
      setValidationError(
        "Khóa API không hợp lệ (không được chứa khoảng trắng và tối thiểu 10 ký tự; hỗ trợ khóa AQ. và AIza).",
      );
      return;
    }
    saveByokKey(trimmed);
    setKeyDraft("");
    setShowKey(false);
    setValidationError(null);
    dialogRef.current?.close();
  };

  const handleRemove = () => {
    removeByokKey();
    setKeyDraft("");
    setShowKey(false);
    setValidationError(null);
  };

  const closedByProp = { closedby: "any" } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="studio-dialog"
      {...closedByProp}
    >
      {/* Modal Header */}
      <div className="flex items-center justify-between gap-3 border-b border-border-hairline px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-accent bg-accent-amber-soft text-accent-amber-text">
            <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div>
            <h1
              id={titleId}
              className="text-[15.5px] font-semibold leading-[1.3] tracking-[-0.015em] text-text-primary"
            >
              Hạn mức &amp; Gemini API Key cá nhân
            </h1>
            <p className="text-[12px] text-text-tertiary">
              Dùng miễn phí hằng ngày hoặc nhập khóa cá nhân để không giới hạn
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng hộp thoại cài đặt API Key"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
        >
          <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      {/* Modal Body */}
      <div className="space-y-4 p-4">
        {/* Current Status Strip */}
        <div className="flex items-center justify-between gap-3 rounded-[6px] border border-border-hairline bg-surface-elevated px-3 py-2.5">
          <div className="flex items-center gap-2">
            {hasByokKey ? (
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-status-success"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : (
              <KeyRound
                className="h-4 w-4 shrink-0 text-accent-amber"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            )}
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-text-primary">
                {hasByokKey
                  ? "Đã lưu khóa BYOK cục bộ"
                  : freeTrialQuota?.freeTrialEnabled
                    ? "Đang dùng chế độ Dùng thử miễn phí"
                    : "Chưa nhập API Key"}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-text-tertiary">
                {hasByokKey && maskedByokKey
                  ? `Khóa hiện tại: ${maskedByokKey} · Không giới hạn lượt & trang`
                  : freeTrialQuota?.freeTrialEnabled
                    ? `Còn ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} lượt tạo · ${freeTrialQuota.remainingExpand}/${freeTrialQuota.limitExpand} đào sâu · ${freeTrialQuota.remainingOcrPages}/${freeTrialQuota.limitOcrPages} trang OCR · Tối đa ${freeTrialQuota.maxFreeUnits} trang/lượt`
                    : "Instant Demo vẫn hoạt động với 0 lệnh gọi API"}
              </div>
            </div>
          </div>

          {hasByokKey ? (
            <button
              type="button"
              onClick={handleRemove}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-status-danger/50 bg-surface-base px-2.5 text-[11.5px] font-medium text-status-danger transition-colors hover:bg-status-danger/15"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Xóa khóa
            </button>
          ) : null}
        </div>

        {!hasByokKey && freeTrialQuota?.freeTrialEnabled ? (
          <div className="rounded-[6px] border border-border-accent bg-accent-amber-soft px-3 py-2.5 text-[13px] leading-[1.55] text-text-secondary">
            Nhập Gemini API Key cá nhân (<strong className="font-medium text-text-primary">BYOK</strong>) để bỏ giới hạn lượt/ngày và phân tích đầy đủ tới{" "}
            <span className="font-mono text-[12px] font-medium text-accent-amber-text">100 trang PDF / 80 slide PPTX</span>.
          </div>
        ) : null}

        {/* Input Form */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor={inputId}
              className="mb-1.5 block text-[12.5px] font-medium text-text-secondary"
            >
              {hasByokKey ? "Thay bằng Gemini API Key mới" : "Nhập Gemini API Key"}
            </label>
            <div className="relative flex items-center">
              <input
                ref={inputRef}
                id={inputId}
                type={showKey ? "text" : "password"}
                value={keyDraft}
                onChange={(e) => {
                  setKeyDraft(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="AQ.... hoặc AIza..."
                autoFocus
                autoComplete="off"
                spellCheck={false}
                className="h-9 w-full rounded-[6px] border border-border-default bg-surface-base pr-9 pl-3 font-mono text-[12.5px] text-text-primary placeholder:text-text-disabled focus:border-border-accent"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? "Ẩn API Key" : "Hiện API Key"}
                className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
              >
                {showKey ? (
                  <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
            </div>
            {validationError ? (
              <p role="alert" className="mt-1.5 text-[11.5px] text-status-danger">
                {validationError}
              </p>
            ) : null}
          </div>

          {/* Privacy & Architecture Notice */}
          <div className="flex items-start gap-2 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2.5 text-[13px] leading-[1.55] text-text-secondary">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0 text-status-success"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p>
              Khóa API được lưu duy nhất trong{" "}
              <code className="font-mono text-[11px] text-text-primary">
                localStorage
              </code>{" "}
              trình duyệt (không lưu vào IndexedDB hay URL) và chỉ truyền tạm qua header{" "}
              <code className="font-mono text-[11px] text-text-primary">
                x-gemini-api-key
              </code>
              . Máy chủ tuyệt đối không ghi log hay lưu trữ khóa của bạn.
            </p>
          </div>

          {/* Actions Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-text-tertiary underline-offset-4 transition-colors hover:text-accent-amber hover:underline"
            >
              Lấy key tại Google AI Studio
              <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            </a>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="inline-flex h-8 items-center rounded-[6px] border border-border-default bg-surface-elevated px-3 text-[12.5px] font-medium text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={keyDraft.trim().length === 0}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                Lưu API Key
              </button>
            </div>
          </div>
        </form>
      </div>
    </dialog>
  );
}
