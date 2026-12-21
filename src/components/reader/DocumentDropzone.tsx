"use client";

import { BookMarked, FileText, Presentation, ShieldCheck, Upload } from "lucide-react";
import { useRef, useState } from "react";

interface DocumentDropzoneProps {
  disabled?: boolean;
  onSelectFile: (file: File) => void;
  onOpenDemo?: () => void;
}

export function DocumentDropzone({
  disabled = false,
  onSelectFile,
  onOpenDemo,
}: DocumentDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (disabled || !files || files.length === 0) return;
    onSelectFile(files[0]);
  };

  return (
    <div className="flex h-full flex-col items-center justify-center p-6">
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`w-full max-w-md rounded-[8px] border border-dashed p-6 transition-colors duration-150 ${
          isDragging
            ? "border-accent-amber bg-surface-overlay"
            : "border-border-default bg-surface-elevated"
        }`}
      >
        <div className="mb-4 flex items-center justify-between border-b border-border-hairline pb-3">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber">
            SOURCE INGESTION
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-status-success">
            <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            100% Client-Side
          </span>
        </div>

        <h2 className="font-editorial text-[22px] font-medium leading-[1.3] tracking-[-0.02em] text-text-primary">
          Mở tài liệu PDF hoặc PPTX
        </h2>
        <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
          Kéo-thả tệp vào đây hoặc chọn từ máy. Văn bản, cấu trúc mục lục và tọa độ
          trích dẫn chuẩn hóa <span className="font-mono text-[12px] text-text-primary">0..1</span>{" "}
          được trích xuất hoàn toàn cục bộ và lưu trong IndexedDB.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2">
            <FileText
              className="h-4 w-4 shrink-0 text-accent-sand"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-medium text-text-primary">
                PDF Digital Text
              </div>
              <div className="font-mono text-[10px] tabular-nums text-text-tertiary">
                Ngưỡng mềm ≤ 100 trang
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-[6px] border border-border-hairline bg-surface-base px-3 py-2">
            <Presentation
              className="h-4 w-4 shrink-0 text-accent-sage"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-medium text-text-primary">
                PowerPoint OOXML
              </div>
              <div className="font-mono text-[10px] tabular-nums text-text-tertiary">
                Ngưỡng mềm ≤ 80 slide
              </div>
            </div>
          </div>
        </div>

        <input
          ref={inputRef}
          id="dropzone-file-input"
          type="file"
          accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          className="sr-only"
          disabled={disabled}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="inline-flex min-h-9 items-center gap-2 rounded-[6px] bg-accent-amber px-3.5 py-2 text-[13px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            Chọn tệp .pdf / .pptx
          </button>

          {onOpenDemo ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onOpenDemo}
              className="inline-flex min-h-9 items-center gap-2 rounded-[6px] border border-border-default bg-surface-base px-3.5 py-2 text-[13px] font-medium text-text-primary transition-colors duration-100 hover:border-border-accent hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              <BookMarked
                className="h-4 w-4 text-accent-amber"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              Mở Instant Demo (0 API)
            </button>
          ) : null}

          <span className="w-full font-mono text-[11px] tabular-nums text-text-tertiary">
            Tối đa 25 MB · Hỗ trợ chọn dải trang
          </span>
        </div>
      </div>
    </div>
  );
}
