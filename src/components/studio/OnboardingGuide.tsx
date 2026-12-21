"use client";

import {
  BookMarked,
  CheckCircle2,
  GitCompareArrows,
  HelpCircle,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useAtlasStore } from "@/store/useAtlasStore";

const ONBOARDING_STEPS = [
  {
    step: "01",
    title: "Tải PDF hoặc PowerPoint",
    description:
      "Chọn tệp từ máy tính (hỗ trợ cả PDF scan ảnh bằng OCR) hoặc bấm Xem tài liệu mẫu để khám phá ngay không cần tải tệp.",
    icon: Upload,
  },
  {
    step: "02",
    title: "Tạo bản đồ tri thức",
    description:
      "Bấm Tạo bản đồ để AI tự động sắp xếp luận điểm thành sơ đồ trực quan. Dùng ngay lượt miễn phí hằng ngày, không cần đăng nhập.",
    icon: Sparkles,
  },
  {
    step: "03",
    title: "Kiểm chứng & Chỉnh sửa",
    description:
      "Bấm nhãn trang trên thẻ để mở đúng đoạn gốc, bôi đen văn bản để tạo thẻ mới, sửa trực tiếp trên thẻ và hoàn tác bằng Ctrl+Z.",
    icon: CheckCircle2,
  },
  {
    step: "04",
    title: "Đối chiếu & Xuất file",
    description:
      "Mở Đối chiếu nhiều file để so sánh 2–4 tài liệu cùng lúc, hoặc xuất bản đồ sang PNG, SVG, Obsidian Canvas và thẻ ôn Anki.",
    icon: GitCompareArrows,
  },
] as const;

/**
 * Non-blocking welcome strip shown once on first visit (persisted under
 * `mindatlas:onboarding-dismissed`). Always reopenable from TopBar's `?` button.
 */
export function OnboardingBanner() {
  const visible = useAtlasStore((s) => s.onboardingBannerVisible);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const dismissOnboardingBanner = useAtlasStore(
    (s) => s.dismissOnboardingBanner,
  );

  if (!visible) return null;

  return (
    <div
      data-testid="onboarding-banner"
      role="region"
      aria-label="Giới thiệu nhanh MindAtlas"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-accent bg-accent-amber-soft px-3.5 py-2"
    >
      <div className="flex min-w-0 items-center gap-2 text-[13px] leading-[1.45] text-text-primary">
        <HelpCircle
          className="h-4 w-4 shrink-0 text-accent-amber"
          strokeWidth={1.6}
          aria-hidden="true"
        />
        <p className="min-w-0">
          <span className="font-medium">Lần đầu dùng MindAtlas?</span>{" "}
          <span className="text-text-secondary">
            Biến PDF &amp; slide thành bản đồ tri thức có trích dẫn nguồn chỉ trong 4 bước.
          </span>
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="onboarding-open-btn"
          onClick={() => setOnboardingModalOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12.5px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover"
        >
          Xem hướng dẫn 30 giây
        </button>
        <button
          type="button"
          data-testid="onboarding-dismiss-btn"
          onClick={dismissOnboardingBanner}
          className="inline-flex h-7 items-center rounded-[6px] border border-border-default bg-surface-elevated px-2.5 text-[12.5px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-strong hover:text-text-primary"
        >
          Bỏ qua
        </button>
      </div>
    </div>
  );
}

/**
 * Native modal `<dialog>` presenting the 4-step editorial quick-start guide.
 * Follows Modern Web Guidance: native `showModal()`, `closedby="any"` + pointer
 * fallback, `<h1>` title referenced via `aria-labelledby`, no manual focus trap.
 */
export function OnboardingGuide() {
  const open = useAtlasStore((s) => s.onboardingModalOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      primaryBtnRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setOnboardingModalOpen(false);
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
  }, [setOnboardingModalOpen]);

  const closedByProp = { closedby: "any" } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      data-testid="onboarding-dialog"
      aria-labelledby={titleId}
      className="studio-dialog !max-w-[min(640px,calc(100vw-32px))] max-h-[calc(100dvh-32px)] overflow-hidden"
      {...closedByProp}
    >
      <div className="flex max-h-[calc(100dvh-34px)] flex-col">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border-hairline bg-surface-base px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accent-amber-text">
              HƯỚNG DẪN NHANH · 30 GIÂY
            </span>
            <h1
              id={titleId}
              className="mt-1 font-editorial text-[20px] font-medium leading-[1.28] tracking-[-0.02em] text-text-primary sm:text-[22px]"
            >
              Làm quen với MindAtlas trong 4 bước
            </h1>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Đóng hướng dẫn nhanh"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            <X className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        {/* 4-Step Editorial Cards */}
        <div className="studio-scroll grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto bg-surface-overlay p-4 sm:grid-cols-2 sm:p-5">
        {ONBOARDING_STEPS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.step}
              className="flex flex-col gap-2 rounded-[8px] border border-border-hairline bg-surface-elevated p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-accent bg-accent-amber-soft text-accent-amber-text">
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                </span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-text-tertiary">
                  Bước {item.step}
                </span>
              </div>
              <h2 className="text-[14px] font-semibold leading-[1.35] text-text-primary">
                {item.title}
              </h2>
              <p className="text-[13px] leading-[1.55] text-text-secondary">
                {item.description}
              </p>
            </div>
          );
        })}
      </div>

        {/* Footer Actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border-hairline bg-surface-base px-4 py-3 sm:px-5 sm:py-3.5">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-text-tertiary">
          <span>
            <kbd className="rounded-[4px] border border-border-default bg-surface-elevated px-1.5 py-0.5 text-[10px] text-text-secondary">
              Ctrl+K
            </kbd>{" "}
            tìm nhanh
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <kbd className="rounded-[4px] border border-border-default bg-surface-elevated px-1.5 py-0.5 text-[10px] text-text-secondary">
              Ctrl+Z
            </kbd>{" "}
            hoàn tác
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            data-testid="onboarding-privacy-btn"
            onClick={() => {
              dialogRef.current?.close();
              setByokModalOpen(true, "privacy");
            }}
            className="inline-flex items-center gap-1 font-sans text-[12px] font-medium text-text-secondary underline-offset-4 transition-colors hover:text-accent-amber-text hover:underline"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-status-success" strokeWidth={1.6} aria-hidden="true" />
            Quyền riêng tư
          </button>
        </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                dialogRef.current?.close();
                void loadInstantDemo();
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-3.5 text-[13px] font-medium text-text-primary transition-colors hover:border-border-accent hover:bg-surface-subtle"
            >
              <BookMarked
                className="h-3.5 w-3.5 text-accent-amber"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              Xem tài liệu mẫu
            </button>

            <button
              ref={primaryBtnRef}
              type="button"
              data-testid="onboarding-start-btn"
              onClick={() => dialogRef.current?.close()}
              className="inline-flex h-9 items-center rounded-[6px] bg-accent-amber px-4 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
            >
              Bắt đầu ngay
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
