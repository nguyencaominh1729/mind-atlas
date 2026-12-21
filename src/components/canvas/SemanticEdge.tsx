"use client";

import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";
import { memo, useState } from "react";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasEdgeRelation, AtlasFlowEdge } from "@/types/atlas";

const RELATION_LABEL_FALLBACK: Record<AtlasEdgeRelation, string> = {
  hierarchy: "HIERARCHY",
  supports: "SUPPORTS",
  contrasts: "CONTRASTS",
  references: "REFERENCES",
};

const RELATION_BADGE_CLASS: Record<AtlasEdgeRelation, string> = {
  hierarchy: "border-border-default bg-surface-elevated text-text-secondary",
  supports: "border-accent-sage/60 bg-surface-elevated text-accent-sage",
  contrasts: "border-accent-terracotta/60 bg-surface-elevated text-accent-terracotta",
  references: "border-border-accent bg-surface-elevated text-accent-amber",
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

  let stroke = "#383842";
  let strokeWidth = 1.25;
  let strokeDasharray: string | undefined;
  let opacity = 1;
  let markerEnd: string | undefined;

  if (relation === "hierarchy") {
    stroke = isActive
      ? "#8C8A84"
      : zoomTier === "macro"
        ? "#454550"
        : "#383842";
    strokeWidth = zoomTier === "macro" ? 1.5 : isActive ? 1.6 : 1.25;
  } else if (relation === "supports") {
    stroke = "#7FA896";
    strokeWidth = isActive ? 1.75 : 1.25;
    opacity = zoomTier === "macro" && !isActive ? 0.22 : 0.92;
    markerEnd = "url(#atlas-arrow-supports)";
  } else if (relation === "contrasts") {
    stroke = "#D97757";
    strokeWidth = isActive ? 1.75 : 1.25;
    strokeDasharray = "4 4";
    opacity = zoomTier === "macro" && !isActive ? 0.22 : 0.92;
    markerEnd = "url(#atlas-arrow-contrasts)";
  } else {
    // references
    stroke = "#E59A3C";
    strokeWidth = hovered || selected ? 1.75 : 1.25;
    strokeDasharray = hovered || selected ? undefined : "2 3";
    opacity =
      hovered || selected
        ? 1
        : zoomTier === "macro"
          ? 0.2
          : isNearSelection
            ? 0.85
            : 0.45;
    markerEnd = "url(#atlas-arrow-references)";
  }

  const labelText =
    data?.label?.trim() ||
    (relation !== "hierarchy" ? RELATION_LABEL_FALLBACK[relation] : "");

  // Macro: always hide labels; Meso: hover/selected only; Micro: hover/selected or near selected node
  const shouldShowLabel =
    Boolean(labelText) &&
    ((zoomTier === "meso" && (hovered || Boolean(selected))) ||
      (zoomTier === "micro" && (hovered || Boolean(selected) || isNearSelection)));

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

      {shouldShowLabel ? (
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
