"use client";

import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardCheck,
  Compass,
  FileText,
  GitCompareArrows,
  Globe,
  HelpCircle,
  Moon,
  Plus,
  Presentation,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MobileKnowledgeExplorer } from "@/components/mobile/MobileKnowledgeExplorer";
import { MobileMoreSheet } from "@/components/mobile/MobileMoreSheet";
import { MobileNodeDetailSheet } from "@/components/mobile/MobileNodeDetailSheet";
import { MobileReaderView } from "@/components/mobile/MobileReaderView";
import { MobileReviewDeck } from "@/components/mobile/MobileReviewDeck";
import { formatMobileUnitLabel } from "@/components/mobile/mobile-ui-meta";
import type { AtlasLanguage } from "@/lib/ai/schemas";
import { summarizeGraphReviewStatus } from "@/lib/ai/verification";
import { formatByteSize } from "@/lib/db";
import type {
  MobileExploreMode,
  MobileReturnContext,
  MobileSheetDetent,
  MobileTab,
} from "@/lib/ui/mobile-navigation";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasFlowNode, SourceAnchor } from "@/types/atlas";

interface MobileStudioShellProps {
  onTriggerImport: () => void;
}

export function MobileStudioShell({ onTriggerImport }: MobileStudioShellProps) {
  const documents = useAtlasStore((s) => s.documents);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const activeUnitIndex = useAtlasStore((s) => s.activeUnitIndex);
  const graph = useAtlasStore((s) => s.graph);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const theme = useAtlasStore((s) => s.theme);
  const atlasLanguage = useAtlasStore((s) => s.atlasLanguage);
  const onboardingBannerVisible = useAtlasStore(
    (s) => s.onboardingBannerVisible,
  );
  const canvasFocusTarget = useAtlasStore((s) => s.canvasFocusTarget);
  const readerCommand = useAtlasStore((s) => s.readerCommand);

  const ingestFile = useAtlasStore((s) => s.ingestFile);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const selectDocument = useAtlasStore((s) => s.selectDocument);
  const deleteDocument = useAtlasStore((s) => s.deleteDocument);
  const setAtlasLanguage = useAtlasStore((s) => s.setAtlasLanguage);
  const setCommandPaletteOpen = useAtlasStore((s) => s.setCommandPaletteOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const dismissOnboardingBanner = useAtlasStore(
    (s) => s.dismissOnboardingBanner,
  );
  const toggleTheme = useAtlasStore((s) => s.toggleTheme);
  const openSourceLocation = useAtlasStore((s) => s.openSourceLocation);
  const selectNode = useAtlasStore((s) => s.selectNode);

  const [activeTab, setActiveTab] = useState<MobileTab>("explore");
  const [exploreMode, setExploreMode] = useState<MobileExploreMode>("cards");
  const [drilldownFocusId, setDrilldownFocusId] = useState<string | null>(null);
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null);
  const [detailDetent, setDetailDetent] = useState<MobileSheetDetent>("expanded");
  const [detailInitialEditing, setDetailInitialEditing] = useState(false);
  const [returnContext, setReturnContext] =
    useState<MobileReturnContext | null>(null);
  const [reviewFocusedNodeId, setReviewFocusedNodeId] = useState<string | null>(
    null,
  );
  const [docPickerOpen, setDocPickerOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledFocusNonceRef = useRef<number>(
    canvasFocusTarget?.nonce ?? 0,
  );
  const lastHandledReaderCmdNonceRef = useRef<number>(
    readerCommand?.nonce ?? 0,
  );
  const lastActiveDocIdRef = useRef<string | null>(activeDocument?.id ?? null);

  // Reset drilldown & detail overlay when switching to a different document
  useEffect(() => {
    const nextDocId = activeDocument?.id ?? null;
    if (nextDocId === lastActiveDocIdRef.current) return;
    lastActiveDocIdRef.current = nextDocId;
    const raf = window.requestAnimationFrame(() => {
      setDrilldownFocusId(null);
      setDetailNodeId(null);
      setReturnContext(null);
      setReviewFocusedNodeId(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeDocument?.id]);

  // Reverse sync (Reader -> Atlas & CommandPalette -> Atlas):
  // When focusNodeInCanvas increments canvasFocusTarget, jump to Explore & open Expanded Detail Sheet
  useEffect(() => {
    if (!canvasFocusTarget) return;
    if (canvasFocusTarget.nonce === lastHandledFocusNonceRef.current) return;
    lastHandledFocusNonceRef.current = canvasFocusTarget.nonce;

    const targetId = canvasFocusTarget.nodeId;
    const raf = window.requestAnimationFrame(() => {
      setActiveTab("explore");
      setDetailNodeId(targetId);
      setDetailDetent("expanded");
      setDetailInitialEditing(false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [canvasFocusTarget]);

  // Switch to Reader tab when a reader command is invoked (e.g. from CommandPalette)
  useEffect(() => {
    if (!readerCommand) return;
    if (readerCommand.nonce === lastHandledReaderCmdNonceRef.current) return;
    lastHandledReaderCmdNonceRef.current = readerCommand.nonce;

    const raf = window.requestAnimationFrame(() => {
      setActiveTab("reader");
    });
    return () => window.cancelAnimationFrame(raf);
  }, [readerCommand]);

  const unreviewedCount = useMemo(() => {
    if (!graph || graph.nodes.length === 0) return 0;
    return summarizeGraphReviewStatus(graph.nodes).unreviewed;
  }, [graph]);

  const openNodeDetail = useCallback(
    (
      nodeId: string,
      detent: MobileSheetDetent,
      options?: { openEditor?: boolean },
    ) => {
      selectNode(nodeId);
      setDetailNodeId(nodeId);
      setDetailDetent(detent);
      setDetailInitialEditing(Boolean(options?.openEditor));
    },
    [selectNode],
  );

  const handleOpenSourceFromTab = useCallback(
    (
      fromTab: "explore" | "review",
      params: {
        node: AtlasFlowNode;
        documentId?: string | null;
        unitIndex: number;
        anchor?: SourceAnchor | null;
      },
    ) => {
      setDetailNodeId(null);
      setDetailInitialEditing(false);
      setReturnContext({
        fromTab,
        nodeId: params.node.id,
        nodeTitle: params.node.data.title,
      });
      setActiveTab("reader");
      void openSourceLocation({
        documentId: params.documentId,
        unitIndex: params.unitIndex,
        anchor: params.anchor,
      });
    },
    [openSourceLocation],
  );

  const handleReturnFromReader = useCallback(() => {
    if (!returnContext) return;
    const ctx = returnContext;
    setReturnContext(null);
    setActiveTab(ctx.fromTab);

    if (ctx.fromTab === "explore") {
      setDetailNodeId(ctx.nodeId);
      setDetailDetent("expanded");
      setDetailInitialEditing(false);
    } else {
      setReviewFocusedNodeId(ctx.nodeId);
    }
  }, [returnContext]);

  const triggerUploadFile = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const isDark = theme === "dark";
  const isCrossWorkspace = activeDocument?.workspaceKind === "cross";
  const headerTitle = isDemoMode
    ? "Tài liệu mẫu · MindAtlas"
    : isCrossWorkspace
      ? (activeDocument?.title ?? "Cross-Atlas")
      : activeDocument
        ? activeDocument.fileName
        : "Chọn tài liệu";

  const readerUnitTag =
    units.length > 0
      ? formatMobileUnitLabel(
          activeDocument?.format ?? "pdf",
          activeUnitIndex,
        )
      : null;

  return (
    <div
      data-testid="mobile-studio-shell"
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-surface-void text-text-primary"
    >
      {/* Mobile Top Header (h-12, 1px hairline bottom border) */}
      <header
        data-testid="mobile-top-header"
        className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border-hairline bg-surface-base px-2"
      >
        <button
          type="button"
          data-testid="mobile-doc-switcher-btn"
          onClick={() => setDocPickerOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={docPickerOpen}
          className="flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-[10px] px-2 text-left transition-colors active:bg-surface-subtle"
        >
          {isDemoMode ? (
            <BookMarked
              className="h-4 w-4 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : isCrossWorkspace ? (
            <GitCompareArrows
              className="h-4 w-4 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : activeDocument?.format === "pptx" ? (
            <Presentation
              className="h-4 w-4 shrink-0 text-accent-sage"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : (
            <FileText
              className="h-4 w-4 shrink-0 text-accent-sand"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}

          <span className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-text-primary">
            {headerTitle}
          </span>

          {isCrossWorkspace ? (
            <span className="shrink-0 rounded-[5px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-accent-amber-text">
              Cross-Atlas
            </span>
          ) : null}

          <ChevronDown
            className="h-4 w-4 shrink-0 text-text-tertiary"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </button>

        {/* Right Header Actions: Search, Quick Upload (+), Light/Dark */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="mobile-header-search-btn"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Tìm nhanh lệnh và thẻ tri thức"
            className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary active:bg-surface-subtle"
          >
            <Search className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="mobile-header-upload-btn"
            onClick={triggerUploadFile}
            aria-label="Tải tệp PDF hoặc PowerPoint mới"
            className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary active:bg-surface-subtle"
          >
            <Plus className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="mobile-header-theme-btn"
            onClick={toggleTheme}
            aria-label={
              isDark ? "Chuyển sang giao diện Sáng" : "Chuyển sang giao diện Tối"
            }
            className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary active:bg-surface-subtle"
          >
            {isDark ? (
              <Sun className="h-[18px] w-[18px] text-accent-amber" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <Moon className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Compact Single-Line Mobile Onboarding Banner */}
      {onboardingBannerVisible ? (
        <div
          data-testid="mobile-onboarding-banner"
          role="region"
          aria-label="Giới thiệu nhanh MindAtlas"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border-accent bg-accent-amber-soft px-3 py-1"
        >
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-text-primary">
            <HelpCircle
              className="h-4 w-4 shrink-0 text-accent-amber"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <span className="truncate font-medium">
              Làm quen MindAtlas trong 4 bước
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="mobile-onboarding-open-btn"
              onClick={() => setOnboardingModalOpen(true)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] px-3 text-[13px] font-semibold text-accent-amber-text"
            >
              Xem
            </button>
            <button
              type="button"
              data-testid="mobile-onboarding-dismiss-btn"
              onClick={dismissOnboardingBanner}
              aria-label="Ẩn thanh hướng dẫn"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] text-text-secondary"
            >
              <X className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Content Area (Reader stays mounted across tab switches!) */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Persistent Reader Tab — kept alive to preserve pdf.js canvas, zoom, scroll, rotation */}
        <div
          data-testid="mobile-tab-panel-reader"
          aria-hidden={activeTab !== "reader"}
          className={
            activeTab === "reader"
              ? "flex h-full min-h-0 flex-1 flex-col overflow-hidden"
              : "hidden"
          }
        >
          <MobileReaderView />
        </div>

        {/* Explore Tab (Cards Drill-down / Graph Overview) */}
        {activeTab === "explore" ? (
          <MobileKnowledgeExplorer
            exploreMode={exploreMode}
            drilldownFocusId={drilldownFocusId}
            detailOpen={Boolean(detailNodeId)}
            onExploreModeChange={setExploreMode}
            onDrilldownFocusChange={setDrilldownFocusId}
            onOpenNodeDetail={openNodeDetail}
            onOpenSource={(params) =>
              handleOpenSourceFromTab("explore", params)
            }
          />
        ) : null}

        {/* Review Tab (One-Handed Review Deck + Cross-Atlas Comparison) */}
        {activeTab === "review" ? (
          <MobileReviewDeck
            focusedNodeId={reviewFocusedNodeId}
            onOpenSource={(params) => handleOpenSourceFromTab("review", params)}
            onOpenNodeDetail={(nodeId, opts) => {
              setActiveTab("explore");
              openNodeDetail(nodeId, "expanded", opts);
            }}
          />
        ) : null}

        {/* More Tab (Documents, 6 Exports, BYOK/Privacy/Onboarding/Theme) */}
        {activeTab === "more" ? (
          <MobileMoreSheet
            onTriggerUpload={triggerUploadFile}
            onTriggerImport={onTriggerImport}
            onOpenDocPicker={() => setDocPickerOpen(true)}
            onAfterGenerate={() => setActiveTab("explore")}
          />
        ) : null}
      </main>

      {/* Floating Context Return Pill directly above Bottom Nav (never overlaps Page Scrubber) */}
      {returnContext && activeTab === "reader" ? (
        <div
          data-testid="mobile-context-return-pill"
          className="shrink-0 border-t border-border-accent bg-surface-base px-3 py-1.5"
        >
          <div className="flex w-full items-center overflow-hidden rounded-full border border-border-accent bg-surface-overlay shadow-[var(--shadow-elevated)]">
            <button
              type="button"
              data-testid="mobile-context-return-btn"
              onClick={handleReturnFromReader}
              className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 pr-3 pl-3.5 text-left text-[13.5px] font-medium text-text-primary active:bg-surface-subtle"
            >
              <ArrowLeft
                className="h-4 w-4 shrink-0 text-accent-amber"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span className="truncate">
                Quay lại: {returnContext.nodeTitle}
              </span>
            </button>
            <button
              type="button"
              data-testid="mobile-context-return-dismiss"
              onClick={() => setReturnContext(null)}
              aria-label="Đóng thanh quay lại thẻ"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center border-l border-border-hairline text-text-tertiary active:bg-surface-subtle"
            >
              <X className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Mobile Bottom Navigation (4 Tabs, >= 48px touch target, safe-area aware) */}
      <nav
        aria-label="Điều hướng chính trên di động"
        data-testid="mobile-bottom-nav"
        className="shrink-0 border-t border-border-hairline bg-surface-base pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid h-14 grid-cols-4">
          <button
            type="button"
            data-testid="mobile-nav-explore"
            aria-current={activeTab === "explore" ? "page" : undefined}
            onClick={() => setActiveTab("explore")}
            className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium transition-colors ${
              activeTab === "explore"
                ? "text-accent-amber-text"
                : "text-text-tertiary"
            }`}
          >
            {activeTab === "explore" ? (
              <span
                aria-hidden="true"
                className="absolute top-0 right-4 left-4 h-[2px] rounded-full bg-accent-amber"
              />
            ) : null}
            <Compass className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
            <span>Bản đồ</span>
          </button>

          <button
            type="button"
            data-testid="mobile-nav-reader"
            aria-current={activeTab === "reader" ? "page" : undefined}
            onClick={() => setActiveTab("reader")}
            className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium transition-colors ${
              activeTab === "reader"
                ? "text-accent-amber-text"
                : "text-text-tertiary"
            }`}
          >
            {activeTab === "reader" ? (
              <span
                aria-hidden="true"
                className="absolute top-0 right-4 left-4 h-[2px] rounded-full bg-accent-amber"
              />
            ) : null}
            <BookOpen className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
            <span className="flex items-center gap-1">
              <span>Tài liệu</span>
              {readerUnitTag ? (
                <span
                  data-testid="mobile-nav-reader-badge"
                  className="rounded-[4px] border border-border-hairline bg-surface-subtle px-1 font-mono text-[9px] leading-[14px] tabular-nums text-text-secondary"
                >
                  {readerUnitTag}
                </span>
              ) : null}
            </span>
          </button>

          <button
            type="button"
            data-testid="mobile-nav-review"
            aria-current={activeTab === "review" ? "page" : undefined}
            onClick={() => setActiveTab("review")}
            className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium transition-colors ${
              activeTab === "review"
                ? "text-accent-amber-text"
                : "text-text-tertiary"
            }`}
          >
            {activeTab === "review" ? (
              <span
                aria-hidden="true"
                className="absolute top-0 right-4 left-4 h-[2px] rounded-full bg-accent-amber"
              />
            ) : null}
            <div className="relative flex items-center justify-center">
              <ClipboardCheck
                className="h-5 w-5"
                strokeWidth={1.7}
                aria-hidden="true"
              />
              {unreviewedCount > 0 ? (
                <span
                  data-testid="mobile-nav-review-badge"
                  className="absolute -top-1.5 -right-3.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-accent-amber px-1 font-mono text-[9.5px] font-semibold leading-[16px] tabular-nums text-text-on-accent"
                >
                  {unreviewedCount > 99 ? "99+" : unreviewedCount}
                </span>
              ) : null}
            </div>
            <span>Duyệt</span>
          </button>

          <button
            type="button"
            data-testid="mobile-nav-more"
            aria-current={activeTab === "more" ? "page" : undefined}
            onClick={() => setActiveTab("more")}
            className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium transition-colors ${
              activeTab === "more"
                ? "text-accent-amber-text"
                : "text-text-tertiary"
            }`}
          >
            {activeTab === "more" ? (
              <span
                aria-hidden="true"
                className="absolute top-0 right-4 left-4 h-[2px] rounded-full bg-accent-amber"
              />
            ) : null}
            <SlidersHorizontal
              className="h-5 w-5"
              strokeWidth={1.7}
              aria-hidden="true"
            />
            <span>Tiện ích</span>
          </button>
        </div>
      </nav>

      {/* 2-Detent Mobile Node Detail Sheet Overlay */}
      <MobileNodeDetailSheet
        key={`${detailNodeId ?? "none"}:${detailInitialEditing ? "edit" : "view"}`}
        nodeId={detailNodeId}
        detent={detailDetent}
        initialEditing={detailInitialEditing}
        onDetentChange={setDetailDetent}
        onClose={() => {
          setDetailNodeId(null);
          setDetailInitialEditing(false);
        }}
        onSelectNode={(nextNodeId, opts) => {
          selectNode(nextNodeId);
          setDetailNodeId(nextNodeId);
          setDetailInitialEditing(Boolean(opts?.openEditor));
        }}
        onOpenSource={(params) =>
          handleOpenSourceFromTab(
            activeTab === "review" ? "review" : "explore",
            params,
          )
        }
      />

      {/* Document Picker & Language Bottom Sheet */}
      {docPickerOpen ? (
        <div
          data-testid="mobile-doc-picker-backdrop"
          className="fixed inset-0 z-50 flex flex-col justify-end bg-[var(--dialog-backdrop)]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDocPickerOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Chọn tài liệu và ngôn ngữ bản đồ"
            data-testid="mobile-doc-picker-sheet"
            className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[18px] border-t border-border-default bg-surface-overlay shadow-[var(--shadow-overlay)]"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-4 py-3">
              <div>
                <h2 className="font-editorial text-[19px] font-medium text-text-primary">
                  Thư viện tài liệu
                </h2>
                <p className="font-mono text-[11px] tabular-nums text-text-tertiary">
                  {documents.length} tệp lưu cục bộ trên máy
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDocPickerOpen(false)}
                aria-label="Đóng danh sách tài liệu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-border-hairline bg-surface-elevated text-text-secondary"
              >
                <X className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>

            <div className="atlas-micro-scroll min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain touch-pan-y p-3.5 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {/* Instant Demo Entry */}
              <button
                type="button"
                data-testid="mobile-doc-picker-demo"
                onClick={() => {
                  setDocPickerOpen(false);
                  void loadInstantDemo();
                }}
                className={`flex min-h-[56px] w-full items-center gap-3 rounded-[14px] border px-3.5 py-2.5 text-left ${
                  isDemoMode
                    ? "border-border-accent bg-accent-amber-soft"
                    : "border-border-default bg-surface-card"
                }`}
              >
                <BookMarked
                  className="h-5 w-5 shrink-0 text-accent-amber"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[15px] font-medium text-text-primary">
                      Tài liệu mẫu · MindAtlas
                    </span>
                    {isDemoMode ? (
                      <Check
                        className="h-4 w-4 shrink-0 text-accent-amber-text"
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  <div className="text-[12.5px] text-text-tertiary">
                    6 slide có sẵn · mở tức thì, 0 lượt API
                  </div>
                </div>
              </button>

              {/* Saved Local Documents */}
              {documents.length > 0 ? (
                <ul className="space-y-2">
                  {documents.map((doc) => {
                    const isActive = !isDemoMode && activeDocument?.id === doc.id;
                    const isCross = doc.workspaceKind === "cross";
                    return (
                      <li
                        key={doc.id}
                        className={`flex items-center overflow-hidden rounded-[14px] border ${
                          isActive
                            ? "border-border-accent bg-accent-amber-soft"
                            : "border-border-hairline bg-surface-card"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setDocPickerOpen(false);
                            void selectDocument(doc.id);
                          }}
                          className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left"
                        >
                          {isCross ? (
                            <GitCompareArrows
                              className="h-5 w-5 shrink-0 text-accent-amber"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          ) : doc.format === "pptx" ? (
                            <Presentation
                              className="h-5 w-5 shrink-0 text-accent-sage"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="h-5 w-5 shrink-0 text-accent-sand"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14.5px] font-medium text-text-primary">
                              {isCross ? doc.title : doc.fileName}
                            </div>
                            <div className="font-mono text-[11px] tabular-nums text-text-tertiary">
                              {isCross
                                ? `${doc.sourceDocumentIds?.length ?? 2} nguồn · ${doc.unitCount} trang/slide`
                                : `${doc.unitCount} ${doc.format === "pdf" ? "trang" : "slide"} · ${formatByteSize(doc.byteSize)}`}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteDocument(doc.id)}
                          aria-label={`Xóa tài liệu ${doc.fileName}`}
                          className="inline-flex h-12 w-12 shrink-0 items-center justify-center text-text-tertiary active:text-status-danger"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {/* Atlas Output Language Selector */}
              <div className="flex items-center justify-between gap-3 rounded-[14px] border border-border-hairline bg-surface-base px-3.5 py-2.5">
                <label
                  htmlFor="mobile-language-select"
                  className="inline-flex items-center gap-2 text-[14px] font-medium text-text-secondary"
                >
                  <Globe className="h-4 w-4 text-text-tertiary" strokeWidth={1.6} aria-hidden="true" />
                  <span>Ngôn ngữ bản đồ</span>
                </label>
                <select
                  id="mobile-language-select"
                  value={atlasLanguage}
                  onChange={(e) =>
                    setAtlasLanguage(e.target.value as AtlasLanguage)
                  }
                  className="min-h-[44px] rounded-[10px] border border-border-default bg-surface-elevated px-3 text-[14px] text-text-primary"
                >
                  <option value="auto">Tự động theo tệp</option>
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {/* Hidden PDF / PPTX Upload Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void ingestFile(file);
          }
          e.target.value = "";
        }}
      />
    </div>
  );
}
