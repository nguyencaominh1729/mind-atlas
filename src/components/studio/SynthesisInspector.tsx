"use client";

import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Crosshair,
  Database,
  GitBranch,
  GitBranchPlus,
  HelpCircle,
  KeyRound,
  Layers,
  Play,
  Quote,
  RefreshCw,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnchorTestBenchPanel } from "@/components/studio/AnchorTestBenchPanel";
import { EdgeEvidencePanel } from "@/components/studio/EdgeEvidencePanel";
import { getCrossDocumentAccent } from "@/lib/ai/cross-atlas";
import { cleanExcerptBoundary } from "@/lib/ai/excerpt-quality";
import {
  getNodeVerificationSummary,
  REVIEW_ACTION_STATUSES,
  REVIEW_STATUS_META,
  summarizeGraphReviewStatus,
} from "@/lib/ai/verification";
import { useAtlasStore, type ReviewFilter } from "@/store/useAtlasStore";
import type {
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasNodeKind,
  DocumentFormat,
  NodeReviewStatus,
} from "@/types/atlas";

type InspectorTab = "synthesis" | "bench";
type KindFilter = "all" | AtlasNodeKind;

interface OrderedTreeItem {
  node: AtlasFlowNode;
  indentLevel: number;
  sectionOrder?: number;
}

const KIND_LABELS: Record<AtlasNodeKind, string> = {
  root: "TÀI LIỆU",
  section: "PHẦN",
  concept: "KHÁI NIỆM",
  evidence: "BẰNG CHỨNG",
  question: "CÂU HỎI",
};

const RELATION_META: Record<
  AtlasEdgeRelation,
  { label: string; className: string }
> = {
  hierarchy: {
    label: "PHÂN CẤP",
    className: "border-border-default text-text-tertiary",
  },
  supports: {
    label: "CỦNG CỐ",
    className: "border-accent-sage/50 bg-accent-sage/10 text-accent-sage",
  },
  contrasts: {
    label: "ĐỐI LẬP",
    className:
      "border-accent-terracotta/50 bg-accent-terracotta/10 text-accent-terracotta",
  },
  references: {
    label: "LIÊN QUAN",
    className: "border-border-accent bg-accent-amber-soft text-accent-amber-text",
  },
};

function formatCitationChip(format: DocumentFormat, unitIndex: number): string {
  if (format === "pptx") {
    return `sl. ${String(unitIndex).padStart(2, "0")}`;
  }
  return `p. ${unitIndex}`;
}

function formatUnitRangeChip(
  format: DocumentFormat,
  range: [number, number],
): string {
  const [start, end] = range;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `sl. ${a}` : `sl. ${a}–${b}`;
  }
  return start === end ? `p. ${start}` : `p. ${start}–${end}`;
}

function formatElapsedSeconds(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Orders flat `AtlasFlowNode[]` into deterministic parent -> child depth-first
 * hierarchy using `hierarchy` edges (with orphan fallback for mid-stream partials).
 */
function buildOrderedHierarchy(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): OrderedTreeItem[] {
  if (nodes.length === 0) return [];

  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, string[]>();
  const hasParent = new Set<string>();

  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    if (edge.source === edge.target) continue;

    // Prefer explicit hierarchy edges, but also link supports/contrasts/references children
    // under their parent if the target has no hierarchy parent yet
    if (edge.data?.relation === "hierarchy" || !hasParent.has(edge.target)) {
      if (edge.data?.relation === "hierarchy") {
        hasParent.add(edge.target);
      }
      const list = childrenByParent.get(edge.source) ?? [];
      if (!list.includes(edge.target)) {
        list.push(edge.target);
        childrenByParent.set(edge.source, list);
      }
    }
  }

  // Mark nodes targeted by non-hierarchy edges only if they aren't root
  const incomingParent = new Set<string>();
  for (const [, childIds] of childrenByParent.entries()) {
    for (const cid of childIds) {
      incomingParent.add(cid);
    }
  }

  const roots = nodes.filter(
    (n) => n.data.kind === "root" || !incomingParent.has(n.id),
  );
  const visited = new Set<string>();
  const ordered: OrderedTreeItem[] = [];
  let sectionCounter = 0;

  const visit = (id: string, level: number) => {
    if (visited.has(id)) return;
    const node = nodeById.get(id);
    if (!node) return;
    visited.add(id);

    const sectionOrder =
      node.data.kind === "section" ? ++sectionCounter : undefined;
    ordered.push({
      node,
      indentLevel: Math.min(level, 3),
      sectionOrder,
    });

    const children = childrenByParent.get(id) ?? [];
    for (const childId of children) {
      visit(childId, level + 1);
    }
  };

  for (const root of roots) {
    visit(root.id, root.data.kind === "root" ? 0 : Math.min(root.data.depth, 2));
  }

  // Append any remaining cyclic/orphan nodes in original arrival order
  for (const node of nodes) {
    if (!visited.has(node.id)) {
      visit(node.id, Math.min(node.data.depth, 3));
    }
  }

  return ordered;
}

