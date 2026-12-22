"use client";

import "@xyflow/react/dist/style.css";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  useViewportStore,
  type Connection,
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
import { EdgeEvidencePanel } from "@/components/studio/EdgeEvidencePanel";
import { estimateNodeDimensions } from "@/lib/layout/elk-layout";
import { ZOOM_TIER_TARGET_ZOOM } from "@/lib/layout/semantic-zoom";
import {
  computeVisibleGraph,
  findNextCanvasNode,
  type CanvasNavDirection,
} from "@/lib/layout/subtree";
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
      return "var(--accent-amber)";
    case "section":
      return "var(--accent-stone)";
    case "concept":
      return "var(--accent-sand)";
    case "evidence":
      return "var(--accent-sage)";
    case "question":
      return "var(--accent-terracotta)";
    default:
      return "var(--text-tertiary)";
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

export interface KnowledgeCanvasProps {
  compactMobile?: boolean;
  autoFitNonce?: number;
  onMobileNodeTap?: (nodeId: string) => void;
}

function KnowledgeCanvasInner({
  compactMobile = false,
  autoFitNonce = 0,
  onMobileNodeTap,
}: KnowledgeCanvasProps) {
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const graphHasSavedViewport = useAtlasStore((s) => s.graphHasSavedViewport);
  const layoutNonce = useAtlasStore((s) => s.layoutNonce);
  const historyNonce = useAtlasStore((s) => s.historyNonce);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const selectedEdgeId = useAtlasStore((s) => s.selectedEdgeId);
  const editingNodeId = useAtlasStore((s) => s.editingNodeId);
  const canvasFocusTarget = useAtlasStore((s) => s.canvasFocusTarget);
  const canvasCommand = useAtlasStore((s) => s.canvasCommand);
  const rightPaneTab = useAtlasStore((s) => s.rightPaneTab);

  const selectNode = useAtlasStore((s) => s.selectNode);
  const selectEdge = useAtlasStore((s) => s.selectEdge);
  const setEditingNodeId = useAtlasStore((s) => s.setEditingNodeId);
  const connectNodes = useAtlasStore((s) => s.connectNodes);
  const deleteNode = useAtlasStore((s) => s.deleteNode);
  const deleteEdge = useAtlasStore((s) => s.deleteEdge);
  const focusAnchorFromNode = useAtlasStore((s) => s.focusAnchorFromNode);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const toggleNodeCollapse = useAtlasStore((s) => s.toggleNodeCollapse);
  const expandNode = useAtlasStore((s) => s.expandNode);
  const pinNodePosition = useAtlasStore((s) => s.pinNodePosition);
  const updateCanvasViewport = useAtlasStore((s) => s.updateCanvasViewport);
  const syncZoomTier = useAtlasStore((s) => s.syncZoomTier);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);

  const {
    fitView,
    setCenter,
    setViewport,
    getZoom,
    getNode,
    zoomIn,
    zoomOut,
    zoomTo,
  } = useReactFlow<AtlasFlowNode, AtlasFlowEdge>();
  const nodesInitialized = useNodesInitialized();

  const [showMiniMap, setShowMiniMap] = useState(false);
  const [nodeOverlays, setNodeOverlays] = useState<
    Record<string, NodeOverlayState>
  >({});

  const initializedKeyRef = useRef<string | null>(null);
  const mobileAutoFitKeyRef = useRef<string | null>(null);
  const lastLayoutNonceRef = useRef<number>(layoutNonce);
  const lastHistoryNonceRef = useRef<number>(historyNonce);
  const lastFocusNonceRef = useRef<number>(0);
  const lastCommandNonceRef = useRef<number>(0);

  const rawNodes = graph?.nodes;
  const rawEdges = graph?.edges;
  const collapsedNodeIds = graph?.collapsedNodeIds;

  const visibleSubgraph = useMemo(() => {
    if (!rawNodes || rawNodes.length === 0) {
      return computeVisibleGraph([], [], []);
    }
    const effectiveCollapsed =
      collapsedNodeIds ??
      rawNodes.filter((n) => n.data.collapsed).map((n) => n.id);
    return computeVisibleGraph(rawNodes, rawEdges ?? [], effectiveCollapsed);
  }, [rawNodes, rawEdges, collapsedNodeIds]);

  const flowNodes = useMemo<AtlasFlowNode[]>(() => {
    if (visibleSubgraph.nodes.length === 0) return [];
    return visibleSubgraph.nodes.map((node) => {
      const overlay = nodeOverlays[node.id];
      const selected = node.id === selectedNodeId;
      const isEditing = node.id === editingNodeId;
      const nextZIndex = isEditing ? 1000 : undefined;
      if (
        !overlay &&
        Boolean(node.selected) === selected &&
        node.zIndex === nextZIndex
      ) {
        return node;
      }
      return {
        ...node,
        position: overlay?.position ?? node.position,
        measured: overlay?.measured ?? node.measured,
        selected,
        zIndex: nextZIndex,
      };
    });
  }, [visibleSubgraph.nodes, nodeOverlays, selectedNodeId, editingNodeId]);

  const flowEdges = useMemo<AtlasFlowEdge[]>(
    () =>
      visibleSubgraph.edges.map((edge) => {
        const selected = edge.id === selectedEdgeId;
        return Boolean(edge.selected) === selected
          ? edge
          : { ...edge, selected };
      }),
    [visibleSubgraph.edges, selectedEdgeId],
  );

  const pinnedCount = useMemo(() => {
    if (!rawNodes) return 0;
    let count = 0;
    for (const node of rawNodes) {
      if (node.data.pinnedPosition) count++;
    }
    return count;
  }, [rawNodes]);

  // Apply saved Dexie viewport OR clean Meso-friendly initial fitView per document (desktop)
  useEffect(() => {
    if (compactMobile) return;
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
  }, [compactMobile, graph, graphHasSavedViewport, fitView, setViewport, syncZoomTier]);

  // Mobile Sơ đồ auto-fit: wait for React Flow node measurement (`useNodesInitialized`)
  // and center the cluster exactly once per switch/graph version on 390px screens.
  useEffect(() => {
    if (!compactMobile) return;
    if (!graph || flowNodes.length === 0) {
      mobileAutoFitKeyRef.current = null;
      return;
    }
    if (!nodesInitialized) return;

    const mobileFitKey = `${graph.documentId}:${graph.version}:${autoFitNonce}`;
    if (mobileAutoFitKeyRef.current === mobileFitKey) return;

    const rafId = window.requestAnimationFrame(() => {
      mobileAutoFitKeyRef.current = mobileFitKey;
      void fitView({
        padding: 0.18,
        duration: getMotionDuration(250),
      });
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [
    compactMobile,
    graph,
    flowNodes.length,
    nodesInitialized,
    autoFitNonce,
    fitView,
  ]);

  // Clear transient drag overlays when Undo/Redo restores historical node coordinates
  useEffect(() => {
    if (historyNonce === lastHistoryNonceRef.current) return;
    lastHistoryNonceRef.current = historyNonce;
    setNodeOverlays((prev) => {
      const next: Record<string, NodeOverlayState> = {};
      for (const [id, state] of Object.entries(prev)) {
        if (state.measured) {
          next[id] = { measured: state.measured };
        }
      }
      return next;
    });
  }, [historyNonce]);

  // Reframe cleanly after an explicit Re-layout All or completed synthesis
  useEffect(() => {
    if (layoutNonce === lastLayoutNonceRef.current) return;
    lastLayoutNonceRef.current = layoutNonce;
    if (!graph || graph.nodes.length === 0) return;

    const rafId = window.requestAnimationFrame(() => {
      void fitView(
        compactMobile
          ? {
              padding: 0.18,
              duration: getMotionDuration(250),
            }
          : {
              padding: 0.14,
              duration: getMotionDuration(320),
              minZoom: 0.55,
              maxZoom: 0.9,
            },
      );
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [layoutNonce, compactMobile, graph, fitView]);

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

  // Imperative Canvas commands from Command Palette & Deep Drilldown
  useEffect(() => {
    if (!canvasCommand) return;
    if (canvasCommand.nonce === lastCommandNonceRef.current) return;
    lastCommandNonceRef.current = canvasCommand.nonce;

    const rafId = window.requestAnimationFrame(() => {
      if (canvasCommand.type === "fit") {
        void fitView(
          compactMobile
            ? {
                padding: 0.18,
                duration: getMotionDuration(250),
              }
            : {
                padding: 0.14,
                duration: getMotionDuration(320),
                maxZoom: 1.0,
              },
        );
      } else if (canvasCommand.type === "zoom-tier" && canvasCommand.tier) {
        const targetZoom = ZOOM_TIER_TARGET_ZOOM[canvasCommand.tier];
        syncZoomTier(targetZoom, true);
        void zoomTo(targetZoom, { duration: getMotionDuration(260) });
      } else if (
        canvasCommand.type === "fit-nodes" &&
        canvasCommand.nodeIds &&
        canvasCommand.nodeIds.length > 0
      ) {
        void fitView({
          nodes: canvasCommand.nodeIds.map((id) => ({ id })),
          padding: 0.24,
          duration: getMotionDuration(320),
          maxZoom: 1.12,
        });
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [canvasCommand, compactMobile, fitView, syncZoomTier, zoomTo]);

  // Full Canvas keyboard navigation: Arrows, Enter, Space, E, F, 0, +, -, Delete/Backspace
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (rightPaneTab !== "canvas") return;
      if (editingNodeId !== null) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector("dialog[open]")) return;

      const key = event.key;

      // Delete or Backspace deletes selected edge or selected node (protecting sole root)
      if (key === "Delete" || key === "Backspace") {
        const targetEl = event.target instanceof HTMLElement ? event.target : null;
        if (targetEl?.closest("button, a[href], summary")) return;
        if (selectedEdgeId) {
          event.preventDefault();
          deleteEdge(selectedEdgeId);
          return;
        }
        if (selectedNodeId) {
          event.preventDefault();
          deleteNode(selectedNodeId);
          return;
        }
        return;
      }

      if (key === "0" || key === "f" || key === "F") {
        event.preventDefault();
        void fitView({
          padding: 0.14,
          duration: getMotionDuration(320),
          maxZoom: 1.0,
        });
        return;
      }

      if (key === "+" || key === "=") {
        event.preventDefault();
        void zoomIn({ duration: getMotionDuration(180) });
        return;
      }

      if (key === "-") {
        event.preventDefault();
        void zoomOut({ duration: getMotionDuration(180) });
        return;
      }

      if (
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "ArrowLeft" ||
        key === "ArrowRight"
      ) {
        if (flowNodes.length === 0) return;
        event.preventDefault();
        const dirMap: Record<string, CanvasNavDirection> = {
          ArrowUp: "up",
          ArrowDown: "down",
          ArrowLeft: "left",
          ArrowRight: "right",
        };
        const nextId = findNextCanvasNode(
          flowNodes,
          flowEdges,
          selectedNodeId,
          dirMap[key],
        );
        if (nextId) {
          selectNode(nextId);
          const nextNode =
            getNode(nextId) ?? flowNodes.find((n) => n.id === nextId);
          if (nextNode) {
            const dims = estimateNodeDimensions(nextNode);
            const width = nextNode.measured?.width ?? dims.width;
            const height = nextNode.measured?.height ?? dims.height;
            void setCenter(
              nextNode.position.x + width / 2,
              nextNode.position.y + height / 2,
              {
                zoom: getZoom(),
                duration: getMotionDuration(220),
              },
            );
          }
        }
        return;
      }

      if (!selectedNodeId) return;
      const selectedNode = flowNodes.find((n) => n.id === selectedNodeId);
      if (!selectedNode) return;

      // Avoid hijacking Enter / Space when focus is on an explicit button/link inside the page
      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      const isControlFocused = Boolean(
        targetEl?.closest("button, a[href], summary"),
      );

      if (key === "Enter" && !isControlFocused) {
        event.preventDefault();
        const primaryAnchor = selectedNode.data.anchors[0];
        if (primaryAnchor) {
          focusAnchorFromNode(selectedNode.id, primaryAnchor);
        } else {
          jumpToUnit(selectedNode.data.unitRange[0]);
        }
        return;
      }

      if (key === " " && !isControlFocused) {
        if (visibleSubgraph.collapsibleNodeIds.has(selectedNode.id)) {
          event.preventDefault();
          toggleNodeCollapse(selectedNode.id);
        }
        return;
      }

      if ((key === "e" || key === "E") && !isControlFocused) {
        event.preventDefault();
        void expandNode(selectedNode.id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    rightPaneTab,
    editingNodeId,
    flowNodes,
    flowEdges,
    selectedNodeId,
    selectedEdgeId,
    visibleSubgraph.collapsibleNodeIds,
    fitView,
    zoomIn,
    zoomOut,
    selectNode,
    deleteNode,
    deleteEdge,
    getNode,
    getZoom,
    setCenter,
    focusAnchorFromNode,
    jumpToUnit,
    toggleNodeCollapse,
    expandNode,
  ]);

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
      if (compactMobile) {
        onMobileNodeTap?.(node.id);
      }
    },
    [compactMobile, onMobileNodeTap, selectNode],
  );

  const handleEdgeClick = useCallback(
    (_event: React.MouseEvent, edge: AtlasFlowEdge) => {
      selectEdge(edge.id);
    },
    [selectEdge],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      connectNodes(connection.source, connection.target, "references");
    },
    [connectNodes],
  );

  const handlePaneClick = useCallback(() => {
    selectNode(null);
    selectEdge(null);
    setEditingNodeId(null);
  }, [selectNode, selectEdge, setEditingNodeId]);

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
        <div className="max-w-md rounded-[10px] border border-border-default bg-surface-elevated p-6 text-center shadow-[var(--shadow-elevated)]">
          <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accent-amber-text">
            BẢN ĐỒ TRI THỨC
          </span>
          <h2 className="mt-2 font-editorial text-[22px] font-medium leading-[1.3] tracking-[-0.02em] text-text-primary">
            {activeDocument
              ? "Sẵn sàng dựng bản đồ tri thức"
              : "Chưa có tài liệu nào được mở"}
          </h2>
          <p className="mt-2 text-[13.5px] leading-[1.55] text-text-secondary">
            {activeDocument
              ? `Tài liệu "${activeDocument.fileName}" đã đọc xong ${units.length} ${
                  activeDocument.format === "pdf" ? "trang" : "slide"
                }. Bấm Tạo bản đồ ở thanh trên để tự động dựng sơ đồ tri thức kèm trích dẫn.`
              : "Mở tài liệu mẫu để trải nghiệm ngay bản đồ 3 mức hiển thị và đối chiếu 2 chiều, hoặc tải lên tệp PDF/PowerPoint của bạn."}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {activeDocument && units.length > 0 ? (
              <button
                type="button"
                onClick={() => void generateAtlas({ mode: "initial" })}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-accent-amber px-4 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
              >
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
                Tạo bản đồ
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void loadInstantDemo()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-accent-amber px-4 text-[13px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
              >
                <BookMarked className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                Xem tài liệu mẫu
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
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-supports)" />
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
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-contrasts)" />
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
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-references)" />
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
        nodesConnectable
        elementsSelectable
        nodesDraggable
        deleteKeyCode={null}
        panOnScroll={false}
        zoomOnScroll
        zoomOnDoubleClick={false}
        connectionLineStyle={{
          stroke: "var(--accent-amber)",
          strokeWidth: 1.5,
          strokeDasharray: "3 3",
        }}
        proOptions={{ hideAttribution: true }}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onConnect={handleConnect}
        onPaneClick={handlePaneClick}
        onMoveEnd={handleMoveEnd}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1}
          color="var(--canvas-dot)"
          bgColor="var(--surface-void)"
        />

        {showMiniMap ? (
          <MiniMap<AtlasFlowNode>
            position="bottom-right"
            pannable
            zoomable
            nodeColor={getMiniMapNodeColor}
            bgColor="var(--minimap-bg)"
            maskColor="var(--minimap-mask)"
            className="!rounded-[8px] !border !border-border-default !shadow-[var(--shadow-elevated)]"
          />
        ) : null}
      </ReactFlow>

      {/* Floating Cross-Atlas 2-Way Evidence Comparison Card (shown when a Cross-Atlas semantic edge is selected) */}
      {!compactMobile ? (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center">
          <EdgeEvidencePanel />
        </div>
      ) : null}

      {/* Top-right compact telemetry strip (pinned indicator + node count) */}
      {!compactMobile ? (
        <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-1.5">
          {pinnedCount > 0 ? (
            <span
              data-testid="canvas-pinned-badge"
              className="inline-flex items-center gap-1 rounded-[6px] border border-border-accent bg-surface-elevated px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-accent-amber-text shadow-[var(--shadow-elevated)]"
            >
              <Pin className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
              <span>{pinnedCount} đã ghim</span>
            </span>
          ) : null}
          <span
            data-testid="canvas-node-count"
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-border-default bg-surface-elevated px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-secondary shadow-[var(--shadow-elevated)]"
          >
            <span>
              {visibleSubgraph.hiddenNodeIds.size > 0
                ? `${flowNodes.length}/${rawNodes?.length ?? flowNodes.length} thẻ`
                : `${flowNodes.length} thẻ`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{flowEdges.length} liên kết</span>
          </span>
        </div>
      ) : null}

      {/* Bottom-left Floating Semantic Zoom & Layout HUD (desktop only) */}
      {!compactMobile ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20">
          <ZoomHud
            showMiniMap={showMiniMap}
            onToggleMiniMap={() => setShowMiniMap((prev) => !prev)}
            onAfterRelayout={handleAfterRelayout}
          />
        </div>
      ) : null}
    </div>
  );
}

export function KnowledgeCanvas(props: KnowledgeCanvasProps = {}) {
  return (
    <ReactFlowProvider>
      <KnowledgeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
