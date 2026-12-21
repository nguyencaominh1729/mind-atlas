"use client";

import {
  BookMarked,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  FolderOpen,
  GitCompareArrows,
  GraduationCap,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  Moon,
  PenTool,
  Redo2,
  RefreshCw,
  ShieldCheck,
  Sun,
  Undo2,
  Upload,
} from "lucide-react";
import { useAtlasStore } from "@/store/useAtlasStore";

interface MobileMoreSheetProps {
  onTriggerUpload: () => void;
  onTriggerImport: () => void;
  onOpenDocPicker: () => void;
  onAfterGenerate?: () => void;
}

export function MobileMoreSheet({
  onTriggerUpload,
  onTriggerImport,
  onOpenDocPicker,
  onAfterGenerate,
}: MobileMoreSheetProps) {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const theme = useAtlasStore((s) => s.theme);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const isStreaming = useAtlasStore(
    (s) => s.synthesisState.status === "streaming",
  );
  const canUndo = useAtlasStore((s) => s.graphHistory.past.length > 0);
  const canRedo = useAtlasStore((s) => s.graphHistory.future.length > 0);

  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const undoGraph = useAtlasStore((s) => s.undoGraph);
  const redoGraph = useAtlasStore((s) => s.redoGraph);
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const toggleTheme = useAtlasStore((s) => s.toggleTheme);

  const exportWorkspaceJson = useAtlasStore((s) => s.exportWorkspaceJson);
  const exportWorkspacePng = useAtlasStore((s) => s.exportWorkspacePng);
  const exportWorkspaceSvg = useAtlasStore((s) => s.exportWorkspaceSvg);
  const exportWorkspaceMarkdown = useAtlasStore((s) => s.exportWorkspaceMarkdown);
  const exportWorkspaceObsidianCanvas = useAtlasStore(
    (s) => s.exportWorkspaceObsidianCanvas,
  );
  const exportWorkspaceAnkiCsv = useAtlasStore((s) => s.exportWorkspaceAnkiCsv);

  const hasExportableGraph = Boolean(
    activeDocument && graph && graph.nodes.length > 0,
  );
  const isDark = theme === "dark";

  const quotaSubtitle = hasByokKey
    ? "Đang dùng Gemini API Key riêng"
    : freeTrialQuota?.freeTrialEnabled
      ? `Còn ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} lượt tạo bản đồ miễn phí hôm nay`
      : "Cấu hình Gemini API Key cá nhân (BYOK)";

  const exportOptions = [
    {
      id: "json",
      label: "Bản sao lưu",
      ext: ".mindatlas.json",
      icon: FileJson,
      colorClass: "text-accent-sand",
      onClick: () => exportWorkspaceJson(),
    },
    {
      id: "png",
      label: "Ảnh sắc nét",
      ext: ".png",
      icon: FileImage,
      colorClass: "text-accent-amber",
      onClick: () => void exportWorkspacePng(),
    },
    {
      id: "svg",
      label: "Đồ họa vector",
      ext: ".svg",
      icon: PenTool,
      colorClass: "text-accent-sage",
      onClick: () => exportWorkspaceSvg(),
    },
    {
      id: "md",
      label: "Tài liệu dàn ý",
      ext: ".md",
      icon: FileText,
      colorClass: "text-accent-stone",
      onClick: () => exportWorkspaceMarkdown(),
    },
    {
      id: "canvas",
      label: "Obsidian Canvas",
      ext: ".canvas",
      icon: LayoutDashboard,
      colorClass: "text-accent-amber-text",
      onClick: () => exportWorkspaceObsidianCanvas(),
    },
    {
      id: "csv",
      label: "Thẻ ôn Anki",
      ext: ".csv",
      icon: GraduationCap,
      colorClass: "text-accent-terracotta",
      onClick: () => exportWorkspaceAnkiCsv(),
    },
  ] as const;

  return (
    <div
      data-testid="mobile-more-sheet"
      className="atlas-micro-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain touch-pan-y bg-surface-void p-3.5 pb-6"
    >
      {/* Group 1: Tài liệu & Đối chiếu */}
      <section aria-label="Tài liệu và Đối chiếu" className="space-y-2">
        <h2 className="px-1 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
          Tài liệu &amp; Đối chiếu
        </h2>

        <div className="divide-y divide-border-hairline overflow-hidden rounded-[16px] border border-border-hairline bg-surface-card">
          <button
            type="button"
            data-testid="mobile-more-upload-btn"
            onClick={onTriggerUpload}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <Upload
              className="h-5 w-5 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Tải PDF hoặc PowerPoint mới
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                Phân tích 100% cục bộ tại trình duyệt
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-doc-picker-btn"
            onClick={onOpenDocPicker}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <FolderOpen
              className="h-5 w-5 shrink-0 text-accent-sand"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Đổi tài liệu / Quản lý thư viện
              </div>
              <div className="truncate text-[12.5px] text-text-tertiary">
                {activeDocument ? activeDocument.fileName : "Chọn từ tài liệu đã lưu"}
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-demo-btn"
            onClick={() => void loadInstantDemo()}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <BookMarked
              className="h-5 w-5 shrink-0 text-accent-sage"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Mở tài liệu mẫu tức thì
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                6 slide có sẵn · không tốn lượt API
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-cross-atlas-btn"
            onClick={() => setCrossAtlasModalOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <GitCompareArrows
              className="h-5 w-5 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Đối chiếu 2–4 tài liệu (Cross-Atlas)
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                So sánh điểm đồng thuận và mâu thuẫn xuyên nguồn
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-regenerate-btn"
            disabled={!activeDocument || units.length === 0 || isStreaming}
            onClick={() => {
              void generateAtlas({ mode: "initial" });
              onAfterGenerate?.();
            }}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle disabled:opacity-45"
          >
            <RefreshCw
              className="h-5 w-5 shrink-0 text-text-secondary"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Tạo lại bản đồ tri thức
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                Phân tích lại từ đầu với cấu hình ngôn ngữ hiện tại
              </div>
            </div>
          </button>

          <div className="grid grid-cols-2 divide-x divide-border-hairline">
            <button
              type="button"
              data-testid="mobile-more-undo-btn"
              disabled={!canUndo}
              onClick={() => undoGraph()}
              className="flex min-h-[48px] items-center justify-center gap-2 px-3 text-[14px] font-medium text-text-primary active:bg-surface-subtle disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span>Hoàn tác</span>
            </button>
            <button
              type="button"
              data-testid="mobile-more-redo-btn"
              disabled={!canRedo}
              onClick={() => redoGraph()}
              className="flex min-h-[48px] items-center justify-center gap-2 px-3 text-[14px] font-medium text-text-primary active:bg-surface-subtle disabled:opacity-40"
            >
              <Redo2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span>Làm lại</span>
            </button>
          </div>
        </div>
      </section>

      {/* Group 2: Xuất & Sao lưu (All 6 formats + JSON Import) */}
      <section aria-label="Xuất và Sao lưu" className="space-y-2">
        <h2 className="px-1 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
          Xuất &amp; Sao lưu
        </h2>

        <div className="space-y-2.5 rounded-[16px] border border-border-hairline bg-surface-card p-3">
          <div
            data-testid="mobile-export-grid"
            className="grid grid-cols-2 gap-2"
          >
            {exportOptions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mobile-export-${item.id}`}
                  disabled={!hasExportableGraph}
                  onClick={item.onClick}
                  className="flex min-h-[54px] items-center gap-2.5 rounded-[12px] border border-border-hairline bg-surface-base px-3 py-2 text-left transition-colors active:border-border-accent disabled:opacity-40"
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${item.colorClass}`}
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-text-primary">
                      {item.label}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-text-tertiary">
                      {item.ext}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="mobile-import-json-btn"
            onClick={onTriggerImport}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[12px] border border-border-default bg-surface-elevated px-3 text-[14px] font-medium text-text-primary active:bg-surface-subtle"
          >
            <FileCode2
              className="h-4 w-4 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <span>Nhập bản sao lưu (.mindatlas.json)</span>
          </button>
        </div>
      </section>

      {/* Group 3: Cài đặt & Minh bạch */}
      <section aria-label="Cài đặt và Minh bạch" className="space-y-2">
        <h2 className="px-1 font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
          Cài đặt &amp; Minh bạch
        </h2>

        <div className="divide-y divide-border-hairline overflow-hidden rounded-[16px] border border-border-hairline bg-surface-card">
          <button
            type="button"
            data-testid="mobile-more-byok-btn"
            onClick={() => setByokModalOpen(true, "api-key")}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <KeyRound
              className="h-5 w-5 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Hạn mức dùng thử &amp; Khóa API riêng (BYOK)
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                {quotaSubtitle}
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-privacy-btn"
            onClick={() => setByokModalOpen(true, "privacy")}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <ShieldCheck
              className="h-5 w-5 shrink-0 text-status-success"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Dữ liệu &amp; Bảo mật
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                Minh bạch luồng dữ liệu cục bộ và API stateless
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-onboarding-btn"
            onClick={() => setOnboardingModalOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <HelpCircle
              className="h-5 w-5 shrink-0 text-text-secondary"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium text-text-primary">
                Hướng dẫn nhanh 4 bước
              </div>
              <div className="text-[12.5px] text-text-tertiary">
                Làm quen thao tác kiểm chứng hai chiều
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="mobile-more-theme-btn"
            onClick={toggleTheme}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-surface-subtle"
          >
            <div className="flex min-w-0 items-center gap-3">
              {isDark ? (
                <Sun
                  className="h-5 w-5 shrink-0 text-accent-amber"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              ) : (
                <Moon
                  className="h-5 w-5 shrink-0 text-text-secondary"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <div className="text-[15px] font-medium text-text-primary">
                  Giao diện Sáng / Tối
                </div>
                <div className="text-[12.5px] text-text-tertiary">
                  {isDark ? "Archival Dark (Tối)" : "Warm Paper Light (Sáng)"}
                </div>
              </div>
            </div>
            <span className="shrink-0 rounded-[8px] border border-border-default bg-surface-subtle px-2.5 py-1 font-mono text-[11px] font-medium text-text-secondary">
              {isDark ? "Tối" : "Sáng"}
            </span>
          </button>
        </div>
      </section>

      {/* Version Stamp */}
      <div className="flex items-center justify-center pt-1 pb-2">
        <span
          data-testid="mobile-version-badge"
          className="rounded-full border border-border-hairline bg-surface-base px-3 py-1 font-mono text-[11px] font-medium tracking-[0.04em] text-text-tertiary"
        >
          MindAtlas V2.4
        </span>
      </div>
    </div>
  );
}
