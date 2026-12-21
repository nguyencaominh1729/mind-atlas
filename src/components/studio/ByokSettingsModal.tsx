"use client";

import {
  CheckCircle2,
  Clock,
  CloudUpload,
  Database,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileText,
  HardDrive,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  isValidGeminiApiKeyFormat,
  type ByokStorageMode,
} from "@/lib/ai/byok-storage";
import { useAtlasStore, type ByokModalTab } from "@/store/useAtlasStore";

const PRIVACY_DATA_FLOWS = [
  {
    id: "source-files",
    title: "File PDF / PPTX gốc",
    location: "IndexedDB cục bộ",
    description:
      "Lưu cục bộ trong IndexedDB trên trình duyệt (không upload lên cơ sở dữ liệu máy chủ MindAtlas).",
    icon: FileText,
  },
  {
    id: "atlas-notes",
    title: "Bản đồ & ghi chú",
    location: "IndexedDB cục bộ",
    description:
      "Lưu cục bộ trong IndexedDB trên trình duyệt, bao gồm tọa độ thẻ, trạng thái kiểm duyệt và lịch sử chỉnh sửa.",
    icon: Database,
  },
  {
    id: "byok-key",
    title: "Khóa API riêng (BYOK)",
    location: "localStorage / sessionStorage",
    description:
      "Lưu trong localStorage hoặc sessionStorage theo lựa chọn của bạn; gửi qua header khi gọi API, không lưu trên máy chủ và không đi kèm file xuất.",
    icon: KeyRound,
  },
  {
    id: "ai-payload",
    title: "Nội dung gửi AI",
    location: "API stateless → Google Gemini",
    description:
      "Khi bạn chủ động bấm Tạo bản đồ, Đào sâu, Đối chiếu hoặc OCR, phần văn bản trích xuất (hoặc ảnh nén JPEG nếu OCR) đi qua API stateless tới Google Gemini để xử lý.",
    icon: CloudUpload,
  },
  {
    id: "exports",
    title: "Bản sao lưu (.mindatlas.json / .md / .svg / .png / .canvas / .csv)",
    location: "Tải trực tiếp về máy bạn",
    description:
      "Tất cả tệp xuất được kết xuất ngay trên trình duyệt và tải trực tiếp về máy bạn, tuyệt đối không đính kèm API Key.",
    icon: Download,
  },
] as const;

