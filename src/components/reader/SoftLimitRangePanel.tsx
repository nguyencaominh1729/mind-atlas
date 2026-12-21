"use client";

import { AlertTriangle, Check, X } from "lucide-react";
import { useState } from "react";
import { formatByteSize } from "@/lib/db";
import type { SoftLimitPrompt } from "@/store/useAtlasStore";

interface SoftLimitRangePanelProps {
  prompt: SoftLimitPrompt;
  onConfirmRange: (unitRange: [number, number]) => void;
  onConfirmAll: () => void;
  onDismiss: () => void;
}

export function SoftLimitRangePanel({
  prompt,
  onConfirmRange,
  onConfirmAll,
  onDismiss,
}: SoftLimitRangePanelProps) {
  const [fromUnit, setFromUnit] = useState<string>(String(prompt.defaultRange[0]));
  const [toUnit, setToUnit] = useState<string>(String(prompt.defaultRange[1]));
  const [validationError, setValidationError] = useState<string | null>(null);

  const unitLabel = prompt.format === "pdf" ? "trang" : "slide";

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const start = Number.parseInt(fromUnit, 10);
    const end = Number.parseInt(toUnit, 10);

    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start ||
      end > prompt.totalUnits
    ) {
      setValidationError(
        `Vui lòng nhập dải hợp lệ trong khoảng 1–${prompt.totalUnits} (từ ≤ đến).`,
      );
      return;
    }

    setValidationError(null);
    onConfirmRange([start, end]);
  };

  return (
    <div className="flex h-full items-center justify-center p-6">
      <section
        aria-labelledby="soft-limit-heading"
        className="w-full max-w-md rounded-[8px] border border-border-accent bg-surface-elevated p-5"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-hairline pb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className="h-4 w-4 shrink-0 text-accent-amber"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <h2
              id="soft-limit-heading"
              className="text-[14px] font-semibold text-text-primary"
            >
              Tài liệu vượt giới hạn mềm V1
            </h2>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Đóng cảnh báo giới hạn mềm"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2">
          <div className="truncate text-[13px] font-medium text-text-primary">
            {prompt.file.name}
          </div>
          <div className="mt-1 flex flex-wrap gap-3 font-mono text-[11px] tabular-nums text-text-tertiary">
            <span>{prompt.format.toUpperCase()}</span>
            <span>
              {prompt.totalUnits} {unitLabel}
            </span>
            <span>{formatByteSize(prompt.byteSize)}</span>
          </div>
        </div>

        <ul className="mt-3 space-y-1.5 text-[13px] leading-[1.55] text-text-secondary">
          {prompt.reasons.map((reason) => (
            <li key={reason} className="flex gap-2">
              <span className="text-accent-amber" aria-hidden="true">
                •
              </span>
              <span>{reason}</span>
            </li>
          ))}
        </ul>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <p className="text-[12px] text-text-tertiary">
            Chọn dải {unitLabel} muốn phân tích để giữ hiệu năng mượt mà trên trình duyệt:
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="soft-limit-from"
                className="mb-1 block font-mono text-[11px] uppercase tracking-[0.06em] text-text-tertiary"
              >
                Từ {unitLabel}
              </label>
              <input
                id="soft-limit-from"
                type="number"
                min={1}
                max={prompt.totalUnits}
                value={fromUnit}
                onChange={(e) => setFromUnit(e.target.value)}
                className="w-full rounded-[6px] border border-border-default bg-surface-base px-2.5 py-1.5 font-mono text-[13px] tabular-nums text-text-primary"
                required
              />
            </div>
            <div>
              <label
                htmlFor="soft-limit-to"
                className="mb-1 block font-mono text-[11px] uppercase tracking-[0.06em] text-text-tertiary"
              >
                Đến {unitLabel}
              </label>
              <input
                id="soft-limit-to"
                type="number"
                min={1}
                max={prompt.totalUnits}
                value={toUnit}
                onChange={(e) => setToUnit(e.target.value)}
                className="w-full rounded-[6px] border border-border-default bg-surface-base px-2.5 py-1.5 font-mono text-[13px] tabular-nums text-text-primary"
                required
              />
            </div>
          </div>

          {validationError ? (
            <p role="alert" className="text-[12px] text-status-danger">
              {validationError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3 py-1.5 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
            >
              <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Phân tích dải đã chọn
            </button>

            <button
              type="button"
              onClick={onConfirmAll}
              className="inline-flex min-h-9 items-center rounded-[6px] border border-border-default bg-surface-base px-3 py-1.5 text-[13px] font-medium text-text-secondary transition-colors hover:bg-surface-overlay hover:text-text-primary"
            >
              Phân tích toàn bộ ({prompt.totalUnits})
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
