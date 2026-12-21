"use client";

import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Crosshair,
  GitCompareArrows,
  Quote,
  X,
} from "lucide-react";
import { useMemo } from "react";
import {
  buildCrossEdgeEvidenceComparison,
  VERIFICATION_TIER_META,
  type CrossEdgeEvidenceSide,
} from "@/lib/ai/verification";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasEdgeRelation } from "@/types/atlas";

interface EdgeEvidencePanelProps {
  embedded?: boolean;
}

const RELATION_PILL_CLASS: Record<
  Exclude<AtlasEdgeRelation, "hierarchy">,
  string
> = {
  supports:
    "border-accent-sage/60 bg-accent-sage/10 text-accent-sage",
  contrasts:
    "border-accent-terracotta/60 bg-accent-terracotta/10 text-accent-terracotta",
  references:
    "border-border-accent bg-accent-amber-soft text-accent-amber-text",
};

function EvidenceSideCard({
  label,
  side,
  testIdPrefix,
  onOpenSource,
  onFocusNode,
}: {
  label: string;
  side: CrossEdgeEvidenceSide;
  testIdPrefix: "a" | "b";
  onOpenSource: () => void;
  onFocusNode: () => void;
}) {
  const tierMeta = VERIFICATION_TIER_META[side.verificationTier];
  const scorePct =
    side.matchScore !== null ? Math.round(side.matchScore * 100) : null;

  return (
    <div
      data-testid={`edge-evidence-side-${testIdPrefix}`}
      className="flex min-w-0 flex-col justify-between gap-2.5 p-3.5"
    >
      <div className="space-y-2">
        {/* Source Header: Nguồn A/B + Doc tag + filename + unit chip */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">
              {label}
            </span>
            {side.docShortTag ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-primary">
                {side.accentHex ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: side.accentHex }}
                    aria-hidden="true"
                  />
                ) : null}
                {side.docShortTag}
              </span>
            ) : null}
            <span
              title={side.documentTitle}
              className="truncate text-[12px] font-medium text-text-primary"
            >
              {side.documentTitle}
            </span>
          </div>

          <span className="shrink-0 rounded-[4px] border border-border-hairline bg-surface-base px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-text-secondary">
            {side.isWideRange ? `Phạm vi ${side.unitLabel}` : side.unitLabel}
          </span>
        </div>

        {/* Verification Tier Badge + Node Title */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid={`edge-side-${testIdPrefix}-tier`}
            title={tierMeta.description}
            className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${tierMeta.badgeClass}`}
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${tierMeta.dotClass}`}
              aria-hidden="true"
            />
            <span>{side.verificationLabel}</span>
            {scorePct !== null ? (
              <span className="tabular-nums opacity-85">{scorePct}%</span>
            ) : null}
          </span>
        </div>

        <button
          type="button"
          onClick={onFocusNode}
          className="block text-left text-[13px] font-semibold leading-[1.35] text-text-primary transition-colors hover:text-accent-amber-text"
        >
          {side.nodeTitle}
        </button>

        {/* Verbatim Excerpt */}
        {side.excerpt ? (
          <blockquote className="rounded-r-[4px] border-l-2 border-accent-amber bg-surface-base/90 py-1.5 pr-2.5 pl-2.5 font-editorial text-[13px] italic leading-[1.55] text-text-primary">
            <span className="mb-0.5 flex items-center gap-1 font-mono text-[9.5px] not-italic uppercase tracking-[0.06em] text-text-tertiary">
              <Quote className="h-2.5 w-2.5" strokeWidth={1.5} aria-hidden="true" />
              Trích dẫn nguyên văn
            </span>
            “{side.excerpt}”
          </blockquote>
        ) : (
          <p className="rounded-[6px] border border-dashed border-border-default bg-surface-base/70 px-2.5 py-2 text-[12px] leading-[1.45] text-text-tertiary">
            Chưa có trích dẫn nguyên văn trực tiếp cho nút này. Hãy mở trang gốc để kiểm tra ngữ cảnh.
          </p>
        )}
      </div>

      {/* Direct Source Reader Action */}
      <div className="pt-0.5">
        <button
          type="button"
          data-testid={`edge-open-source-${testIdPrefix}`}
          onClick={onOpenSource}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-accent bg-accent-amber-soft px-2.5 text-[12px] font-medium text-accent-amber-text transition-colors duration-100 hover:bg-accent-amber hover:text-text-on-accent"
        >
          {side.anchor ? (
            <Crosshair className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          )}
          <span>Mở ở tài liệu gốc</span>
          <span className="font-mono text-[10.5px] tabular-nums opacity-85">
            ({side.unitLabel})
          </span>
        </button>
      </div>
    </div>
  );
}

/**
 * Side-by-side 2-way Cross-Atlas evidence comparison panel shown whenever the
 * user selects a cross-document semantic edge (`supports`, `contrasts`, `references`).
 */