interface SynthesisInspectorProps {
  embedded?: boolean;
}

export function SynthesisInspector({ embedded = false }: SynthesisInspectorProps = {}) {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const synthesisState = useAtlasStore((s) => s.synthesisState);
  const activeAnchor = useAtlasStore((s) => s.activeAnchor);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const atlasLanguage = useAtlasStore((s) => s.atlasLanguage);
  const hasByokKey = useAtlasStore((s) => s.hasByokKey);
  const freeTrialQuota = useAtlasStore((s) => s.freeTrialQuota);
  const reviewMode = useAtlasStore((s) => s.reviewMode);
  const reviewFilter = useAtlasStore((s) => s.reviewFilter);
  const duplicateWarningsByNodeId = useAtlasStore(
    (s) => s.duplicateWarningsByNodeId,
  );

  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const expandNode = useAtlasStore((s) => s.expandNode);
  const expandingNodeId = useAtlasStore((s) => s.expandingNodeId);
  const stopSynthesis = useAtlasStore((s) => s.stopSynthesis);
  const clearSynthesisError = useAtlasStore((s) => s.clearSynthesisError);
  const focusAnchor = useAtlasStore((s) => s.focusAnchor);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const selectNode = useAtlasStore((s) => s.selectNode);
  const selectEdge = useAtlasStore((s) => s.selectEdge);
  const setNodeReviewStatus = useAtlasStore((s) => s.setNodeReviewStatus);
  const toggleReviewMode = useAtlasStore((s) => s.toggleReviewMode);
  const setReviewFilter = useAtlasStore((s) => s.setReviewFilter);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);

  const [activeTab, setActiveTab] = useState<InspectorTab>("synthesis");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [liveTickMs, setLiveTickMs] = useState<number>(0);

  const tabSynthesisId = useId();
  const tabBenchId = useId();
  const synthesisTabRef = useRef<HTMLButtonElement | null>(null);
  const benchTabRef = useRef<HTMLButtonElement | null>(null);
  const nodeElementMapRef = useRef<Map<string, HTMLElement>>(new Map());

  const isStreaming = synthesisState.status === "streaming";

  // Live timer readout while AI NDJSON stream is active
  useEffect(() => {
    if (!isStreaming || !synthesisState.startedAt) return;
    const start = synthesisState.startedAt;
    const interval = window.setInterval(() => {
      setLiveTickMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(interval);
  }, [isStreaming, synthesisState.startedAt]);

  const displayedElapsedMs = isStreaming
    ? Math.max(liveTickMs, synthesisState.elapsedMs)
    : synthesisState.elapsedMs;

  const orderedItems = useMemo(
    () => buildOrderedHierarchy(graph?.nodes ?? [], graph?.edges ?? []),
    [graph],
  );

  const kindCounts = useMemo(() => {
    const counts: Record<AtlasNodeKind, number> = {
      root: 0,
      section: 0,
      concept: 0,
      evidence: 0,
      question: 0,
    };
    for (const item of orderedItems) {
      counts[item.node.data.kind] += 1;
    }
    return counts;
  }, [orderedItems]);

  const reviewStats = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    const base = summarizeGraphReviewStatus(nodes);
    return {
      ...base,
      potentialDuplicates: Object.keys(duplicateWarningsByNodeId).length,
    };
  }, [graph, duplicateWarningsByNodeId]);

  const visibleItems = useMemo(() => {
    return orderedItems.filter((item) => {
      if (kindFilter !== "all" && item.node.data.kind !== kindFilter) {
        return false;
      }
      if (reviewFilter !== "all") {
        const st = item.node.data.reviewStatus ?? "unreviewed";
        const hasDupWarn =
          Boolean(duplicateWarningsByNodeId[item.node.id]) && st !== "verified";
        if (reviewFilter === "unreviewed" && st !== "unreviewed") return false;
        if (reviewFilter === "verified" && st !== "verified") return false;
        if (
          reviewFilter === "needs_attention" &&
          st !== "needs_edit" &&
          st !== "unsupported" &&
          st !== "duplicate" &&
          !hasDupWarn
        ) {
          return false;
        }
      }
      return true;
    });
  }, [orderedItems, kindFilter, reviewFilter, duplicateWarningsByNodeId]);

  const semanticLinksBySource = useMemo(() => {
    const map = new Map<string, AtlasFlowEdge[]>();
    if (!graph) return map;
    for (const edge of graph.edges) {
      if (edge.data?.relation === "hierarchy") continue;
      const list = map.get(edge.source) ?? [];
      list.push(edge);
      map.set(edge.source, list);
    }
    return map;
  }, [graph]);

  const nodeTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of graph?.nodes ?? []) {
      map.set(node.id, node.data.title);
    }
    return map;
  }, [graph]);

  const groundedTotal = useMemo(() => {
    let total = 0;
    for (const node of graph?.nodes ?? []) {
      total += node.data.anchors.length;
    }
    return total;
  }, [graph]);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const nextTab: InspectorTab =
        event.key === "Home"
          ? "synthesis"
          : event.key === "End"
            ? "bench"
            : activeTab === "synthesis"
              ? "bench"
              : "synthesis";
      setActiveTab(nextTab);
      if (nextTab === "synthesis") {
        synthesisTabRef.current?.focus();
      } else {
        benchTabRef.current?.focus();
      }
    }
  };

  const scrollToNodeCard = (targetId: string) => {
    selectNode(targetId);
    const el = nodeElementMapRef.current.get(targetId);
    if (el) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    }
  };

  const format: DocumentFormat = activeDocument?.format ?? "pptx";
  const hasNodes = (graph?.nodes.length ?? 0) > 0;
  const languageBadge =
    atlasLanguage === "auto"
      ? `AUTO${activeDocument ? ` (${activeDocument.language.toUpperCase()})` : ""}`
      : atlasLanguage === "vi"
        ? "VI"
        : "EN";

  return (
    <section
      aria-label="Synthesis Inspector — Đường ống tổng hợp tri thức AI"
      className="atlas-dot-grid flex h-full min-w-0 flex-col overflow-hidden"
    >
      {/* Top 40px Inspector Header (omitted when embedded inside SplitWorkspace 3-tab shell) */}
      {!embedded ? (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3">
        <div
          role="tablist"
          aria-label="Chế độ bảng tổng hợp"
          onKeyDown={handleTabKeyDown}
          className="flex h-10 items-stretch gap-1"
        >
          <button
            ref={synthesisTabRef}
            id={tabSynthesisId}
            type="button"
            role="tab"
            aria-selected={activeTab === "synthesis"}
            tabIndex={activeTab === "synthesis" ? 0 : -1}
            onClick={() => setActiveTab("synthesis")}
            className={`studio-tab inline-flex items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors ${
              activeTab === "synthesis"
                ? "text-text-primary"
                : "text-text-tertiary hover:text-text-secondary"
            }`}
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Synthesis Inspector</span>
            {hasNodes ? (
              <span className="rounded-[4px] bg-surface-subtle px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-text-secondary">
                {graph?.nodes.length}
              </span>
            ) : null}
          </button>

          <button
            ref={benchTabRef}
            id={tabBenchId}
            type="button"
            role="tab"
            aria-selected={activeTab === "bench"}
            tabIndex={activeTab === "bench" ? 0 : -1}
            onClick={() => setActiveTab("bench")}
            className={`studio-tab inline-flex items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors ${
              activeTab === "bench"
                ? "text-text-primary"
                : "text-text-tertiary hover:text-text-secondary"
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Anchor Test Bench</span>
          </button>
        </div>

        {/* Live Synthesis Action Controls */}
        <div className="flex items-center gap-2 py-1.5">
          {isStreaming ? (
            <>
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-[6px] border border-status-streaming/50 bg-surface-elevated px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-secondary"
              >
                <span
                  className="h-2 w-2 rounded-full bg-status-streaming"
                  aria-hidden="true"
                />
                <span>
                  Streaming · {synthesisState.nodeCount} nút ·{" "}
                  {synthesisState.edgeCount} cạnh ·{" "}
                  {formatElapsedSeconds(displayedElapsedMs)}
                </span>
              </div>

              <button
                type="button"
                onClick={stopSynthesis}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-status-danger/60 bg-surface-elevated px-2.5 text-[12px] font-medium text-status-danger transition-colors hover:bg-status-danger/15"
              >
                <Square className="h-3 w-3 fill-current" strokeWidth={1.5} aria-hidden="true" />
                Stop
              </button>
            </>
          ) : (
            <>
              {synthesisState.status === "error" ? (
                <button
                  type="button"
                  disabled={!activeDocument || units.length === 0}
                  onClick={() => void generateAtlas({ mode: "initial" })}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Retry
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!activeDocument || units.length === 0}
                  onClick={() => void generateAtlas({ mode: "initial" })}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {hasNodes ? (
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  <span>{hasNodes ? "Generate Atlas" : "Generate Atlas"}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
      ) : null}

      {/* Tab Panel 1: Atlas Synthesis Stream & Hierarchical Tree */}
      <div
        role={embedded ? undefined : "tabpanel"}
        aria-labelledby={embedded ? undefined : tabSynthesisId}
        hidden={!embedded && activeTab !== "synthesis"}
        className="min-h-0 flex-1 overflow-hidden"
      >
        <div className="flex h-full flex-col overflow-hidden">
          {/* Sub-header Telemetry & Kind Filter Bar */}
          {activeDocument ? (
            <div className="shrink-0 space-y-2 border-b border-border-hairline bg-surface-base/95 px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] tabular-nums text-text-tertiary">
                  {isDemoMode ? (
                    <span className="inline-flex items-center gap-1 rounded-[4px] border border-border-accent bg-accent-amber-soft px-1.5 py-0.5 text-accent-amber-text">
                      <BookMarked className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      TÀI LIỆU MẪU
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-[4px] border border-border-hairline bg-surface-elevated px-1.5 py-0.5 text-status-success">
                      <Database className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      ĐÃ LƯU CỤC BỘ
                    </span>
                  )}

                  <span>{graph?.nodes.length ?? 0} THẺ</span>
                  <span>·</span>
                  <span>{graph?.edges.length ?? 0} LIÊN KẾT</span>
                  <span>·</span>
                  <span className="text-accent-amber-text">
                    {groundedTotal} TRÍCH DẪN
                  </span>
                  {hasNodes ? (
                    <>
                      <span>·</span>
                      <span
                        data-testid="inspector-review-counter"
                        className="text-status-success"
                      >
                        ĐÃ KIỂM CHỨNG: {reviewStats.verified} / {reviewStats.total} NÚT
                      </span>
                    </>
                  ) : null}
                  <span>·</span>
                  <span>NGÔN NGỮ {languageBadge}</span>
                  {displayedElapsedMs > 0 ? (
                    <>
                      <span>·</span>
                      <span>{formatElapsedSeconds(displayedElapsedMs)}</span>
                    </>
                  ) : null}
                </div>

                {!hasByokKey ? (
                  <button
                    type="button"
                    onClick={() => setByokModalOpen(true)}
                    className="inline-flex items-center gap-1 font-mono text-[10.5px] text-accent-amber-text underline-offset-4 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    {freeTrialQuota?.freeTrialEnabled
                      ? `Miễn phí: ${freeTrialQuota.remainingGenerate}/${freeTrialQuota.limitGenerate} · Nhập API Key`
                      : "Nhập API Key"}
                  </button>
                ) : null}
              </div>

              {/* Kind Filter Strip & Quick Review Filters */}
              {hasNodes ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ["all", "Tất cả", orderedItems.length],
                        ["root", "Tài liệu", kindCounts.root],
                        ["section", "Phần", kindCounts.section],
                        ["concept", "Khái niệm", kindCounts.concept],
                        ["evidence", "Bằng chứng", kindCounts.evidence],
                        ["question", "Câu hỏi", kindCounts.question],
                      ] as const
                    ).map(([key, label, count]) => {
                      const selected = kindFilter === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setKindFilter(key)}
                          className={`inline-flex h-6 items-center gap-1 rounded-[4px] border px-2 text-[11.5px] font-medium tabular-nums transition-colors ${
                            selected
                              ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                              : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-strong hover:text-text-primary"
                          }`}
                        >
                          <span>{label}</span>
                          <span className="opacity-75">{count}</span>
                        </button>
                      );
                    })}
                  </div>

                  {!reviewMode ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={toggleReviewMode}
                        className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-default bg-surface-elevated px-2 text-[11px] font-medium text-text-secondary transition-colors hover:border-border-accent hover:text-accent-amber-text"
                      >
                        <ClipboardCheck className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        Chế độ kiểm duyệt
                      </button>
                      {(
                        [
                          ["all", "Mọi trạng thái"],
                          ["unreviewed", "Chưa duyệt"],
                          ["needs_attention", "Cần xem lại"],
                          ["verified", "Chính xác"],
                        ] as ReadonlyArray<readonly [ReviewFilter, string]>
                      ).map(([fKey, fLabel]) => {
                        const isActive = reviewFilter === fKey;
                        return (
                          <button
                            key={fKey}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => setReviewFilter(fKey)}
                            className={`inline-flex h-6 items-center rounded-[4px] border px-2 text-[11px] font-medium transition-colors ${
                              isActive
                                ? "border-border-accent bg-accent-amber-soft text-accent-amber-text"
                                : "border-border-hairline bg-surface-base text-text-tertiary hover:border-border-default hover:text-text-primary"
                            }`}
                          >
                            {fLabel}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Friendly Actionable Error Banner */}
          {synthesisState.status === "error" && synthesisState.errorMessage ? (
            <div
              role="alert"
              className={`mx-4 mt-3 shrink-0 rounded-[8px] border bg-surface-overlay p-3.5 ${
                synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                  ? "border-border-accent"
                  : "border-status-danger/60"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                      ? "text-accent-amber"
                      : "text-status-danger"
                  }`}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] ${
                        synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                          ? "text-accent-amber"
                          : "text-status-danger"
                      }`}
                    >
                      {synthesisState.errorCode === "MISSING_API_KEY"
                        ? "Yêu cầu Gemini API Key (BYOK)"
                        : synthesisState.errorCode === "INVALID_API_KEY"
                          ? "API Key không hợp lệ (401/403)"
                          : synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                            ? "Đã hết lượt dùng thử hôm nay (429)"
                            : synthesisState.errorCode === "MODEL_NOT_FOUND"
                              ? "Không tìm thấy mô hình Gemini (404)"
                              : synthesisState.errorCode === "RATE_LIMITED"
                                ? "Quá giới hạn tần suất (429)"
                                : synthesisState.errorCode === "INVALID_REQUEST"
                                  ? "Yêu cầu / Schema không hợp lệ (400)"
                                  : "Lỗi tổng hợp AI"}
                    </span>
                    <button
                      type="button"
                      onClick={clearSynthesisError}
                      aria-label="Đóng thông báo lỗi tổng hợp"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-[12.5px] leading-[1.5] text-text-secondary">
                    {synthesisState.errorMessage}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {synthesisState.errorCode === "MISSING_API_KEY" ||
                    synthesisState.errorCode === "INVALID_API_KEY" ||
                    synthesisState.errorCode === "FREE_QUOTA_EXCEEDED" ? (
                      <button
                        type="button"
                        onClick={() => setByokModalOpen(true)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-accent-amber px-2.5 text-[12px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
                      >
                        <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                        {synthesisState.errorCode === "FREE_QUOTA_EXCEEDED"
                          ? "Nhập API Key (BYOK)"
                          : "Mở cài đặt API Key (BYOK)"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void generateAtlas({ mode: "initial" })}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-base px-2.5 text-[12px] font-medium text-text-primary transition-colors hover:border-border-strong hover:bg-surface-subtle"
                    >
                      <RotateCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      Thử lại
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Main Scrollable Synthesis Canvas / Tree */}
          <div className="studio-scroll min-h-0 flex-1 overflow-auto p-4">
            {!activeDocument ? (
              <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center text-center">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber">
                  ATLAS SYNTHESIS PIPELINE
                </span>
                <h2 className="mt-2 font-editorial text-[24px] font-medium leading-[1.3] tracking-[-0.02em] text-text-primary">
                  Sẵn sàng tổng hợp Bản đồ Tri thức
                </h2>
                <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
                  Mở Instant Demo (0 API call) để kiểm chứng ngay các nút tri thức và trích dẫn
                  chuẩn hóa 0..1, hoặc tải tệp PDF / PPTX từ trình đọc bên trái.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void loadInstantDemo()}
                    className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-accent-amber px-4 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
                  >
                    <BookMarked className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    Mở Instant Demo (0 API call)
                  </button>
                  <button
                    type="button"
                    onClick={() => setByokModalOpen(true)}
                    className="inline-flex h-9 items-center gap-2 rounded-[6px] border border-border-default bg-surface-elevated px-3.5 text-[13px] font-medium text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary"
                  >
                    <KeyRound className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    Cài đặt API Key (BYOK)
                  </button>
                </div>
              </div>
            ) : visibleItems.length === 0 && !isStreaming ? (
              <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center text-center">
                <div className="w-full rounded-[8px] border border-border-default bg-surface-elevated p-6 text-left">
                  <div className="flex items-center justify-between border-b border-border-hairline pb-3">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber">
                      READY TO SYNTHESIZE
                    </span>
                    <span className="font-mono text-[10.5px] tabular-nums text-text-tertiary">
                      {units.length} {format === "pdf" ? "trang" : "slide"} · {languageBadge}
                    </span>
                  </div>
                  <h2 className="mt-3 font-editorial text-[21px] font-medium leading-[1.3] text-text-primary">
                    {activeDocument.title}
                  </h2>
                  <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
                    Tài liệu đã được trích xuất 100% cục bộ. Bấm{" "}
                    <strong className="font-medium text-text-primary">Generate Atlas</strong> để
                    stream cây tri thức phân cấp qua{" "}
                    <code className="font-mono text-[11.5px] text-text-primary">
                      gemini-3.5-flash-lite
                    </code>{" "}
                    và tự động gắn trích dẫn tọa độ{" "}
                    <span className="font-mono text-[11.5px] text-accent-amber">0..1</span>.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void generateAtlas({ mode: "initial" })}
                      className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-accent-amber px-4 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
                      Generate Atlas
                    </button>
                    {!hasByokKey ? (
                      <button
                        type="button"
                        onClick={() => setByokModalOpen(true)}
                        className="inline-flex h-9 items-center gap-2 rounded-[6px] border border-border-default bg-surface-base px-3.5 text-[12.5px] font-medium text-text-secondary transition-colors hover:border-border-accent hover:text-text-primary"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
                        Nhập Gemini API Key
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-3 pb-8">
                {/* Inline Cross-Atlas 2-Way Evidence Comparison when a semantic edge is selected */}
                <EdgeEvidencePanel embedded />

                {/* Streaming skeleton header when first chunk is still in flight */}
                {isStreaming && visibleItems.length === 0 ? (
                  <div className="studio-streaming-card rounded-[8px] border border-status-streaming bg-surface-elevated p-4">
                    <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-status-streaming">
                      <span className="h-2 w-2 rounded-full bg-status-streaming" />
                      Đang khởi tạo luồng NDJSON từ gemini-3.5-flash-lite…
                    </div>
                    <p className="mt-1.5 text-[12.5px] text-text-tertiary">
                      Các nút tri thức sẽ xuất hiện ngay khi hoàn tất nút đầu tiên và tự động
                      căn chỉnh trích dẫn 0..1 trên máy bạn.
                    </p>
                  </div>
                ) : null}

                {visibleItems.map(({ node, indentLevel, sectionOrder }) => {
                  const { data } = node;
                  const isSelected = selectedNodeId === node.id;
                  const isNodeStreaming = data.status === "streaming";
                  const semanticEdges = semanticLinksBySource.get(node.id) ?? [];
                  const verification = getNodeVerificationSummary(data);
                  const matchPercent =
                    verification.matchScore !== null
                      ? Math.round(verification.matchScore * 100)
                      : null;
                  const reviewStatus: NodeReviewStatus =
                    data.reviewStatus ?? "unreviewed";
                  const reviewMeta = REVIEW_STATUS_META[reviewStatus];
                  const dupWarn = duplicateWarningsByNodeId[node.id];
                  const showDupWarn =
                    Boolean(dupWarn) && reviewStatus !== "verified";
                  const rawExcerpt =
                    data.verbatimExcerpt ||
                    verification.primaryAnchor?.quote ||
                    "";
                  const cleanedExcerpt = rawExcerpt
                    ? cleanExcerptBoundary(rawExcerpt, 280)
                    : "";
                  const unitRangeChip = formatUnitRangeChip(
                    format,
                    data.unitRange,
                  );

                  // Kind-specific visual signature locked in docs/DESIGN.md §2.5
                  const kindFrameClass =
                    data.kind === "root"
                      ? "border-l-2 border-l-accent-amber"
                      : data.kind === "section"
                        ? "border-t-2 border-t-accent-stone"
                        : data.kind === "question"
                          ? "border-l-2 border-l-accent-terracotta"
                          : "";

                  return (
                    <motion.article
                      key={node.id}
                      ref={(el) => {
                        if (el) {
                          nodeElementMapRef.current.set(node.id, el);
                        } else {
                          nodeElementMapRef.current.delete(node.id);
                        }
                      }}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                      style={{
                        marginLeft:
                          kindFilter === "all" ? `${indentLevel * 18}px` : "0px",
                      }}
                      onClick={() => selectNode(node.id)}
                      className={`rounded-[8px] border bg-surface-elevated p-3.5 transition-colors duration-100 ${kindFrameClass} ${
                        isNodeStreaming
                          ? "studio-streaming-card border-status-streaming"
                          : isSelected
                            ? "border-border-accent bg-surface-overlay"
                            : "border-border-hairline hover:border-border-default"
                      }`}
                    >
                      {/* Top Eyebrow Row: Kind Signature + Citation Chips */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {data.kind === "section" && sectionOrder !== undefined ? (
                            <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accent-stone tabular-nums">
                              § {String(sectionOrder).padStart(2, "0")}
                            </span>
                          ) : null}

                          <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-border-hairline bg-surface-base px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-secondary">
                            {data.kind === "root" ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-accent-amber"
                                aria-hidden="true"
                              />
                            ) : data.kind === "section" ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-accent-stone"
                                aria-hidden="true"
                              />
                            ) : data.kind === "concept" ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-accent-sand"
                                aria-hidden="true"
                              />
                            ) : data.kind === "evidence" ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-accent-sage"
                                aria-hidden="true"
                              />
                            ) : (
                              <HelpCircle
                                className="h-2.5 w-2.5 text-accent-terracotta"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            )}
                            {KIND_LABELS[data.kind]}
                          </span>

                          {data.descendantCount > 0 ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] tabular-nums text-text-tertiary">
                              <GitBranch className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                              {data.descendantCount}
                            </span>
                          ) : null}

                          {isNodeStreaming ? (
                            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-status-streaming">
                              streaming…
                            </span>
                          ) : null}
                        </div>

                        {/* Archival Amber Grounded Citation Chips */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {data.anchors.length > 0 ? (
                            data.anchors.map((anchor) => {
                              const isAnchorActive = activeAnchor?.id === anchor.id;
                              const isCross =
                                activeDocument?.workspaceKind === "cross";
                              const docIdx =
                                isCross && anchor.documentId
                                  ? crossSourceDocuments.findIndex(
                                      (d) => d.id === anchor.documentId,
                                    )
                                  : -1;
                              const accent =
                                docIdx >= 0
                                  ? getCrossDocumentAccent(docIdx)
                                  : null;
                              const unitText =
                                anchor.unitKind === "pptx-slide"
                                  ? `sl. ${String(anchor.unitIndex).padStart(2, "0")}`
                                  : `p. ${String(anchor.unitIndex).padStart(2, "0")}`;
                              const chipText = accent
                                ? `${accent.shortTag} · ${unitText}`
                                : formatCitationChip(format, anchor.unitIndex);
                              return (
                                <button
                                  key={anchor.id}
                                  type="button"
                                  data-citation-chip={anchor.id}
                                  data-unit-index={anchor.unitIndex}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    selectNode(node.id);
                                    focusAnchor(anchor);
                                  }}
                                  title={`Mở đoạn gốc · ${anchor.documentTitle ? `${anchor.documentTitle} · ${unitText}` : chipText}`}
                                  className={`inline-flex h-6 items-center gap-1 rounded-[4px] border px-2 font-mono text-[11px] font-medium tabular-nums transition-colors duration-100 ${
                                    isAnchorActive
                                      ? "border-accent-amber bg-accent-amber text-text-on-accent"
                                      : "border-border-accent bg-accent-amber-soft text-accent-amber-text hover:bg-accent-amber hover:text-text-on-accent"
                                  }`}
                                >
                                  {accent ? (
                                    <span
                                      className="h-2 w-2 shrink-0 rounded-full border border-surface-base/40"
                                      style={{ backgroundColor: accent.hex }}
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Crosshair
                                      className="h-3 w-3"
                                      strokeWidth={1.5}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>{chipText}</span>
                                  <span className="text-[9.5px] opacity-80">
                                    {Math.round(anchor.confidence * 100)}%
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                selectNode(node.id);
                                jumpToUnit(data.unitRange[0]);
                              }}
                              className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-2 font-mono text-[11px] tabular-nums text-text-secondary transition-colors hover:border-border-accent hover:text-accent-amber"
                            >
                              {formatUnitRangeChip(format, data.unitRange)}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Node Title */}
                      <h3
                        className={`mt-2 tracking-[-0.015em] text-text-primary ${
                          data.kind === "root"
                            ? "font-editorial text-[21px] font-medium leading-[1.3]"
                            : data.kind === "section"
                              ? "text-[15.5px] font-semibold leading-[1.35]"
                              : "text-[14px] font-semibold leading-[1.4]"
                        }`}
                      >
                        {data.title}
                      </h3>

                      {/* Node Summary (1.55 line-height for crisp Vietnamese diacritics) */}
                      {data.summary ? (
                        <p className="mt-1.5 text-[13px] leading-[1.55] text-text-secondary">
                          {data.summary}
                        </p>
                      ) : null}

                      {/* Question subtle dashed divider per docs/DESIGN.md §2.5 */}
                      {data.kind === "question" ? (
                        <div className="my-2.5 border-t border-dashed border-accent-terracotta/40" />
                      ) : null}

                      {/* Bullet Key Points */}
                      {data.keyPoints.length > 0 ? (
                        <ul className="mt-2.5 space-y-1 pl-4 text-[12.5px] leading-[1.5] text-text-secondary list-disc marker:text-text-tertiary">
                          {data.keyPoints.map((point, idx) => (
                            <li key={idx}>{point}</li>
                          ))}
                        </ul>
                      ) : null}

                      {/* Dedicated Bằng chứng nguồn block (Verification Tier + Excerpt + Mở đoạn gốc) */}
                      <div
                        data-testid="inspector-source-evidence"
                        className="mt-3 rounded-[6px] border border-border-hairline bg-surface-base/90 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.07em] text-text-tertiary">
                              Bằng chứng nguồn
                            </span>
                            <span
                              data-testid="inspector-verification-badge"
                              title={verification.meta.description}
                              className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${verification.meta.badgeClass}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${verification.meta.dotClass}`}
                                aria-hidden="true"
                              />
                              <span>{verification.displayLabel}</span>
                              {matchPercent !== null ? (
                                <span className="tabular-nums opacity-85">
                                  {matchPercent}%
                                </span>
                              ) : null}
                            </span>

                            {verification.isWideRange ? (
                              <span className="inline-flex items-center rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary">
                                Cấp trang / Phạm vi · {unitRangeChip}
                              </span>
                            ) : null}

                            {showDupWarn ? (
                              <span
                                data-testid="inspector-duplicate-warning"
                                title={`Trùng lặp tiềm năng với: ${dupWarn?.matchedTitles.join(", ")}`}
                                className="inline-flex items-center gap-1 rounded-[4px] border border-accent-terracotta/55 bg-accent-terracotta/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-terracotta"
                              >
                                <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                                Trùng lặp tiềm năng
                              </span>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            data-testid="inspector-open-source-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectNode(node.id);
                              if (verification.primaryAnchor) {
                                focusAnchor(verification.primaryAnchor);
                              } else {
                                jumpToUnit(data.unitRange[0]);
                              }
                            }}
                            className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-accent bg-accent-amber-soft px-2 font-mono text-[10.5px] font-medium text-accent-amber-text transition-colors hover:bg-accent-amber hover:text-text-on-accent"
                          >
                            {verification.primaryAnchor ? (
                              <Crosshair className="h-3 w-3 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                            ) : (
                              <BookOpen className="h-3 w-3 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                            )}
                            <span>Mở đoạn gốc</span>
                          </button>
                        </div>

                        {cleanedExcerpt ? (
                          <blockquote
                            className={`mt-2 border-l-2 pl-3 font-editorial text-[13.5px] italic leading-[1.6] text-text-primary ${
                              data.kind === "evidence"
                                ? "border-accent-sage"
                                : "border-accent-amber/60"
                            }`}
                          >
                            <span className="inline-flex items-start gap-1.5">
                              <Quote
                                className="mt-1 h-3 w-3 shrink-0 text-text-tertiary"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                              <span>“{cleanedExcerpt}”</span>
                            </span>
                          </blockquote>
                        ) : (
                          <p className="mt-1.5 text-[12px] leading-[1.5] text-text-tertiary">
                            {verification.tier === "inferred"
                              ? "Nút tổng hợp khái niệm từ nhiều ý trong tài liệu, không gắn trích dẫn nguyên văn đơn lẻ."
                              : "Chưa định vị được đoạn văn bản khớp trực tiếp — bấm Mở đoạn gốc để rà soát trang nguồn."}
                          </p>
                        )}
                      </div>

                      {/* 1-Tap Review Mode Quick Bar */}
                      <div
                        data-testid="inspector-review-actions"
                        role="group"
                        aria-label={`Kiểm duyệt thẻ "${data.title}"`}
                        className="mt-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.06em] text-text-tertiary">
                            Kiểm duyệt:
                          </span>
                          {REVIEW_ACTION_STATUSES.map((stOpt) => {
                            const stMeta = REVIEW_STATUS_META[stOpt];
                            const isCurrent = reviewStatus === stOpt;
                            return (
                              <button
                                key={stOpt}
                                type="button"
                                data-testid={`inspector-review-${node.id}-${stOpt}`}
                                aria-pressed={isCurrent}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNodeReviewStatus(
                                    node.id,
                                    isCurrent ? "unreviewed" : stOpt,
                                  );
                                }}
                                className={`inline-flex h-6 items-center rounded-[4px] border px-2 text-[11px] font-medium transition-colors ${
                                  isCurrent
                                    ? stMeta.activeButtonClass
                                    : "border-border-hairline bg-surface-base text-text-secondary hover:border-border-default hover:text-text-primary"
                                }`}
                              >
                                {stMeta.label}
                              </button>
                            );
                          })}
                        </div>

                        {reviewStatus !== "unreviewed" ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${reviewMeta.badgeClass}`}
                          >
                            {reviewMeta.label}
                          </span>
                        ) : null}
                      </div>

                      {/* Footer: Tags + Cross-links + Expand + Verified Anchor Status */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {data.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[4px] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary"
                            >
                              #{tag}
                            </span>
                          ))}

                          {semanticEdges.map((edge) => {
                            const relation = edge.data?.relation ?? "references";
                            const meta = RELATION_META[relation];
                            const targetTitle =
                              nodeTitleById.get(edge.target) ?? edge.target;
                            const isCrossWorkspace =
                              activeDocument?.workspaceKind === "cross";
                            return (
                              <button
                                key={edge.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isCrossWorkspace) {
                                    selectEdge(edge.id);
                                  } else {
                                    scrollToNodeCard(edge.target);
                                  }
                                }}
                                title={
                                  isCrossWorkspace
                                    ? "Bấm để mở khung Đối chiếu 2 nguồn cho cạnh liên kết này"
                                    : `Đi tới nút "${targetTitle}"`
                                }
                                className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] transition-opacity hover:opacity-90 ${meta.className}`}
                              >
                                <span>{edge.data?.label ?? meta.label}</span>
                                <ArrowUpRight
                                  className="h-2.5 w-2.5"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                                <span className="max-w-[140px] truncate font-sans text-[10.5px] normal-case">
                                  {targetTitle}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={(e) => {
                              e.stopPropagation();
                              void expandNode(node.id);
                            }}
                            aria-label={`Đào sâu nút "${data.title}"`}
                            className="inline-flex min-h-[24px] items-center gap-1 rounded-[4px] border border-border-default bg-surface-base px-2 py-0.5 font-mono text-[10px] font-medium text-text-secondary transition-colors hover:border-border-accent hover:text-accent-amber disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <GitBranchPlus
                              className="h-3 w-3"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                            <span>
                              {expandingNodeId === node.id
                                ? "Đang đào sâu…"
                                : "Đào sâu"}
                            </span>
                          </button>

                          {data.anchors.length > 0 ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-status-success">
                              <CheckCircle2
                                className="h-3 w-3"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                              Grounded 0..1
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tab Panel 2: Compact Anchor Test Bench (standalone mode only) */}
      {!embedded ? (
        <div
          role="tabpanel"
          aria-labelledby={tabBenchId}
          hidden={activeTab !== "bench"}
          className="studio-scroll min-h-0 flex-1 overflow-auto"
        >
          <AnchorTestBenchPanel />
        </div>
      ) : null}
    </section>
  );
}
