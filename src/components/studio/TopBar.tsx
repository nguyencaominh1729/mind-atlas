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
  KeyRound,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Presentation,
  Search,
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
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);

  const ingestFile = useAtlasStore((s) => s.ingestFile);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const cancelParsing = useAtlasStore((s) => s.cancelParsing);
  const selectDocument = useAtlasStore((s) => s.selectDocument);
  const deleteDocument = useAtlasStore((s) => s.deleteDocument);
  const setAtlasLanguage = useAtlasStore((s) => s.setAtlasLanguage);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const setCommandPaletteOpen = useAtlasStore((s) => s.setCommandPaletteOpen);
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

  // Close Export/Import menu on outside click, Escape, or Tab; support Arrow/Home/End navigation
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

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
      {/* Left: Brand, Panel Toggle, Document Switcher */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="flex shrink-0 items-center gap-2 pr-0.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-[5px] border border-border-accent bg-accent-amber-soft text-accent-amber">
            <Compass className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            MindAtlas
          </span>
          <span
            data-testid="topbar-version-badge"
            className="hidden rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber sm:inline-block"
          >
            V2.0
          </span>
        </div>

        <div className="h-4 w-px shrink-0 bg-border-hairline" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleReader}
          aria-pressed={!isReaderCollapsed}
          aria-label={
            isReaderCollapsed
              ? "Mở bảng trình đọc tài liệu nguồn"
              : "Thu gọn bảng trình đọc tài liệu nguồn"
          }
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-transparent px-2 text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-hairline hover:bg-surface-elevated hover:text-text-primary"
        >
          {isReaderCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
          <span className="hidden xl:inline">Nguồn</span>
          <kbd className="hidden rounded-[4px] border border-border-hairline bg-surface-subtle px-1 py-0.2 font-mono text-[10px] text-text-tertiary xl:inline">
            [
          </kbd>
        </button>

        {/* Saved IndexedDB Document Switcher */}
        <div ref={menuContainerRef} className="relative min-w-0 max-w-[210px] flex-1 xl:max-w-[260px]">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 text-[12px] font-medium text-text-primary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay"
          >
            {isDemoMode ? (
              <BookMarked
                className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : activeDocument?.workspaceKind === "cross" ? (
              <GitCompareArrows
                className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : activeDocument?.format === "pptx" ? (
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
              {isDemoMode
                ? "Instant Demo · MindAtlas"
                : activeDocument?.workspaceKind === "cross"
                  ? activeDocument.title
                  : activeDocument
                    ? activeDocument.fileName
                    : "Thư viện IndexedDB (0)"}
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

              {/* Instant Demo Entry */}
              <div className="mt-1 border-b border-border-hairline pb-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void loadInstantDemo();
                  }}
                  className={`flex w-full items-center gap-2 rounded-[6px] border px-2 py-1.5 text-left transition-colors ${
                    isDemoMode
                      ? "border-border-accent bg-accent-amber-soft"
                      : "border-transparent hover:bg-surface-elevated"
                  }`}
                >
                  <BookMarked
                    className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-medium text-text-primary">
                        Instant Demo (0 API call)
                      </span>
                      {isDemoMode ? (
                        <Check
                          className="h-3 w-3 shrink-0 text-accent-amber"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                    <div className="font-mono text-[10px] text-text-tertiary">
                      6 slide kiến trúc · 13 nút &amp; trích dẫn 0..1 sẵn sàng
                    </div>
                  </div>
                </button>
              </div>

              {documents.length === 0 ? (
                <p className="px-2.5 py-3 text-center text-[12px] text-text-tertiary">
                  Chưa có tệp người dùng trong IndexedDB. Hãy tải .pdf hoặc .pptx.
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
                          {doc.workspaceKind === "cross" ? (
                            <GitCompareArrows
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-amber"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          ) : doc.format === "pptx" ? (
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
                                {doc.workspaceKind === "cross" ? doc.title : doc.fileName}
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
                              {doc.workspaceKind === "cross" ? (
                                <>
                                  <span className="text-accent-amber">CROSS</span>
                                  <span>
                                    {doc.sourceDocumentIds?.length ?? 0} nguồn
                                  </span>
                                  <span>{doc.unitCount} đơn vị</span>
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
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: Parse Status + Instant Demo + Language + BYOK + Upload CTA */}
      <div className="flex shrink-0 items-center gap-1.5">
        {isParsing ? (
          <div className="flex items-center gap-2 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 py-1">
            <progress
              className="studio-progress w-16 sm:w-24"
              value={progressCurrent}
              max={progressTotal}
              aria-label={parseState.progress?.phase ?? "Đang phân tích tài liệu"}
            />
            <span className="hidden max-w-[130px] truncate font-mono text-[11px] tabular-nums text-text-secondary xl:inline">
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

        {/* Cross-Atlas Multi-Document Trigger */}
        <button
          type="button"
          data-testid="topbar-cross-atlas-btn"
          onClick={() => setCrossAtlasModalOpen(true)}
          aria-label="Mở hộp thoại tạo Cross-Atlas đối chiếu đa tài liệu"
          title="Multi-Document Cross-Atlas — Đối chiếu 2–4 tài liệu"
          className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium transition-colors duration-100 ${
            activeDocument?.workspaceKind === "cross"
              ? "border-border-accent bg-accent-amber-soft text-accent-amber"
              : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
          }`}
        >
          <GitCompareArrows
            className="h-3.5 w-3.5 shrink-0"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="hidden md:inline">Cross-Atlas</span>
        </button>

        {/* Command Palette Trigger (⌘K / Ctrl+K) */}
        <button
          type="button"
          data-testid="topbar-command-btn"
          onClick={() => setCommandPaletteOpen(true)}
          aria-label="Mở Command Palette tìm kiếm nút tri thức và lệnh nhanh (Ctrl+K)"
          title="Command Palette (⌘K / Ctrl+K)"
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2 text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
        >
          <Search className="h-3.5 w-3.5 text-text-tertiary" strokeWidth={1.5} aria-hidden="true" />
          <span className="hidden xl:inline">Tìm nhanh</span>
          <kbd className="rounded-[4px] border border-border-hairline bg-surface-subtle px-1 py-0.2 font-mono text-[10px] text-text-tertiary">
            ⌘K
          </kbd>
        </button>

        {/* Export / Import Workspace Menu */}
        <div ref={ioMenuContainerRef} className="relative">
          <button
            ref={ioTriggerRef}
            type="button"
            data-testid="topbar-io-btn"
            aria-haspopup="menu"
            aria-expanded={ioMenuOpen}
            aria-label="Mở menu Xuất và Nhập workspace"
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
            className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[12px] font-medium transition-colors duration-100 ${
              ioMenuOpen
                ? "border-border-accent bg-accent-amber-soft text-accent-amber"
                : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
            }`}
          >
            <ArrowDownUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span className="hidden xl:inline">Xuất / Nhập</span>
            <ChevronDown className="h-3 w-3 text-text-tertiary" strokeWidth={1.5} aria-hidden="true" />
          </button>

          {ioMenuOpen ? (
            <div
              ref={ioMenuListRef}
              role="menu"
              aria-label="Tùy chọn xuất và nhập bản đồ tri thức"
              className="absolute right-0 top-9 z-40 w-72 rounded-[8px] border border-border-default bg-surface-overlay p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.5)]"
            >
              {/* Group 1: Sao lưu & Dữ liệu */}
              <div
                role="presentation"
                className="px-2.5 pb-1 pt-1 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary"
              >
                Sao lưu &amp; Dữ liệu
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileJson className="h-3.5 w-3.5 shrink-0 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Export .mindatlas.json</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Sao lưu đầy đủ vị trí &amp; nhánh gập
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle"
              >
                <Upload className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Import .mindatlas.json</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Khôi phục bản đồ từ tệp sao lưu
                  </div>
                </div>
              </button>

              <hr aria-hidden="true" className="my-1.5 border-border-hairline" />

              {/* Group 2: Chia sẻ & Học tập */}
              <div
                role="presentation"
                className="px-2.5 pb-1 pt-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary"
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileImage className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Ảnh Retina 2x (.png)</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Ảnh sắc nét chèn vào slide &amp; báo cáo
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <PenTool className="h-3.5 w-3.5 shrink-0 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Đồ thị Vector (.svg)</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Vector phóng to không vỡ (Figma / Web)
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent-sage" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Dàn ý Markdown (.md)</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Dàn ý phân cấp + trích dẫn [p./sl.]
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-[#C8C4BA]" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Obsidian Canvas (.canvas)</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Chuẩn JSON Canvas 1.0 giữ nguyên tọa độ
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
                className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-text-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
              >
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-accent-terracotta" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Thẻ ôn Anki (.csv)</div>
                  <div className="font-mono text-[10px] text-text-tertiary">
                    Flashcard Front/Back/Tags (UTF-8 BOM)
                  </div>
                </div>
              </button>
            </div>
          ) : null}
        </div>

        {/* Instant Demo Quick Load Button */}
        <button
          type="button"
          onClick={() => void loadInstantDemo()}
          title="Tải lại Instant Demo (0 API call)"
          className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium transition-colors duration-100 ${
            isDemoMode
              ? "border-border-accent bg-accent-amber-soft text-accent-amber"
              : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
          }`}
        >
          <BookMarked className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span className="hidden xl:inline">Instant Demo</span>
        </button>

        {/* Output Node Language Selector (Auto / Tiếng Việt / English) */}
        <div className="relative inline-flex items-center">
          <Globe
            className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-text-tertiary"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <label htmlFor="topbar-language-select" className="sr-only">
            Ngôn ngữ nút tri thức
          </label>
          <select
            id="topbar-language-select"
            value={atlasLanguage}
            onChange={(e) => setAtlasLanguage(e.target.value as AtlasLanguage)}
            aria-label="Ngôn ngữ nút tri thức"
            className="h-7 cursor-pointer rounded-[6px] border border-border-default bg-surface-elevated pr-2 pl-7 text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-strong hover:text-text-primary"
          >
            <option value="auto">Auto</option>
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </div>

        {/* Public Free Trial Quota Badge (shown when no BYOK key and server trial enabled) */}
        {!hasByokKey && freeTrialQuota?.freeTrialEnabled ? (
          <button
            type="button"
            data-testid="topbar-free-trial-badge"
            onClick={() => setByokModalOpen(true)}
            title={`Dùng thử miễn phí: ${freeTrialQuota.limitGenerate} lượt tạo / ${freeTrialQuota.limitExpand} lượt đào sâu / ${freeTrialQuota.limitOcrPages} trang OCR mỗi ngày, tối đa ${freeTrialQuota.maxFreeUnits} trang/lượt (hiện còn ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} tạo · ${freeTrialQuota.remainingExpand}/${freeTrialQuota.limitExpand} đào sâu · ${freeTrialQuota.remainingOcrPages}/${freeTrialQuota.limitOcrPages} OCR). Bấm để nhập API Key (BYOK) không giới hạn.`}
            aria-label={`Chế độ dùng thử: còn ${freeTrialQuota.remainingGenerate} trên ${freeTrialQuota.limitGenerate} lượt tạo Atlas hôm nay. Bấm để nhập API Key BYOK.`}
            className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 font-mono text-[11px] font-medium tabular-nums transition-colors duration-100 ${
              freeTrialQuota.remainingGenerate > 0
                ? "border-border-accent bg-accent-amber-soft text-accent-amber hover:border-accent-amber hover:bg-surface-overlay"
                : "border-accent-terracotta/60 bg-surface-elevated text-accent-terracotta hover:border-accent-terracotta hover:bg-surface-overlay"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                freeTrialQuota.remainingGenerate > 0
                  ? "bg-accent-amber"
                  : "bg-accent-terracotta"
              }`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Dùng thử:</span>
            <span>
              {freeTrialQuota.remainingGenerate}/{freeTrialQuota.limitGenerate}
            </span>
          </button>
        ) : null}

        {/* BYOK API Key Settings Trigger */}
        <button
          type="button"
          onClick={() => setByokModalOpen(true)}
          aria-label="Mở cài đặt Gemini API Key (BYOK)"
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2 text-[12px] font-medium text-text-secondary transition-colors duration-100 hover:border-border-strong hover:bg-surface-overlay hover:text-text-primary"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              hasByokKey ? "bg-status-success" : "bg-accent-amber"
            }`}
            aria-hidden="true"
          />
          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span className="hidden lg:inline">API Key</span>
        </button>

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
          <span className="hidden sm:inline">Tải PDF / PPTX</span>
          <span className="sm:hidden">Tải tệp</span>
        </button>
      </div>
    </header>
  );
}