export function EdgeEvidencePanel({ embedded = false }: EdgeEvidencePanelProps) {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const graph = useAtlasStore((s) => s.graph);
  const selectedEdgeId = useAtlasStore((s) => s.selectedEdgeId);
  const selectEdge = useAtlasStore((s) => s.selectEdge);
  const openSourceLocation = useAtlasStore((s) => s.openSourceLocation);
  const focusNodeInCanvas = useAtlasStore((s) => s.focusNodeInCanvas);

  const comparison = useMemo(() => {
    if (!selectedEdgeId || !graph) return null;
    const edge = graph.edges.find((e) => e.id === selectedEdgeId);
    if (!edge) return null;
    const result = buildCrossEdgeEvidenceComparison({
      edge,
      nodes: graph.nodes,
      sourceDocuments: crossSourceDocuments,
      activeDocument,
    });
    if (!result) return null;

    // Show in Cross-Atlas workspaces OR whenever two distinct source documents are linked
    const isCrossWorkspace = activeDocument?.workspaceKind === "cross";
    if (!isCrossWorkspace && !result.isCrossDocument) return null;
    return result;
  }, [selectedEdgeId, graph, crossSourceDocuments, activeDocument]);

  if (!comparison) return null;

  const relationClass = RELATION_PILL_CLASS[comparison.relation];
  const showDistinctAiLabel =
    Boolean(comparison.aiLabel) &&
    comparison.aiLabel?.toLocaleLowerCase("vi") !==
      comparison.relationLabel.toLocaleLowerCase("vi");

  return (
    <section
      data-testid="edge-evidence-panel"
      aria-label="Đối chiếu bằng chứng 2 nguồn"
      className={
        embedded
          ? "mb-4 overflow-hidden rounded-[8px] border border-border-accent bg-surface-overlay shadow-[var(--shadow-elevated)]"
          : "pointer-events-auto w-full max-w-[760px] overflow-hidden rounded-[10px] border border-border-accent bg-surface-overlay shadow-[var(--shadow-overlay)]"
      }
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-base px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accent-amber-text">
            <GitCompareArrows className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            Đối chiếu 2 nguồn
          </span>

          <span
            data-testid="edge-evidence-relation-badge"
            className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[11.5px] font-semibold ${relationClass}`}
          >
            <span>{comparison.relationLabel}</span>
            {showDistinctAiLabel ? (
              <span className="font-mono text-[10px] font-normal opacity-80">
                · {comparison.aiLabel}
              </span>
            ) : null}
          </span>

          <span className="hidden items-center gap-1 font-mono text-[10.5px] text-text-tertiary sm:inline-flex">
            <span>Nguồn A</span>
            <ArrowRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Nguồn B</span>
          </span>
        </div>

        <button
          type="button"
          data-testid="edge-evidence-close-btn"
          onClick={() => selectEdge(null)}
          aria-label="Đóng khung đối chiếu 2 nguồn"
          className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        </button>
      </div>

      {/* Honest Insufficient Evidence Guard Banner */}
      {comparison.insufficientEvidenceNote ? (
        <div
          data-testid="edge-insufficient-evidence-banner"
          role="note"
          className="flex items-start gap-2 border-b border-border-hairline bg-accent-amber-soft/75 px-3.5 py-2 text-[12px] leading-[1.45] text-accent-amber-text"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            strokeWidth={1.7}
            aria-hidden="true"
          />
          <span>{comparison.insufficientEvidenceNote}</span>
        </div>
      ) : null}

      {/* Side-by-Side Source A & Source B Evidence Grid */}
      <div className="grid grid-cols-1 divide-y divide-border-hairline md:grid-cols-2 md:divide-x md:divide-y-0">
        <EvidenceSideCard
          label="Nguồn A"
          side={comparison.sideA}
          testIdPrefix="a"
          onOpenSource={() =>
            void openSourceLocation({
              documentId: comparison.sideA.documentId,
              unitIndex: comparison.sideA.unitIndex,
              anchor: comparison.sideA.anchor,
            })
          }
          onFocusNode={() =>
            focusNodeInCanvas(
              comparison.sideA.nodeId,
              comparison.sideA.anchor ?? undefined,
            )
          }
        />
        <EvidenceSideCard
          label="Nguồn B"
          side={comparison.sideB}
          testIdPrefix="b"
          onOpenSource={() =>
            void openSourceLocation({
              documentId: comparison.sideB.documentId,
              unitIndex: comparison.sideB.unitIndex,
              anchor: comparison.sideB.anchor,
            })
          }
          onFocusNode={() =>
            focusNodeInCanvas(
              comparison.sideB.nodeId,
              comparison.sideB.anchor ?? undefined,
            )
          }
        />
      </div>
    </section>
  );
}
