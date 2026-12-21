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
  const [isReaderCollapsed, setIsReaderCollapsed] = useState(false);
  const isMobileViewport = useIsMobileViewport();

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
          className="pointer-events-none fixed right-3 bottom-[72px] left-3 z-50 sm:right-4 sm:bottom-16 sm:left-auto sm:max-w-md"
        >
          {notice ? (
            <div
              className={`pointer-events-auto flex items-start gap-2.5 rounded-[8px] border px-3.5 py-2.5 text-[13px] leading-[1.45] shadow-[var(--shadow-overlay)] ${
                notice.kind === "error"
                  ? "border-status-danger/60 bg-surface-overlay text-text-primary"
                  : notice.kind === "warning"
                    ? "border-border-accent bg-surface-overlay text-text-primary"
                    : notice.kind === "success"
                      ? "border-status-success/50 bg-surface-overlay text-text-primary"
                      : "border-border-default bg-surface-overlay text-text-primary"
              }`}
            >
              {notice.kind === "error" ? (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-danger"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              ) : notice.kind === "success" ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-success"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              ) : (
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-accent-amber"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="text-text-secondary">{notice.message}</span>
                {notice.action?.type === "open-byok" ? (
                  <div>
                    <button
                      type="button"
                      data-testid="notice-open-byok-btn"
                      onClick={() => {
                        clearNotice();
                        setByokModalOpen(true);
                      }}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[11.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
                    >
                      <KeyRound
                        className="h-3.5 w-3.5"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      {notice.action.label}
                    </button>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={clearNotice}
                aria-label="Đóng thông báo"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </MotionConfig>
  );
}
