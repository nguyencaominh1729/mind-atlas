"use client";

import { MotionConfig } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, KeyRound, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { MobileStudioShell } from "@/components/mobile/MobileStudioShell";
import { ByokSettingsModal } from "@/components/studio/ByokSettingsModal";
import { CommandPalette } from "@/components/studio/CommandPalette";
import { CrossAtlasModal } from "@/components/studio/CrossAtlasModal";
import {
  OnboardingBanner,
  OnboardingGuide,
} from "@/components/studio/OnboardingGuide";
import { SplitWorkspace } from "@/components/studio/SplitWorkspace";
import { TopBar } from "@/components/studio/TopBar";
import {
  getNoticeAutoDismissMs,
  type StudioNoticeKind,
} from "@/lib/ui/toast";
import { isStudioTheme, THEME_STORAGE_KEY } from "@/lib/ui/theme";
import { useIsMobileViewport } from "@/lib/ui/use-mobile-viewport";
import { useAtlasStore } from "@/store/useAtlasStore";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    Boolean(target.closest("[contenteditable=''], [contenteditable='true']"))
  );
}

function isUndoRedoBlocked(target: EventTarget | null): boolean {
  if (document.querySelector("dialog[open]")) return true;
  if (isEditableTarget(target) || isEditableTarget(document.activeElement)) {
    return true;
  }
  if (target instanceof HTMLElement && target.closest("dialog")) return true;
  if (
    document.activeElement instanceof HTMLElement &&
    document.activeElement.closest("dialog")
  ) {
    return true;
  }
  return false;
}

