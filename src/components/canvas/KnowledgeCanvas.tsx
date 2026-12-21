"use client";

import "@xyflow/react/dist/style.css";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewportStore,
  type EdgeTypes,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
  type Viewport,
} from "@xyflow/react";
import { BookMarked, Pin, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AtlasNode } from "@/components/canvas/AtlasNode";
import { SemanticEdge } from "@/components/canvas/SemanticEdge";
import { ZoomHud } from "@/components/canvas/ZoomHud";
import { estimateNodeDimensions } from "@/lib/layout/elk-layout";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasFlowEdge, AtlasFlowNode } from "@/types/atlas";

const NODE_TYPES: NodeTypes = {
  atlas: AtlasNode,
};

const EDGE_TYPES: EdgeTypes = {
  semantic: SemanticEdge,
};

const DEFAULT_VIEWPORT: Viewport = { x: 40, y: 40, zoom: 0.78 };

interface NodeOverlayState {
  position?: { x: number; y: number };
  measured?: { width?: number; height?: number };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function getMiniMapNodeColor(node: AtlasFlowNode): string {
  switch (node.data.kind) {
    case "root":
      return "#E59A3C";
    case "section":
      return "#C8C4BA";
    case "concept":
      return "#D4B483";
    case "evidence":
      return "#7FA896";
    case "question":
      return "#D97757";
    default:
      return "#8C8A84";
  }
}

function getMotionDuration(defaultMs: number): number {
  if (typeof window === "undefined") return 0;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : defaultMs;
}

/**
 * Single centralized observer syncing React Flow's continuous `transform[2]`
 * zoom float into the store's hysteresis-quantized `ZoomTier`.
 * Keeps all `AtlasNode` and `SemanticEdge` instances from re-rendering during
 * pan or smooth wheel zoom until an actual tier boundary is crossed.
 */
function ViewportZoomSync() {
  const zoom = useViewportStore((s) => s.transform[2]);
  const syncZoomTier = useAtlasStore((s) => s.syncZoomTier);

  useEffect(() => {
    syncZoomTier(zoom);
  }, [zoom, syncZoomTier]);

  return null;
}

function KnowledgeCanvasInner() {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const graphHasSavedViewport = useAtlasStore((s) => s.graphHasSavedViewport);
  const layoutNonce = useAtlasStore((s) => s.layoutNonce);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const canvasFocusTarget = useAtlasStore((s) => s.canvasFocusTarget);

  const selectNode = useAtlasStore((s) => s.selectNode);
  const pinNodePosition = useAtlasStore((s) => s.pinNodePosition);
  const updateCanvasViewport = useAtlasStore((s) => s.updateCanvasViewport);
  const syncZoomTier = useAtlasStore((s) => s.syncZoomTier);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);

  const { fitView, setCenter, setViewport, getZoom, getNode, zoomIn, zoomOut } =
    useReactFlow<AtlasFlowNode, AtlasFlowEdge>();

  const [showMiniMap, setShowMiniMap] = useState(false);
  const [nodeOverlays, setNodeOverlays] = useState<
    Record<string, NodeOverlayState>
  >({});

  const initializedKeyRef = useRef<string | null>(null);
  const lastLayoutNonceRef = useRef<number>(layoutNonce);
  const lastFocusNonceRef = useRef<number>(0);

  const rawNodes = graph?.nodes;
  const rawEdges = graph?.edges;

  const flowNodes = useMemo<AtlasFlowNode[]>(() => {
    if (!rawNodes || rawNodes.length === 0) return [];
    return rawNodes.map((node) => {
      const overlay = nodeOverlays[node.id];
      const selected = node.id === selectedNodeId;
      if (!overlay && Boolean(node.selected) === selected) {
        return node;
      }
      return {
        ...node,
        position: overlay?.position ?? node.position,
        measured: overlay?.measured ?? node.measured,
        selected,
      };
    });
  }, [rawNodes, nodeOverlays, selectedNodeId]);

  const flowEdges = useMemo<AtlasFlowEdge[]>(
    () => rawEdges ?? [],
    [rawEdges],
  );

  const pinnedCount = useMemo(() => {
    if (!rawNodes) return 0;
    let count = 0;
    for (const node of rawNodes) {
      if (node.data.pinnedPosition) count++;
    }
    return count;
  }, [rawNodes]);

