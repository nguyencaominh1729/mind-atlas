"use client";

import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";
import { Trash2 } from "lucide-react";
import { memo, useState } from "react";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasEdgeRelation, AtlasFlowEdge } from "@/types/atlas";

const RELATION_OPTIONS: ReadonlyArray<{
  value: AtlasEdgeRelation;
  label: string;
  dotClass: string;
  activeClass: string;
}> = [
  {
    value: "hierarchy",
    label: "Phân cấp",
    dotClass: "bg-text-tertiary",
    activeClass: "border-border-strong bg-surface-subtle text-text-primary",
  },
  {
    value: "supports",
    label: "Củng cố",
    dotClass: "bg-accent-sage",
    activeClass: "border-accent-sage/70 bg-surface-subtle text-accent-sage",
  },
  {
    value: "contrasts",
    label: "Đối lập",
    dotClass: "bg-accent-terracotta",
    activeClass: "border-accent-terracotta/70 bg-surface-subtle text-accent-terracotta",
  },
  {
    value: "references",
    label: "Liên quan",
    dotClass: "bg-accent-amber",
    activeClass: "border-border-accent bg-accent-amber-soft text-accent-amber-text",
  },
];

const RELATION_LABEL_FALLBACK: Record<AtlasEdgeRelation, string> = {
  hierarchy: "PHÂN CẤP",
  supports: "CỦNG CỐ",
  contrasts: "ĐỐI LẬP",
  references: "LIÊN QUAN",
};

const RELATION_BADGE_CLASS: Record<AtlasEdgeRelation, string> = {
  hierarchy: "border-border-default bg-surface-elevated text-text-secondary",
  supports: "border-accent-sage/60 bg-surface-elevated text-accent-sage",
  contrasts: "border-accent-terracotta/60 bg-surface-elevated text-accent-terracotta",
  references: "border-border-accent bg-surface-elevated text-accent-amber-text",
};