export default function MindAtlasStudio() {
  const hydrateWorkspace = useAtlasStore((s) => s.hydrateWorkspace);
  const clearActiveAnchor = useAtlasStore((s) => s.clearActiveAnchor);
  const setCommandPaletteOpen = useAtlasStore((s) => s.setCommandPaletteOpen);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const setTheme = useAtlasStore((s) => s.setTheme);
  const setCompactActivePane = useAtlasStore((s) => s.setCompactActivePane);
  const setEditingNodeId = useAtlasStore((s) => s.setEditingNodeId);
  const selectEdge = useAtlasStore((s) => s.selectEdge);
  const undoGraph = useAtlasStore((s) => s.undoGraph);
  const redoGraph = useAtlasStore((s) => s.redoGraph);
  const importWorkspaceJson = useAtlasStore((s) => s.importWorkspaceJson);
  const notice = useAtlasStore((s) => s.notice);
  const clearNotice = useAtlasStore((s) => s.clearNotice);
  const readerCommand = useAtlasStore((s) => s.readerCommand);

  const readerPanelRef = usePanelRef();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const lastExpandedCommandNonceRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);
  const noticeStartedAtRef = useRef<number>(0);
  const noticeRemainingMsRef = useRef<number>(0);
  const noticeHoveredRef = useRef<boolean>(false);
  const [isReaderCollapsed, setIsReaderCollapsed] = useState(false);
  const isMobileViewport = useIsMobileViewport();

  const stopNoticeTimer = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  }, []);

  const startNoticeTimer = useCallback(
    (noticeId: number, delayMs: number) => {
      stopNoticeTimer();
      noticeRemainingMsRef.current = delayMs;
      noticeStartedAtRef.current = Date.now();
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        clearNotice(noticeId);
      }, delayMs);
    },
    [clearNotice, stopNoticeTimer],
  );

  // Ultra-snappy auto-dismiss: 1100ms for info/success, 2500ms for warning/error
  useEffect(() => {
    stopNoticeTimer();
    if (!notice) {
      noticeHoveredRef.current = false;
      noticeRemainingMsRef.current = 0;
      return;
    }

    const durationMs = getNoticeAutoDismissMs(notice.kind);
    noticeRemainingMsRef.current = durationMs;

    if (!noticeHoveredRef.current || isMobileViewport) {
      startNoticeTimer(notice.id, durationMs);
    }

    return () => {
      stopNoticeTimer();
    };
  }, [notice, isMobileViewport, startNoticeTimer, stopNoticeTimer]);

  const handleNoticeMouseEnter = useCallback(() => {
    if (isMobileViewport || !notice) return;
    noticeHoveredRef.current = true;
    if (noticeTimerRef.current !== null) {
      const elapsed = Date.now() - noticeStartedAtRef.current;
      noticeRemainingMsRef.current = Math.max(
        0,
        noticeRemainingMsRef.current - elapsed,
      );
      stopNoticeTimer();
    }
  }, [isMobileViewport, notice, stopNoticeTimer]);

  const handleNoticeMouseLeave = useCallback(() => {
    if (isMobileViewport || !notice) return;
    noticeHoveredRef.current = false;
    const remaining = noticeRemainingMsRef.current;
    if (remaining <= 0) {
      clearNotice(notice.id);
      return;
    }
    startNoticeTimer(notice.id, remaining);
  }, [isMobileViewport, notice, clearNotice, startNoticeTimer]);

  // Auto-expand collapsed desktop reader panel when a reader command is triggered (e.g. from Ctrl+K)
  useEffect(() => {
    if (!readerCommand) return;
    if (readerCommand.nonce === lastExpandedCommandNonceRef.current) return;
    lastExpandedCommandNonceRef.current = readerCommand.nonce;

    const panel = readerPanelRef.current;
    if (panel && panel.isCollapsed()) {
      panel.expand();
      window.requestAnimationFrame(() => {
        setIsReaderCollapsed(false);
      });
    }
  }, [readerCommand, readerPanelRef]);

  // Restore last active document & units from IndexedDB on initial mount / F5
  useEffect(() => {
    void hydrateWorkspace();
  }, [hydrateWorkspace]);

  // Sync light/dark theme changes across tabs via storage events (Modern Web Guidance)
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      if (isStudioTheme(event.newValue)) {
        setTheme(event.newValue);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [setTheme]);

  const toggleReaderPane = useCallback(() => {
    const panel = readerPanelRef.current;
    if (!panel) {
      // Compact viewport (< 1024px): toggle between Tài liệu gốc & Bản đồ tri thức
      const current = useAtlasStore.getState().compactActivePane;
      setCompactActivePane(current === "reader" ? "atlas" : "reader");
      return;
    }
    if (panel.isCollapsed()) {
      panel.expand();
      setIsReaderCollapsed(false);
    } else {
      panel.collapse();
      setIsReaderCollapsed(true);
    }
  }, [readerPanelRef, setCompactActivePane]);

  const triggerImportJson = useCallback(() => {
    importInputRef.current?.click();
  }, []);

  // Studio keyboard shortcuts per docs/DESIGN.md Section 6.3
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const state = useAtlasStore.getState();
        if (state.byokModalOpen) {
          setByokModalOpen(false);
        }
        if (state.crossAtlasModalOpen) {
          setCrossAtlasModalOpen(false);
        }
        if (state.onboardingModalOpen) {
          setOnboardingModalOpen(false);
        }
        setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      // Global Undo (Ctrl+Z / Cmd+Z) & Redo (Ctrl+Shift+Z / Ctrl+Y / Cmd+Shift+Z)
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const lowerKey = event.key.toLowerCase();
        if (lowerKey === "z" && !event.shiftKey) {
          if (isUndoRedoBlocked(event.target)) return;
          const state = useAtlasStore.getState();
          if (state.graph) {
            event.preventDefault();
            undoGraph();
          }
          return;
        }
        if (
          (lowerKey === "z" && event.shiftKey) ||
          (lowerKey === "y" && !event.shiftKey)
        ) {
          if (isUndoRedoBlocked(event.target)) return;
          const state = useAtlasStore.getState();
          if (state.graph) {
            event.preventDefault();
            redoGraph();
          }
          return;
        }
      }

      if (event.key === "[" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (isEditableTarget(event.target)) return;
        if (document.querySelector("dialog[open]")) return;
        event.preventDefault();
        toggleReaderPane();
        return;
      }
      if (event.key === "Escape") {
        if (document.querySelector("dialog[open]")) return;
        const state = useAtlasStore.getState();
        if (state.editingNodeId) {
          setEditingNodeId(null);
          return;
        }
        if (state.selectedEdgeId) {
          selectEdge(null);
          return;
        }
        clearActiveAnchor();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    toggleReaderPane,
    clearActiveAnchor,
    setCommandPaletteOpen,
    setByokModalOpen,
    setCrossAtlasModalOpen,
    setOnboardingModalOpen,
    setEditingNodeId,
    selectEdge,
    undoGraph,
    redoGraph,
  ]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-surface-void text-text-primary">
        {isMobileViewport ? (
          <MobileStudioShell onTriggerImport={triggerImportJson} />
        ) : (
          <>
            <TopBar
              isReaderCollapsed={isReaderCollapsed}
              onToggleReader={toggleReaderPane}
              onTriggerImport={triggerImportJson}
            />

            <OnboardingBanner />

            <SplitWorkspace
              readerPanelRef={readerPanelRef}
              onReaderCollapsedChange={setIsReaderCollapsed}
            />
          </>
        )}

        <ByokSettingsModal />
        <CrossAtlasModal />
        <OnboardingGuide />
        <CommandPalette
          onToggleReader={toggleReaderPane}
          onTriggerImport={triggerImportJson}
        />

        {/* Shared hidden input for `.mindatlas.json` backup import */}
        <input
          ref={importInputRef}
          id="studio-import-json-input"
          data-testid="import-json-input"
          type="file"
          accept=".json,.mindatlas.json,application/json"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void importWorkspaceJson(file);
            }
            e.target.value = "";
          }}
        />

        {/* Centralized polite live region for parse/storage feedback */}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed right-3 bottom-[72px] left-3 z-50 flex justify-center sm:right-4 sm:bottom-16 sm:left-auto sm:justify-end"
        >
          {notice ? (() => {
            const kind: StudioNoticeKind = notice.kind;
            const isAlert = kind === "error" || kind === "warning";
            const hasAction = Boolean(notice.action);
            return (
              <div
                key={notice.id}
                data-testid="studio-toast"
                data-notice-kind={kind}
                onMouseEnter={handleNoticeMouseEnter}
                onMouseLeave={handleNoticeMouseLeave}
                className={`pointer-events-auto flex w-fit max-w-sm items-center gap-2 border py-1.5 px-3 text-xs leading-snug shadow-[var(--shadow-overlay)] sm:text-[13px] ${
                  isAlert || hasAction ? "rounded-[14px]" : "rounded-full"
                } ${
                  kind === "error"
                    ? "border-status-danger/60 bg-surface-overlay text-text-primary"
                    : kind === "warning"
                      ? "border-border-accent bg-surface-overlay text-text-primary"
                      : kind === "success"
                        ? "border-status-success/50 bg-surface-overlay text-text-primary"
                        : "border-border-default bg-surface-overlay text-text-primary"
                }`}
              >
                {kind === "error" ? (
                  <AlertCircle
                    className="h-3.5 w-3.5 shrink-0 text-status-danger"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                ) : kind === "success" ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-status-success"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                ) : (
                  <Info
                    className="h-3.5 w-3.5 shrink-0 text-accent-amber"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                )}
                <span
                  className={
                    isAlert || hasAction
                      ? "min-w-0 flex-1 text-text-secondary"
                      : "min-w-0 truncate text-text-secondary"
                  }
                >
                  {notice.message}
                </span>
                {notice.action?.type === "open-byok" ? (
                  <button
                    type="button"
                    data-testid="notice-open-byok-btn"
                    onClick={() => {
                      clearNotice();
                      setByokModalOpen(true);
                    }}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-accent-amber px-2 text-[11px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
                  >
                    <KeyRound
                      className="h-3 w-3"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    {notice.action.label}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => clearNotice()}
                  aria-label="Đóng thông báo"
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
                >
                  <X className="h-3 w-3" strokeWidth={1.7} aria-hidden="true" />
                </button>
              </div>
            );
          })() : null}
        </div>
      </div>
    </MotionConfig>
  );
}
