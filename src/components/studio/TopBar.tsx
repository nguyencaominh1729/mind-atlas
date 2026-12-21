"use client";

import {
  ArrowDownUp,
  BookMarked,
  Check,
  ChevronDown,
  Compass,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  GitCompareArrows,
  Globe,
  GraduationCap,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Presentation,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AtlasLanguage } from "@/lib/ai/schemas";
import { formatByteSize } from "@/lib/db";
import { useAtlasStore } from "@/store/useAtlasStore";

interface TopBarProps {
  isReaderCollapsed: boolean;
  onToggleReader: () => void;
  onTriggerImport: () => void;
}

export function TopBar({
  isReaderCollapsed,
  onToggleReader,
  onTriggerImport,
}: TopBarProps) {
  const documents = useAtlasStore((s) => s.documents);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const graph = useAtlasStore((s) => s.graph);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const parseState = useAtlasStore((s) => s.parseState);
  const atlasLanguage = useAtlasStore((s) => s.atlasLanguage);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const byokStorageMode = useAtlasStore((s) => s.byokStorageMode);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const theme = useAtlasStore((s) => s.theme);

  const ingestFile = useAtlasStore((s) => s.ingestFile);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const cancelParsing = useAtlasStore((s) => s.cancelParsing);
  const selectDocument = useAtlasStore((s) => s.selectDocument);
  const deleteDocument = useAtlasStore((s) => s.deleteDocument);
  const setAtlasLanguage = useAtlasStore((s) => s.setAtlasLanguage);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const setCommandPaletteOpen = useAtlasStore((s) => s.setCommandPaletteOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const toggleTheme = useAtlasStore((s) => s.toggleTheme);
  const exportWorkspaceJson = useAtlasStore((s) => s.exportWorkspaceJson);
  const exportWorkspaceMarkdown = useAtlasStore((s) => s.exportWorkspaceMarkdown);
  const exportWorkspaceSvg = useAtlasStore((s) => s.exportWorkspaceSvg);
  const exportWorkspacePng = useAtlasStore((s) => s.exportWorkspacePng);
  const exportWorkspaceObsidianCanvas = useAtlasStore(
    (s) => s.exportWorkspaceObsidianCanvas,
  );
  const exportWorkspaceAnkiCsv = useAtlasStore((s) => s.exportWorkspaceAnkiCsv);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const ioMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const ioTriggerRef = useRef<HTMLButtonElement | null>(null);
  const ioMenuListRef = useRef<HTMLDivElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [ioMenuOpen, setIoMenuOpen] = useState(false);

  const isParsing =
    parseState.status === "inspecting" || parseState.status === "parsing";
  const hasExportableGraph = Boolean(
    activeDocument && graph && graph.nodes.length > 0,
  );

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

  // Close Export/Save menu on outside click or Escape; Arrow/Home/End roving focus
  useEffect(() => {
    if (!ioMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        ioMenuContainerRef.current &&
        !ioMenuContainerRef.current.contains(event.target as Node)
      ) {
        setIoMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIoMenuOpen(false);
        ioTriggerRef.current?.focus();
        return;
      }

      const menuEl = ioMenuListRef.current;
      if (!menuEl) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;

      const items = Array.from(
        menuEl.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitem"]:not(:disabled)',
        ),
      );
      if (items.length === 0) return;

      event.preventDefault();
      const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      let nextIdx = 0;
      if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = items.length - 1;
      } else if (event.key === "ArrowDown") {
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
      } else if (event.key === "ArrowUp") {
        nextIdx =
          currentIdx < 0
            ? items.length - 1
            : (currentIdx - 1 + items.length) % items.length;
      }
      items[nextIdx]?.focus();
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [ioMenuOpen]);

  const progressCurrent = parseState.progress?.current ?? 0;
  const progressTotal = Math.max(1, parseState.progress?.total ?? 1);
  const showFreeQuota = !hasByokKey && Boolean(freeTrialQuota?.freeTrialEnabled);
  const isDark = theme === "dark";

  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-hairline bg-surface-base px-2.5 py-1.5 sm:h-12 sm:flex-nowrap sm:px-3 sm:py-0">
      {/* (1) Left: Logo MindAtlas + Compact Document Switcher */}
      <div className="flex w-full min-w-0 items-center justify-between gap-2 sm:w-auto sm:flex-1 sm:justify-start">
        <div className="flex shrink-0 items-center gap-2 pr-0.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-accent bg-accent-amber-soft text-accent-amber-text">
            <Compass className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          </span>
          <span className="text-[14px] font-semibold tracking-[-0.015em] text-text-primary">
            MindAtlas
          </span>
          <span
            data-testid="topbar-version-badge"
            className="rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-[0.04em] text-text-secondary"
          >
            V2.4
          </span>
        </div>

        <div
          className="hidden h-4 w-px shrink-0 bg-border-hairline lg:block"
          aria-hidden="true"
        />

        {/* Desktop Reader Panel Toggle (`[`) — hidden below 1024px where compact switcher takes over */}
        <button
          type="button"
          onClick={onToggleReader}
          aria-pressed={!isReaderCollapsed}
          title={
            isReaderCollapsed
              ? "Mở khung Tài liệu gốc ([)"
              : "Thu gọn khung Tài liệu gốc ([)"
          }
          aria-label={
            isReaderCollapsed
              ? "Mở khung tài liệu gốc"
              : "Thu gọn khung tài liệu gốc"
          }
          className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-transparent text-text-secondary transition-colors duration-100 hover:border-border-default hover:bg-surface-elevated hover:text-text-primary lg:inline-flex"
        >
          {isReaderCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>

        {/* Compact Document Switcher */}
        <div
          ref={menuContainerRef}
          className="relative flex min-w-0 flex-1 justify-end sm:block sm:max-w-[230px] xl:max-w-[280px]"
        >
          <button
            type="button"
            data-testid="topbar-doc-switcher"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="Chọn tài liệu đã mở hoặc xem tài liệu mẫu"
            className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 text-[13px] font-medium text-text-primary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay"
          >
            {isDemoMode ? (
              <BookMarked
                className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            ) : activeDocument?.workspaceKind === "cross" ? (
              <GitCompareArrows
                className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            ) : activeDocument?.format === "pptx" ? (
              <Presentation
                className="h-3.5 w-3.5 shrink-0 text-accent-sage"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            ) : (
              <FileText
                className="h-3.5 w-3.5 shrink-0 text-accent-sand"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            )}
            <span className="truncate">
              {isDemoMode
                ? "Tài liệu mẫu · MindAtlas"
                : activeDocument?.workspaceKind === "cross"
                  ? activeDocument.title
                  : activeDocument
                    ? activeDocument.fileName
                    : "Thư viện tài liệu"}
            </span>
            <span className="rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular-nums text-text-secondary">
              {documents.length}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="Danh sách tài liệu đã lưu"
              className="studio-scroll absolute right-0 top-10 z-40 max-h-96 w-[min(20rem,calc(100vw-20px))] overflow-auto rounded-[8px] border border-border-default bg-surface-overlay p-1.5 shadow-[var(--shadow-overlay)] sm:left-0 sm:right-auto sm:w-80"
            >
              <div className="flex items-center justify-between border-b border-border-hairline px-2.5 py-1.5">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-text-tertiary">
                  Tài liệu trên máy
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-text-tertiary">
                  {documents.length} tệp
                </span>
              </div>

              {/* Sample Document Entry */}
              <div className="mt-1 border-b border-border-hairline pb-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void loadInstantDemo();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-[6px] border px-2.5 py-2 text-left transition-colors ${
                    isDemoMode
                      ? "border-border-accent bg-accent-amber-soft"
                      : "border-transparent hover:bg-surface-subtle"
                  }`}
                >
                  <BookMarked
                    className="h-4 w-4 shrink-0 text-accent-amber"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-text-primary">
                        Xem tài liệu mẫu
                      </span>
                      {isDemoMode ? (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-accent-amber-text"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                    <div className="text-[11.5px] text-text-tertiary">
                      6 slide có sẵn · mở tức thì, không tốn lượt
                    </div>
                  </div>
                </button>
              </div>

              {documents.length === 0 ? (
                <p className="px-2.5 py-3 text-center text-[13px] text-text-tertiary">
                  Chưa có tệp nào. Bấm Tải tài liệu để mở PDF hoặc PowerPoint.
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {documents.map((doc) => {
                    const isActive = !isDemoMode && doc.id === activeDocument?.id;
                    return (
                      <li
                        key={doc.id}
                        className={`flex items-center gap-1 rounded-[6px] border ${
                          isActive
                            ? "border-border-accent bg-surface-subtle"
                            : "border-transparent hover:bg-surface-subtle/60"
                        }`}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            void selectDocument(doc.id);
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left"
                        >
                          {doc.workspaceKind === "cross" ? (
                            <GitCompareArrows
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-amber"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          ) : doc.format === "pptx" ? (
                            <Presentation
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-sage"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-sand"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[13px] font-medium text-text-primary">
                                {doc.workspaceKind === "cross" ? doc.title : doc.fileName}
                              </span>
                              {isActive ? (
                                <Check
                                  className="h-3.5 w-3.5 shrink-0 text-accent-amber-text"
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] tabular-nums text-text-tertiary">
                              {doc.workspaceKind === "cross" ? (
                                <>
                                  <span className="text-accent-amber-text">ĐỐI CHIẾU</span>
                                  <span>{doc.sourceDocumentIds?.length ?? 0} nguồn</span>
                                  <span>{doc.unitCount} mục</span>
                                </>
                              ) : (
                                <>
                                  <span>{doc.format.toUpperCase()}</span>
                                  <span>
                                    {doc.unitCount} {doc.format === "pdf" ? "tr." : "sl."}
                                  </span>
                                  <span>{formatByteSize(doc.byteSize)}</span>
                                </>
                              )}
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

              {/* Compact Output Language Control inside menu to keep TopBar decluttered */}
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-border-hairline px-2 pt-2 pb-1">
                <label
                  htmlFor="topbar-language-select"
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-text-secondary"
                >
                  <Globe className="h-3.5 w-3.5 text-text-tertiary" strokeWidth={1.5} aria-hidden="true" />
                  <span>Ngôn ngữ bản đồ</span>
                </label>
                <select
                  id="topbar-language-select"
                  value={atlasLanguage}
                  onChange={(e) => setAtlasLanguage(e.target.value as AtlasLanguage)}
                  aria-label="Ngôn ngữ bản đồ tri thức"
                  className="h-7 cursor-pointer rounded-[5px] border border-border-default bg-surface-elevated px-2 text-[12px] font-medium text-text-primary transition-colors hover:border-border-strong"
                >
                  <option value="auto">Tự động</option>
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* (2) Primary CTA + (3) Compact Studio Action Group */}
      <div className="flex w-full shrink-0 flex-wrap items-center justify-between gap-1 sm:w-auto sm:flex-nowrap sm:justify-end sm:gap-1.5">
        {isParsing ? (
          <div className="flex items-center gap-2 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 py-1">
            <progress
              className="studio-progress w-16 sm:w-20"
              value={progressCurrent}
              max={progressTotal}
              aria-label={parseState.progress?.phase ?? "Đang đọc tài liệu"}
            />
            <span className="font-mono text-[11px] tabular-nums text-accent-amber-text">
              {progressCurrent}/{progressTotal}
            </span>
            <button
              type="button"
              onClick={cancelParsing}
              aria-label="Hủy quá trình đọc tài liệu"
              className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-default bg-surface-base px-1.5 text-[11px] font-medium text-text-secondary transition-colors hover:border-status-danger/60 hover:text-status-danger"
            >
              <X className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
              Hủy
            </button>
          </div>
        ) : null}

        {/* (2) Prominent Primary CTA: Tải tài liệu */}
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
          data-testid="topbar-upload-btn"
          disabled={isParsing}
          onClick={() => fileInputRef.current?.click()}
          title="Tải tài liệu PDF hoặc PowerPoint từ máy"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] bg-accent-amber px-2 text-[12.5px] font-medium text-text-on-accent transition-colors duration-100 hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-50 sm:gap-1.5 sm:px-3 sm:text-[13px]"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
          <span className="hidden sm:inline">Tải tài liệu</span>
          <span className="sm:hidden">Tải tệp</span>
        </button>

        <div className="mx-0.5 hidden h-4 w-px shrink-0 bg-border-hairline sm:block" aria-hidden="true" />

        {/* (3a) Đối chiếu (Cross-Atlas) */}
        <button
          type="button"
          data-testid="topbar-cross-atlas-btn"
          onClick={() => setCrossAtlasModalOpen(true)}
          aria-label="Đối chiếu nhiều file (2–4 tài liệu)"
          title="Đối chiếu nhiều file — So sánh 2–4 tài liệu cùng lúc"
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border text-[13px] font-medium transition-colors duration-100 sm:w-auto sm:px-2.5 ${
            activeDocument?.workspaceKind === "cross"
              ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
              : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
          }`}
        >
          <GitCompareArrows
            className="h-3.5 w-3.5 shrink-0"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="hidden md:inline">Đối chiếu</span>
        </button>

        {/* (3b) Xuất / Lưu Menu */}
        <div ref={ioMenuContainerRef} className="relative">
          <button
            ref={ioTriggerRef}
            type="button"
            data-testid="topbar-io-btn"
            aria-haspopup="menu"
            aria-expanded={ioMenuOpen}
            aria-label="Mở menu Xuất và Lưu bản đồ"
            title="Xuất sang PNG, SVG, Obsidian, Anki hoặc sao lưu tệp"
            onClick={() => setIoMenuOpen((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && !ioMenuOpen) {
                e.preventDefault();
                setIoMenuOpen(true);
                window.requestAnimationFrame(() => {
                  const first = ioMenuListRef.current?.querySelector<HTMLButtonElement>(
                    'button[role="menuitem"]:not(:disabled)',
                  );
                  first?.focus();
                });
              }
            }}
            className={`inline-flex h-8 shrink-0 items-center gap-0.5 rounded-[6px] border px-1.5 text-[13px] font-medium transition-colors duration-100 sm:gap-1.5 sm:px-2.5 ${
              ioMenuOpen
                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
            }`}
          >
            <ArrowDownUp className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
            <span className="hidden md:inline">Xuất / Lưu</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-text-tertiary" strokeWidth={1.6} aria-hidden="true" />
          </button>

          {ioMenuOpen ? (
            <div
              ref={ioMenuListRef}
              role="menu"
              aria-label="Tùy chọn xuất và lưu bản đồ tri thức"
              className="fixed inset-x-3 top-[86px] z-40 rounded-[8px] border border-border-default bg-surface-overlay p-1.5 shadow-[var(--shadow-overlay)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:w-72"
            >
              <div
                role="presentation"
                className="px-2.5 pb-1 pt-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
              >
                Sao lưu &amp; Khôi phục
              </div>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-json"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  exportWorkspaceJson();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileJson className="h-4 w-4 shrink-0 text-accent-sand" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Lưu bản sao (.mindatlas.json)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Giữ nguyên vị trí thẻ &amp; nhánh đang gập
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-import-json"
                onClick={() => {
                  setIoMenuOpen(false);
                  onTriggerImport();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle"
              >
                <Upload className="h-4 w-4 shrink-0 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Mở bản sao lưu (.json)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Khôi phục bản đồ từ tệp đã lưu trước đó
                  </div>
                </div>
              </button>

              <hr aria-hidden="true" className="my-1.5 border-border-hairline" />

              <div
                role="presentation"
                className="px-2.5 pb-1 pt-0.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
              >
                Chia sẻ &amp; Học tập
              </div>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-png"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  void exportWorkspacePng();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileImage className="h-4 w-4 shrink-0 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Ảnh sắc nét 2x (.png)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Dùng ngay cho slide &amp; báo cáo
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-svg"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  exportWorkspaceSvg();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <PenTool className="h-4 w-4 shrink-0 text-accent-sand" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Đồ thị Vector (.svg)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Phóng to không vỡ cho Figma / Web
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-md"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  exportWorkspaceMarkdown();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileCode2 className="h-4 w-4 shrink-0 text-accent-sage" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Dàn ý Markdown (.md)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Dàn ý phân cấp kèm số trang trích dẫn
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-canvas"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  exportWorkspaceObsidianCanvas();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <LayoutDashboard className="h-4 w-4 shrink-0 text-accent-stone" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Obsidian Canvas (.canvas)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Mở trực tiếp trong Obsidian, giữ tọa độ
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-export-anki"
                disabled={!hasExportableGraph}
                onClick={() => {
                  setIoMenuOpen(false);
                  exportWorkspaceAnkiCsv();
                }}
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <GraduationCap className="h-4 w-4 shrink-0 text-accent-terracotta" strokeWidth={1.6} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Thẻ ôn tập Anki (.csv)</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    Bộ thẻ mặt trước/sau sẵn sàng học
                  </div>
                </div>
              </button>
            </div>
          ) : null}
        </div>

        {/* (3c) Unified Hạn mức / API Key Button */}
        <button
          type="button"
          data-testid={showFreeQuota ? "topbar-free-trial-badge" : "topbar-api-key-btn"}
          onClick={() => setByokModalOpen(true, "api-key")}
          title={
            showFreeQuota && freeTrialQuota
              ? `Lượt miễn phí hôm nay: còn ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} tạo bản đồ · ${freeTrialQuota.remainingExpand}/${freeTrialQuota.limitExpand} đào sâu · ${freeTrialQuota.remainingOcrPages}/${freeTrialQuota.limitOcrPages} trang OCR. Bấm để xem chi tiết hoặc nhập API Key cá nhân.`
              : hasByokKey
                ? `Đang dùng Gemini API Key cá nhân (${byokStorageMode === "session" ? "sessionStorage · theo phiên" : "localStorage"}). Bấm để thay đổi hoặc xóa khóa.`
                : "Cài đặt hạn mức và Gemini API Key cá nhân"
          }
          aria-label={
            showFreeQuota && freeTrialQuota
              ? `Hạn mức miễn phí: còn ${freeTrialQuota.remainingGenerate} trên ${freeTrialQuota.limitGenerate} lượt. Bấm để mở cài đặt API Key.`
              : "Cài đặt hạn mức và Gemini API Key"
          }
          className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] border px-1.5 text-[12.5px] font-medium transition-colors duration-100 sm:gap-1.5 sm:px-2.5 ${
            showFreeQuota && freeTrialQuota
              ? freeTrialQuota.remainingGenerate > 0
                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:border-accent-amber"
                : "border-accent-terracotta/60 bg-surface-elevated text-accent-terracotta hover:border-accent-terracotta"
              : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
          }`}
        >
          <span
            className={`${showFreeQuota ? "hidden sm:inline-block" : "inline-block"} h-2 w-2 shrink-0 rounded-full ${
              hasByokKey
                ? "bg-status-success"
                : showFreeQuota && freeTrialQuota?.remainingGenerate === 0
                  ? "bg-accent-terracotta"
                  : "bg-accent-amber"
            }`}
            aria-hidden="true"
          />
          <KeyRound className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          {showFreeQuota && freeTrialQuota ? (
            <span className="font-mono text-[11.5px] tabular-nums">
              <span className="hidden lg:inline">Miễn phí </span>
              {freeTrialQuota.remainingGenerate}/{freeTrialQuota.limitGenerate}
            </span>
          ) : (
            <span className="hidden lg:inline">API Key</span>
          )}
        </button>

        {/* (3c-bis) Dữ liệu & Quyền riêng tư Button */}
        <button
          type="button"
          data-testid="topbar-privacy-btn"
          onClick={() => setByokModalOpen(true, "privacy")}
          aria-label="Mở bảng minh bạch Dữ liệu & Quyền riêng tư"
          title="Dữ liệu & Bảo mật · Xem nơi lưu tệp gốc, bản đồ và API Key"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 rounded-[6px] border border-border-default bg-surface-elevated text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary sm:w-auto sm:px-2"
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-success" strokeWidth={1.6} aria-hidden="true" />
          <span className="hidden xl:inline">Quyền riêng tư</span>
        </button>

        {/* Compact Quick Search (Ctrl+K) */}
        <button
          type="button"
          data-testid="topbar-command-btn"
          onClick={() => setCommandPaletteOpen(true)}
          aria-label="Tìm nhanh thẻ tri thức và lệnh (Ctrl+K)"
          title="Tìm nhanh & Lệnh (Ctrl+K)"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 rounded-[6px] border border-border-default bg-surface-elevated text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary sm:w-auto sm:px-2"
        >
          <Search className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          <kbd className="hidden rounded-[4px] border border-border-hairline bg-surface-subtle px-1 py-0.2 font-mono text-[10px] text-text-tertiary xl:inline">
            ⌘K
          </kbd>
        </button>

        {/* (3d) Hướng dẫn (?) */}
        <button
          type="button"
          data-testid="topbar-help-btn"
          onClick={() => setOnboardingModalOpen(true)}
          aria-label="Mở hướng dẫn nhanh 4 bước"
          title="Hướng dẫn nhanh (4 bước)"
          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-border-default bg-surface-elevated text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
        >
          <HelpCircle className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        </button>

        {/* (3e) Chuyển giao diện Sáng / Tối */}
        <button
          type="button"
          data-testid="topbar-theme-toggle"
          onClick={toggleTheme}
          aria-pressed={isDark}
          aria-label={
            isDark
              ? "Chuyển sang giao diện Sáng (Warm Paper)"
              : "Chuyển sang giao diện Tối (Archival Dark)"
          }
          title={
            isDark
              ? "Chuyển sang giao diện Sáng (Warm Paper)"
              : "Chuyển sang giao diện Tối (Archival Dark)"
          }
          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-border-default bg-surface-elevated text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
        >
          {isDark ? (
            <Sun className="h-4 w-4 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-text-primary" strokeWidth={1.6} aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