  // Apply saved Dexie viewport OR clean Meso-friendly initial fitView per document
  useEffect(() => {
    if (!graph || graph.nodes.length === 0) {
      initializedKeyRef.current = null;
      return;
    }

    const graphKey = `${graph.documentId}:${graph.version}`;
    if (initializedKeyRef.current === graphKey) return;
    initializedKeyRef.current = graphKey;

    const rafId = window.requestAnimationFrame(() => {
      if (graphHasSavedViewport && graph.viewport.zoom > 0) {
        syncZoomTier(graph.viewport.zoom, true);
        void setViewport(graph.viewport, { duration: 0 });
      } else {
        void fitView({
          padding: 0.14,
          duration: 0,
          minZoom: 0.55,
          maxZoom: 0.9,
        });
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [graph, graphHasSavedViewport, fitView, setViewport, syncZoomTier]);

  // Reframe cleanly after an explicit Re-layout All or completed synthesis
  useEffect(() => {
    if (layoutNonce === lastLayoutNonceRef.current) return;
    lastLayoutNonceRef.current = layoutNonce;
    if (!graph || graph.nodes.length === 0) return;

    const rafId = window.requestAnimationFrame(() => {
      void fitView({
        padding: 0.14,
        duration: getMotionDuration(320),
        minZoom: 0.55,
        maxZoom: 0.9,
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [layoutNonce, graph, fitView]);

  // Bidirectional Reader -> Canvas focus: smoothly pan & center on requested node
  useEffect(() => {
    if (!canvasFocusTarget) return;
    if (canvasFocusTarget.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = canvasFocusTarget.nonce;

    const targetNode =
      getNode(canvasFocusTarget.nodeId) ??
      graph?.nodes.find((n) => n.id === canvasFocusTarget.nodeId);
    if (!targetNode) return;

    const dims = estimateNodeDimensions(targetNode);
    const width = targetNode.measured?.width ?? dims.width;
    const height = targetNode.measured?.height ?? dims.height;
    const centerX = targetNode.position.x + width / 2;
    const centerY = targetNode.position.y + height / 2;
    const currentZoom = getZoom();
    const targetZoom = Math.min(1.35, Math.max(currentZoom, 0.92));

    const rafId = window.requestAnimationFrame(() => {
      void setCenter(centerX, centerY, {
        zoom: targetZoom,
        duration: getMotionDuration(320),
      });
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [canvasFocusTarget, getNode, getZoom, graph, setCenter]);

  // Lightweight canvas keyboard parity (+, -, 0) without clashing with text inputs
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector("dialog[open]")) return;

      if (event.key === "0") {
        event.preventDefault();
        void fitView({
          padding: 0.14,
          duration: getMotionDuration(320),
          maxZoom: 1.0,
        });
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        void zoomIn({ duration: getMotionDuration(180) });
      } else if (event.key === "-") {
        event.preventDefault();
        void zoomOut({ duration: getMotionDuration(180) });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [fitView, zoomIn, zoomOut]);

  const handleNodesChange = useCallback<OnNodesChange<AtlasFlowNode>>(
    (changes) => {
      let mutated = false;
      const nextPatch: Record<string, NodeOverlayState> = {};

      for (const change of changes) {
        if (change.type === "position" && change.position) {
          mutated = true;
          nextPatch[change.id] = {
            ...nextPatch[change.id],
            position: change.position,
          };
        } else if (change.type === "dimensions" && change.dimensions) {
          mutated = true;
          nextPatch[change.id] = {
            ...nextPatch[change.id],
            measured: change.dimensions,
          };
        }
      }

      if (!mutated) return;
      setNodeOverlays((prev) => {
        const merged = { ...prev };
        for (const [nodeId, patch] of Object.entries(nextPatch)) {
          merged[nodeId] = {
            ...merged[nodeId],
            ...patch,
          };
        }
        return merged;
      });
    },
    [],
  );

  const handleNodeDragStop = useCallback<OnNodeDrag<AtlasFlowNode>>(
    (_event, node) => {
      pinNodePosition(node.id, node.position);
      setNodeOverlays((prev) => {
        const existing = prev[node.id];
        if (!existing?.position) return prev;
        const next = { ...prev };
        if (existing.measured) {
          next[node.id] = { measured: existing.measured };
        } else {
          delete next[node.id];
        }
        return next;
      });
    },
    [pinNodePosition],
  );

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: AtlasFlowNode) => {
      selectNode(node.id);
    },
    [selectNode],
  );

  const handlePaneClick = useCallback(() => {
    selectNode(null);
  }, [selectNode]);

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      updateCanvasViewport(viewport);
    },
    [updateCanvasViewport],
  );

  const handleAfterRelayout = useCallback(() => {
    setNodeOverlays({});
  }, []);

  if (!graph || graph.nodes.length === 0) {
    return (
      <div className="atlas-dot-grid flex h-full w-full items-center justify-center p-6">
        <div className="max-w-md rounded-[10px] border border-border-default bg-surface-elevated p-6 text-center">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-accent-amber">
            INFINITE KNOWLEDGE CANVAS
          </span>
          <h2 className="mt-2 font-editorial text-[22px] font-medium leading-[1.3] tracking-[-0.02em] text-text-primary">
            {activeDocument
              ? "Sẵn sàng dựng Bản đồ Tri thức"
              : "Chưa có tài liệu nào được mở"}
          </h2>
          <p className="mt-2 text-[13px] leading-[1.55] text-text-secondary">
            {activeDocument
              ? `Tài liệu "${activeDocument.fileName}" đã trích xuất ${units.length} ${
                  activeDocument.format === "pdf" ? "trang" : "slide"
                }. Bấm Generate Atlas ở thanh trên để phát trực tiếp đồ thị tri thức lên canvas.`
              : "Mở Instant Demo (0 API call) để trải nghiệm ngay Semantic Zoom 3 tầng và liên kết trích dẫn 2 chiều, hoặc tải tệp PDF/PPTX."}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {activeDocument && units.length > 0 ? (
              <button
                type="button"
                onClick={() => void generateAtlas({ mode: "initial" })}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
              >
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
                Generate Atlas
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void loadInstantDemo()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-accent-amber px-3.5 text-[12.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
              >
                <BookMarked className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                Mở Instant Demo (0 API call)
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="knowledge-canvas"
      className="atlas-canvas relative h-full w-full overflow-hidden bg-surface-void"
    >
      <ViewportZoomSync />

      {/* Custom SVG arrow markers matching Editorial Knowledge Studio edge tokens */}
      <svg
        width={0}
        height={0}
        aria-hidden="true"
        className="pointer-events-none absolute"
      >
        <defs>
          <marker
            id="atlas-arrow-supports"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#7FA896" />
          </marker>
          <marker
            id="atlas-arrow-contrasts"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#D97757" />
          </marker>
          <marker
            id="atlas-arrow-references"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#E59A3C" />
          </marker>
        </defs>
      </svg>

      <ReactFlow<AtlasFlowNode, AtlasFlowEdge>
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        defaultViewport={DEFAULT_VIEWPORT}
        minZoom={0.2}
        maxZoom={2.2}
        nodesConnectable={false}
        elementsSelectable
        nodesDraggable
        panOnScroll={false}
        zoomOnScroll
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        onMoveEnd={handleMoveEnd}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1}
          color="#1E1E24"
          bgColor="#0B0B0D"
        />

        {showMiniMap ? (
          <MiniMap<AtlasFlowNode>
            position="bottom-right"
            pannable
            zoomable
            nodeColor={getMiniMapNodeColor}
            bgColor="#111114"
            maskColor="rgba(11, 11, 13, 0.72)"
            className="!rounded-[8px] !border !border-border-default"
          />
        ) : null}
      </ReactFlow>

      {/* Top-right compact telemetry strip (pinned indicator + node count) */}
      <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-1.5">
        {pinnedCount > 0 ? (
          <span
            data-testid="canvas-pinned-badge"
            className="inline-flex items-center gap-1 rounded-[6px] border border-border-accent bg-surface-elevated px-2 py-1 font-mono text-[10.5px] font-medium tabular-nums text-accent-amber"
          >
            <Pin className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>{pinnedCount} đã ghim</span>
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-border-hairline bg-surface-elevated px-2 py-1 font-mono text-[10.5px] tabular-nums text-text-tertiary">
          <span>{flowNodes.length} nút</span>
          <span aria-hidden="true">·</span>
          <span>{flowEdges.length} cạnh</span>
        </span>
      </div>

      {/* Bottom-left Floating Semantic Zoom & Layout HUD */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20">
        <ZoomHud
          showMiniMap={showMiniMap}
          onToggleMiniMap={() => setShowMiniMap((prev) => !prev)}
          onAfterRelayout={handleAfterRelayout}
        />
      </div>
    </div>
  );
}

export function KnowledgeCanvas() {
  return (
    <ReactFlowProvider>
      <KnowledgeCanvasInner />
    </ReactFlowProvider>
  );
}