export function ByokSettingsModal() {
  const byokModalOpen = useAtlasStore((s) => s.byokModalOpen);
  const byokModalTab = useAtlasStore((s) => s.byokModalTab);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const maskedByokKey = useAtlasStore((s) => s.maskedByokKey);
  const byokStorageMode = useAtlasStore((s) => s.byokStorageMode);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setByokModalTab = useAtlasStore((s) => s.setByokModalTab);
  const setByokStorageMode = useAtlasStore((s) => s.setByokStorageMode);
  const saveByokKey = useAtlasStore((s) => s.saveByokKey);
  const removeByokKey = useAtlasStore((s) => s.removeByokKey);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const apiKeyTabRef = useRef<HTMLButtonElement | null>(null);
  const privacyTabRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const inputId = useId();
  const apiKeyTabId = useId();
  const privacyTabId = useId();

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
      if (byokModalTab === "api-key") {
        inputRef.current?.focus();
      } else {
        privacyTabRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [byokModalOpen, byokModalTab]);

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
    saveByokKey(trimmed, byokStorageMode);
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

  const handleSwitchStorageMode = (mode: ByokStorageMode) => {
    if (mode === byokStorageMode) return;
    setByokStorageMode(mode);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const nextTab: ByokModalTab =
        event.key === "Home"
          ? "api-key"
          : event.key === "End"
            ? "privacy"
            : byokModalTab === "api-key"
              ? "privacy"
              : "api-key";
      setByokModalTab(nextTab);
      if (nextTab === "api-key") {
        apiKeyTabRef.current?.focus();
      } else {
        privacyTabRef.current?.focus();
      }
    }
  };

  const closedByProp = { closedby: "any" } as Record<string, string>;
  const storageLabel =
    byokStorageMode === "session"
      ? "sessionStorage · tự xóa khi đóng tab"
      : "localStorage · dùng lại giữa các lần mở";

  return (
    <dialog
      ref={dialogRef}
      data-testid="byok-settings-dialog"
      aria-labelledby={titleId}
      className="studio-dialog !max-w-[min(620px,calc(100vw-32px))] max-h-[calc(100dvh-32px)] overflow-hidden"
      {...closedByProp}
    >
      <div className="flex max-h-[calc(100dvh-34px)] flex-col">
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-hairline px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-border-accent bg-accent-amber-soft text-accent-amber-text">
              {byokModalTab === "privacy" ? (
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <h1
                id={titleId}
                className="text-[15px] font-semibold leading-[1.3] tracking-[-0.015em] text-text-primary sm:text-[15.5px]"
              >
                {byokModalTab === "privacy"
                  ? "Dữ liệu & Bảo mật · Minh bạch xử lý"
                  : "Hạn mức & Gemini API Key cá nhân"}
              </h1>
              <p className="text-[12px] text-text-tertiary">
                {byokModalTab === "privacy"
                  ? "Kiến trúc Local-First · Bạn toàn quyền kiểm soát tệp gốc và khóa API"
                  : "Dùng miễn phí hằng ngày hoặc nhập khóa cá nhân lưu tại trình duyệt"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Đóng hộp thoại cài đặt"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        {/* Modal Tabs: API Key & Hạn mức | Dữ liệu & Bảo mật */}
        <div
          role="tablist"
          aria-label="Mục cài đặt API Key và Bảo mật"
          onKeyDown={handleTabKeyDown}
          className="flex shrink-0 items-stretch gap-1 border-b border-border-hairline bg-surface-base px-3 sm:px-4"
        >
          <button
            ref={apiKeyTabRef}
            id={apiKeyTabId}
            data-testid="byok-tab-api-key"
            type="button"
            role="tab"
            aria-selected={byokModalTab === "api-key"}
            tabIndex={byokModalTab === "api-key" ? 0 : -1}
            onClick={() => setByokModalTab("api-key")}
            className={`studio-tab inline-flex h-10 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] font-medium transition-colors sm:px-3 sm:text-[13px] ${
              byokModalTab === "api-key"
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span>API Key &amp; Hạn mức</span>
          </button>

          <button
            ref={privacyTabRef}
            id={privacyTabId}
            data-testid="byok-tab-privacy"
            type="button"
            role="tab"
            aria-selected={byokModalTab === "privacy"}
            tabIndex={byokModalTab === "privacy" ? 0 : -1}
            onClick={() => setByokModalTab("privacy")}
            className={`studio-tab inline-flex h-10 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] font-medium transition-colors sm:px-3 sm:text-[13px] ${
              byokModalTab === "privacy"
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-success" strokeWidth={1.6} aria-hidden="true" />
            <span>Dữ liệu &amp; Bảo mật</span>
          </button>
        </div>

        {/* Tab 1: API Key & Hạn mức */}
        <div
          role="tabpanel"
          aria-labelledby={apiKeyTabId}
          hidden={byokModalTab !== "api-key"}
          className="studio-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
        >
        {/* Current Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-border-hairline bg-surface-elevated px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {hasByokKey ? (
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-status-success"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            ) : (
              <KeyRound
                className="h-4 w-4 shrink-0 text-accent-amber"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-text-primary">
                <span>
                  {hasByokKey
                    ? "Đã lưu khóa BYOK cục bộ"
                    : freeTrialQuota?.freeTrialEnabled
                      ? "Đang dùng chế độ Dùng thử miễn phí"
                      : "Chưa nhập API Key"}
                </span>
                {hasByokKey ? (
                  <span
                    data-testid="byok-active-storage-badge"
                    className="rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary"
                  >
                    {byokStorageMode === "session"
                      ? "sessionStorage"
                      : "localStorage"}
                  </span>
                ) : null}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-text-tertiary">
                {hasByokKey && maskedByokKey
                  ? `Khóa: ${maskedByokKey} · ${storageLabel}`
                  : freeTrialQuota?.freeTrialEnabled
                    ? `Còn ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} lượt tạo · ${freeTrialQuota.remainingExpand}/${freeTrialQuota.limitExpand} đào sâu · ${freeTrialQuota.remainingOcrPages}/${freeTrialQuota.limitOcrPages} trang OCR · Tối đa ${freeTrialQuota.maxFreeUnits} trang/lượt`
                    : "Tài liệu mẫu vẫn hoạt động với 0 lệnh gọi API"}
              </div>
            </div>
          </div>

          {hasByokKey ? (
            <button
              type="button"
              data-testid="byok-clear-now-btn"
              onClick={handleRemove}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-status-danger/50 bg-surface-base px-2.5 text-[11.5px] font-medium text-status-danger transition-colors hover:bg-status-danger/15"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Xóa khóa ngay
            </button>
          ) : null}
        </div>

        {/* Storage Scope Selector: localStorage vs sessionStorage */}
        <div className="space-y-2">
          <div className="text-[12.5px] font-medium text-text-secondary">
            Nơi lưu khóa API trên trình duyệt
          </div>
          <div
            role="radiogroup"
            aria-label="Chọn nơi lưu Gemini API Key"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            <button
              type="button"
              role="radio"
              aria-checked={byokStorageMode === "local"}
              data-testid="byok-storage-local"
              onClick={() => handleSwitchStorageMode("local")}
              className={`flex items-start gap-2.5 rounded-[6px] border p-2.5 text-left transition-colors ${
                byokStorageMode === "local"
                  ? "border-border-accent bg-accent-amber-soft/75"
                  : "border-border-default bg-surface-elevated hover:border-border-strong"
              }`}
            >
              <HardDrive
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  byokStorageMode === "local"
                    ? "text-accent-amber-text"
                    : "text-text-tertiary"
                }`}
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-text-primary">
                  Lưu trên trình duyệt
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-accent-amber-text">
                  localStorage
                </div>
                <p className="mt-1 text-[11.5px] leading-[1.45] text-text-secondary">
                  Giữ khóa để dùng lại giữa các lần mở trên máy cá nhân.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={byokStorageMode === "session"}
              data-testid="byok-storage-session"
              onClick={() => handleSwitchStorageMode("session")}
              className={`flex items-start gap-2.5 rounded-[6px] border p-2.5 text-left transition-colors ${
                byokStorageMode === "session"
                  ? "border-border-accent bg-accent-amber-soft/75"
                  : "border-border-default bg-surface-elevated hover:border-border-strong"
              }`}
            >
              <Clock
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  byokStorageMode === "session"
                    ? "text-accent-amber-text"
                    : "text-text-tertiary"
                }`}
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-text-primary">
                  Chỉ lưu phiên này
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-accent-amber-text">
                  sessionStorage
                </div>
                <p className="mt-1 text-[11.5px] leading-[1.45] text-text-secondary">
                  Tự xóa ngay khi đóng tab — khuyến nghị khi dùng máy công cộng.
                </p>
              </div>
            </button>
          </div>
        </div>

        {!hasByokKey && freeTrialQuota?.freeTrialEnabled ? (
          <div className="rounded-[6px] border border-border-accent bg-accent-amber-soft px-3 py-2.5 text-[12.5px] leading-[1.55] text-text-secondary">
            Nhập Gemini API Key cá nhân (<strong className="font-medium text-text-primary">BYOK</strong>) để bỏ giới hạn lượt/ngày và phân tích đầy đủ tới{" "}
            <span className="font-mono text-[11.5px] font-medium text-accent-amber-text">100 trang PDF / 80 slide PPTX</span>.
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
                data-testid="byok-key-input"
                type={showKey ? "text" : "password"}
                value={keyDraft}
                onChange={(e) => {
                  setKeyDraft(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="AQ.... hoặc AIza..."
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

          {/* Concise Browser Security Note */}
          <div className="flex items-start gap-2 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2.5 text-[12.5px] leading-[1.55] text-text-secondary">
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-status-success"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <p>
              Khóa API không bao giờ đi vào URL, tệp xuất (`.mindatlas.json`, `.md`, `.svg`, `.png`, `.canvas`, `.csv`), hay log máy chủ — chỉ gửi tạm qua header{" "}
              <code className="font-mono text-[11px] text-text-primary">
                x-gemini-api-key
              </code>
              .{" "}
              <button
                type="button"
                onClick={() => setByokModalTab("privacy")}
                className="font-medium text-accent-amber-text underline-offset-4 hover:underline"
              >
                Xem bảng luồng dữ liệu →
              </button>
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
                data-testid="byok-save-btn"
                disabled={keyDraft.trim().length === 0}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                Lưu API Key
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Tab 2: Dữ liệu & Bảo mật (Truthful Data-Flow Transparency Table) */}
      <div
        role="tabpanel"
        aria-labelledby={privacyTabId}
        hidden={byokModalTab !== "privacy"}
        data-testid="privacy-transparency-panel"
        className="studio-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
      >
        <div className="overflow-hidden rounded-[8px] border border-border-hairline bg-surface-elevated">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3.5 py-2">
            <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-text-tertiary">
              LUỒNG DỮ LIỆU THỰC TẾ TRONG MINDATLAS
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[10.5px] text-status-success">
              <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={1.7} aria-hidden="true" />
              Local-First
            </span>
          </div>

          <div className="divide-y divide-border-hairline">
            {PRIVACY_DATA_FLOWS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  data-testid={`privacy-row-${item.id}`}
                  className="flex items-start gap-3 px-3.5 py-2.5"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-border-hairline bg-surface-base text-accent-amber-text">
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <h2 className="text-[13px] font-semibold leading-[1.35] text-text-primary">
                        {item.title}
                      </h2>
                      <span className="rounded-[4px] border border-border-hairline bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary">
                        {item.location}
                      </span>
                    </div>
                    <p className="mt-1 text-[12.5px] leading-[1.5] text-text-secondary">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Quick Storage Control Footer inside Privacy Tab */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2.5">
          <div className="text-[12px] text-text-secondary">
            Chế độ lưu khóa hiện tại:{" "}
            <strong className="font-mono text-[11.5px] font-medium text-text-primary">
              {byokStorageMode === "session" ? "sessionStorage" : "localStorage"}
            </strong>
            {hasByokKey && maskedByokKey ? ` (${maskedByokKey})` : " (chưa lưu khóa)"}
          </div>

          <div className="flex items-center gap-2">
            {hasByokKey ? (
              <button
                type="button"
                data-testid="privacy-clear-key-btn"
                onClick={handleRemove}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-status-danger/50 bg-surface-elevated px-2.5 text-[11.5px] font-medium text-status-danger transition-colors hover:bg-status-danger/15"
              >
                <Trash2 className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                Xóa khóa ngay
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setByokModalTab("api-key")}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 text-[12px] font-medium text-text-primary transition-colors hover:border-border-strong hover:bg-surface-subtle"
            >
              <KeyRound className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
              Quản lý API Key
            </button>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="inline-flex h-7 items-center rounded-[6px] bg-accent-amber px-3 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
      </div>
    </dialog>
  );
}
