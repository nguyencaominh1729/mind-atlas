"use client";

import {
  Check,
  ChevronDown,
  Compass,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Presentation,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatByteSize } from "@/lib/db";
import { useAtlasStore } from "@/store/useAtlasStore";

interface TopBarProps {
  isReaderCollapsed: boolean;
  onToggleReader: () => void;
}

export function TopBar({ isReaderCollapsed, onToggleReader }: TopBarProps) {
  const documents = useAtlasStore((s) => s.documents);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const parseState = useAtlasStore((s) => s.parseState);
  const ingestFile = useAtlasStore((s) => s.ingestFile);
  const cancelParsing = useAtlasStore((s) => s.cancelParsing);
  const selectDocument = useAtlasStore((s) => s.selectDocument);
  const deleteDocument = useAtlasStore((s) => s.deleteDocument);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const isParsing =
    parseState.status === "inspecting" || parseState.status === "parsing";

  // Close document switcher on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const progressCurrent = parseState.progress?.current ?? 0;
  const progressTotal = Math.max(1, parseState.progress?.total ?? 1);

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border-hairline bg-surface-base px-3">
      {/* Left: Brand, Panel Toggle, Document Switcher */}
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex items-center gap-2 pr-1">
          <span className="flex h-6 w-6 items-center justify-center rounded-[5px] border border-border-accent bg-accent-amber-soft text-accent-amber">
            <Compass className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            MindAtlas
          </span>
          <span className="hidden rounded-[4px] border border-border-hairline bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary sm:inline-block">
            Stage 1
          </span>
        </div>

        <div className="h-4 w-px bg-border-hairline" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleReader}
          aria-pressed={!isReaderCollapsed}
          aria-label={
            isReaderCollapsed
              ? "Mở bảng trình đọc tài liệu nguồn"
              : "Thu gọn bảng trình đọc tài liệu nguồn"
          }
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-transparent px-2 text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-hairline hover:bg-surface-elevated hover:text-text-primary"
        >
          {isReaderCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
          <span className="hidden md:inline">Nguồn</span>
          <kbd className="hidden rounded-[4px] border border-border-hairline bg-surface-subtle px-1 py-0.2 font-mono text-[10px] text-text-tertiary md:inline">
            [
          </kbd>
        </button>

        {/* Saved IndexedDB Document Switcher */}
        <div ref={menuContainerRef} className="relative min-w-0">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 text-[12px] font-medium text-text-primary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay sm:max-w-[340px]"
          >
            {activeDocument?.format === "pptx" ? (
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
            <span className="truncate">
              {activeDocument ? activeDocument.fileName : "Thư viện IndexedDB (0)"}
            </span>
            <span className="rounded-[4px] bg-surface-subtle px-1 font-mono text-[10px] tabular-nums text-text-tertiary">
              {documents.length}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="Danh sách tài liệu đã lưu cục bộ"
              className="studio-scroll absolute left-0 top-9 z-40 max-h-80 w-80 overflow-auto rounded-[8px] border border-border-default bg-surface-overlay p-1.5"
            >
              <div className="flex items-center justify-between border-b border-border-hairline px-2 py-1.5">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary">
                  Tài liệu cục bộ (IndexedDB)
                </span>
                <span className="font-mono text-[10px] tabular-nums text-text-tertiary">
                  {documents.length} tệp
                </span>
              </div>

              {documents.length === 0 ? (
                <p className="px-2.5 py-4 text-center text-[12px] text-text-tertiary">
                  Chưa có tài liệu nào. Hãy tải tệp .pdf hoặc .pptx.
                </p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {documents.map((doc) => {
                    const isActive = doc.id === activeDocument?.id;
                    return (
                      <li
                        key={doc.id}
                        className={`flex items-center gap-1 rounded-[6px] border ${
                          isActive
                            ? "border-border-accent bg-surface-subtle"
                            : "border-transparent hover:bg-surface-elevated"
                        }`}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            void selectDocument(doc.id);
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left"
                        >
                          {doc.format === "pptx" ? (
                            <Presentation
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-sage"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-sand"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12px] font-medium text-text-primary">
                                {doc.fileName}
                              </span>
                              {isActive ? (
                                <Check
                                  className="h-3 w-3 shrink-0 text-accent-amber"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] tabular-nums text-text-tertiary">
                              <span>{doc.format.toUpperCase()}</span>
                              <span>
                                {doc.unitCount} {doc.format === "pdf" ? "tr." : "sl."}
                              </span>
                              <span>{formatByteSize(doc.byteSize)}</span>
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteDocument(doc.id);
                          }}
                          aria-label={`Xóa tài liệu ${doc.fileName}`}
                          className="mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-surface-base hover:text-status-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: Parse Status + Cancel + Upload CTA */}
      <div className="flex shrink-0 items-center gap-2">
        {isParsing ? (
          <div className="flex items-center gap-2 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 py-1">
            <progress
              className="studio-progress w-20 sm:w-28"
              value={progressCurrent}
              max={progressTotal}
              aria-label={parseState.progress?.phase ?? "Đang phân tích tài liệu"}
            />
            <span className="hidden max-w-[160px] truncate font-mono text-[11px] tabular-nums text-text-secondary lg:inline">
              {parseState.progress?.phase ?? "Đang phân tích…"}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-accent-amber">
              {progressCurrent}/{progressTotal}
            </span>
            <button
              type="button"
              onClick={cancelParsing}
              aria-label="Hủy quá trình phân tích tài liệu"
              className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-default bg-surface-base px-1.5 font-mono text-[10px] font-medium text-text-secondary transition-colors hover:border-status-danger/60 hover:text-status-danger"
            >
              <X className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
              Hủy
            </button>
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          id="topbar-upload-input"
          type="file"
          accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          className="sr-only"
          disabled={isParsing}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void ingestFile(file);
            }
            e.target.value = "";
          }}
        />

        <button
          type="button"
          disabled={isParsing}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span>Tải PDF / PPTX</span>
        </button>
      </div>
    </header>
  );
}