function SemanticEdgeComponent({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<AtlasFlowEdge>) {
  const [hovered, setHovered] = useState(false);

  const zoomTier = useAtlasStore((s) => s.zoomTier);
  const isNearSelection = useAtlasStore(
    (s) => s.selectedNodeId === source || s.selectedNodeId === target,
  );
  const isCrossDocumentEdge = useAtlasStore((s) => {
    if (s.activeDocument?.workspaceKind !== "cross" || !s.graph) return false;
    if ((data?.relation ?? "hierarchy") === "hierarchy") return false;
    const srcNode = s.graph.nodes.find((n) => n.id === source);
    const tgtNode = s.graph.nodes.find((n) => n.id === target);
    if (!srcNode || !tgtNode) return false;
    const srcDocs = srcNode.data.anchors
      .map((a) => a.documentId)
      .filter((d): d is string => Boolean(d));
    const tgtDocs = tgtNode.data.anchors
      .map((a) => a.documentId)
      .filter((d): d is string => Boolean(d));
    return srcDocs.some((sd) => tgtDocs.some((td) => sd !== td));
  });
  const updateEdgeRelation = useAtlasStore((s) => s.updateEdgeRelation);
  const deleteEdge = useAtlasStore((s) => s.deleteEdge);

  const relation: AtlasEdgeRelation = data?.relation ?? "hierarchy";
  const isActive = Boolean(selected) || hovered || isNearSelection;

  const [edgePath, labelX, labelY] =
    relation === "hierarchy"
      ? getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          borderRadius: 12,
        })
      : getBezierPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          curvature: 0.28,
        });

  let stroke = "var(--edge-hierarchy)";
  let strokeWidth = 1.25;
  let strokeDasharray: string | undefined;
  let opacity = 1;
  let markerEnd: string | undefined;

  if (relation === "hierarchy") {
    stroke = isActive
      ? "var(--edge-hierarchy-active)"
      : zoomTier === "macro"
        ? "var(--edge-hierarchy-macro)"
        : "var(--edge-hierarchy)";
    strokeWidth = zoomTier === "macro" ? 1.5 : isActive ? 1.65 : 1.3;
  } else if (relation === "supports") {
    stroke = "var(--edge-supports)";
    strokeWidth = isActive ? 1.8 : 1.35;
    opacity = zoomTier === "macro" && !isActive ? 0.28 : 0.94;
    markerEnd = "url(#atlas-arrow-supports)";
  } else if (relation === "contrasts") {
    stroke = "var(--edge-contrasts)";
    strokeWidth = isActive ? 1.8 : 1.35;
    strokeDasharray = "4 4";
    opacity = zoomTier === "macro" && !isActive ? 0.28 : 0.94;
    markerEnd = "url(#atlas-arrow-contrasts)";
  } else {
    // references
    stroke = "var(--edge-references)";
    strokeWidth = hovered || selected ? 1.8 : 1.35;
    strokeDasharray = hovered || selected ? undefined : "2 3";
    opacity =
      hovered || selected
        ? 1
        : zoomTier === "macro"
          ? 0.24
          : isNearSelection
            ? 0.88
            : 0.52;
    markerEnd = "url(#atlas-arrow-references)";
  }

  const labelText =
    data?.label?.trim() ||
    (relation !== "hierarchy" ? RELATION_LABEL_FALLBACK[relation] : "");

  // Macro: always hide labels; Meso: hover/selected OR explicit Cross-Atlas cross-document edge; Micro: hover/selected/near/cross-doc
  const shouldShowLabel =
    Boolean(labelText) &&
    ((zoomTier === "meso" && (hovered || Boolean(selected) || isCrossDocumentEdge)) ||
      (zoomTier === "micro" &&
        (hovered || Boolean(selected) || isNearSelection || isCrossDocumentEdge)));

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={0}
        style={{
          stroke,
          strokeWidth,
          strokeDasharray,
          opacity,
          transition: "opacity 160ms ease-out, stroke 160ms ease-out, stroke-width 160ms ease-out",
        }}
      />

      {/* Wide invisible pointer hit-area for reliable hover labels without blocking nodes */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={18}
        className="react-flow__edge-interaction cursor-pointer"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />

      {selected ? (
        <EdgeLabelRenderer>
          <div
            data-testid="edge-relation-toolbar"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            role="toolbar"
            aria-label="Đổi loại cạnh hoặc xóa liên kết"
            className="nodrag nopan nokey pointer-events-auto absolute z-30 flex items-center gap-0.5 rounded-[6px] border border-border-accent bg-surface-overlay p-1 shadow-[var(--shadow-overlay)]"
          >
            {RELATION_OPTIONS.map((opt) => {
              const isCurrent = relation === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`edge-relation-${opt.value}`}
                  aria-pressed={isCurrent}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateEdgeRelation(id, opt.value);
                  }}
                  className={`nodrag nokey inline-flex h-6 items-center gap-1 rounded-[4px] border px-1.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.05em] transition-colors ${
                    isCurrent
                      ? opt.activeClass
                      : "border-transparent text-text-tertiary hover:bg-surface-subtle hover:text-text-primary"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${opt.dotClass}`}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
            <span
              className="mx-0.5 h-3.5 border-l border-border-hairline"
              aria-hidden="true"
            />
            <button
              type="button"
              data-testid="edge-delete-btn"
              onClick={(e) => {
                e.stopPropagation();
                deleteEdge(id);
              }}
              aria-label="Xóa cạnh liên kết"
              title="Xóa cạnh (Delete)"
              className="nodrag nokey inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-status-danger/15 hover:text-status-danger"
            >
              <Trash2 className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </EdgeLabelRenderer>
      ) : shouldShowLabel ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className="nodrag nopan pointer-events-none absolute z-10"
          >
            <span
              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] ${RELATION_BADGE_CLASS[relation]}`}
            >
              {labelText}
            </span>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const SemanticEdge = memo(SemanticEdgeComponent);
SemanticEdge.displayName = "SemanticEdge";
