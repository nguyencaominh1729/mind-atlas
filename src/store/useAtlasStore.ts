"use client";

import {
  normalizeRotation,
  type ReaderRotation,
} from "@/lib/reader/reader-controls";
import { create } from "zustand";
import {
  clearStoredGeminiApiKey,
  getStoredAtlasLanguage,
  getStoredGeminiApiKey,
  getStoredGeminiApiKeyMode,
  maskApiKey,
  setStoredAtlasLanguage,
  setStoredGeminiApiKey,
  setStoredGeminiApiKeyMode,
  type ByokStorageMode,
} from "@/lib/ai/byok-storage";
import { chunkDocumentUnits } from "@/lib/ai/chunker";
import {
  AtlasSynthesisError,
  streamAtlasAnalysis,
} from "@/lib/ai/client-stream";
import {
  buildCrossAtlasGraphFromSynthesis,
  buildCrossDocumentPromptPayload,
  summarizeCrossAtlasCoverage,
  type CrossDocumentSourceBundle,
} from "@/lib/ai/cross-atlas";
import {
  detectDuplicateNodes,
  type DuplicateNodeWarning,
} from "@/lib/ai/excerpt-quality";
import { buildAtlasGraphFromSynthesis } from "@/lib/ai/graph-mapper";
import { mergeExpandedSubgraph } from "@/lib/ai/graph-merge";
import {
  analyzeRequestSchema,
  CROSS_ATLAS_MAX_SOURCES,
  CROSS_ATLAS_MIN_SOURCES,
  freeTrialQuotaSchema,
  type AnalyzeErrorCode,
  type AnalyzeMode,
  type AtlasLanguage,
  type FreeTrialQuota,
} from "@/lib/ai/schemas";
import {
  computeContentHash,
  deleteDocument as deleteDocumentFromDb,
  detectFileFormat,
  evaluateSoftLimits,
  findDocumentByContentHash,
  getDocument,
  getDocumentBlob,
  getDocumentUnits,
  getGraph,
  getLastActiveDocumentId,
  listDocuments,
  loadMostRecentWorkspace,
  loadSourceReaderBundle,
  resolveCrossSourceDocuments,
  saveCrossAtlasDocument,
  saveDocumentBundle,
  saveGraph,
  saveImportedWorkspace,
  setLastActiveDocumentId,
  touchDocument,
  updateDocumentUnits,
} from "@/lib/db";
import {
  createInstantDemoBundle,
  INSTANT_DEMO_DOCUMENT_ID,
} from "@/lib/demo/instant-demo";
import {
  applySnapshotToGraph,
  cloneGraphSnapshot,
  createGraphHistory,
  pushGraphHistory,
  redoGraphHistory,
  undoGraphHistory,
  type GraphHistoryState,
} from "@/lib/graph/history";
import {
  addAtlasNode,
  bootstrapEmptyGraph,
  connectAtlasNodes,
  createNodeFromSourceSelection,
  deleteAtlasEdge,
  deleteAtlasNode,
  updateAtlasEdgeRelation,
  updateAtlasNode,
  updateAtlasNodeReviewStatus,
  type AtlasNodeEditPatch,
  type CreateAtlasNodeInput,
} from "@/lib/graph/mutations";
import {
  buildAnkiFlashcards,
  exportAtlasToAnkiCsv,
} from "@/lib/io/export-anki";
import { exportAtlasToObsidianCanvas } from "@/lib/io/export-canvas";
import {
  buildExportFileName,
  exportAtlasToMarkdown,
  MAX_IMPORT_JSON_BYTES,
  parseAtlasBackupJson,
  serializeAtlasBackup,
} from "@/lib/io/export-import";
import {
  renderAtlasToSvg,
  renderSvgToPngBlob,
} from "@/lib/io/export-svg";
import {
  computeAtlasLayout,
  createDebouncedLayoutScheduler,
  LAYOUT_STREAM_DEBOUNCE_MS,
} from "@/lib/layout/elk-layout";
import {
  resolveEffectiveZoomTier,
  resolveZoomTier,
  type ZoomTier,
  type ZoomTierMode,
} from "@/lib/layout/semantic-zoom";
import {
  applyThemeToDocument,
  DEFAULT_THEME,
  persistTheme,
  readOnboardingDismissed,
  resolveInitialTheme,
  toggleTheme as flipStudioTheme,
  writeOnboardingDismissed,
  type StudioTheme,
} from "@/lib/ui/theme";
import {
  collectHierarchyAncestors,
  computeVisibleGraph,
  toggleCollapsedNodeId,
} from "@/lib/layout/subtree";
import { detectDocumentLanguage } from "@/lib/parsers/geometry";
import { PdfOcrError, runPdfOcrPipeline } from "@/lib/parsers/pdf-ocr-client";
import { inspectPdfMetadata, parsePdfDocument } from "@/lib/parsers/pdf-parser";
import { inspectPptxMetadata, parsePptxDocument } from "@/lib/parsers/pptx-parser";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import { REVIEW_STATUS_META } from "@/lib/ai/verification";
import type {
  AtlasDocument,
  AtlasEdgeRelation,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasViewport,
  DocumentFormat,
  DocumentMimeType,
  DocumentUnit,
  NodeReviewStatus,
  NormalizedRect,
  ParseProgress,
  SourceAnchor,
} from "@/types/atlas";

export type ReviewFilter = "all" | "unreviewed" | "needs_attention" | "verified";
export type ByokModalTab = "api-key" | "privacy";

export type ParseLifecycleStatus =
  | "idle"
  | "inspecting"
  | "parsing"
  | "error"
  | "cancelled";

export interface ParseState {
  status: ParseLifecycleStatus;
  fileName?: string;
  progress?: ParseProgress;
  error?: string;
  abortController: AbortController | null;
}

export type OcrLifecycleStatus =
  | "idle"
  | "running"
  | "complete"
  | "error"
  | "cancelled";

export interface OcrState {
  status: OcrLifecycleStatus;
  documentId: string | null;
  completed: number;
  total: number;
  currentPages: number[];
  phase?: string;
  errorCode?: AnalyzeErrorCode;
  errorMessage?: string;
  abortController: AbortController | null;
}

export type SynthesisLifecycleStatus =
  | "idle"
  | "streaming"
  | "complete"
  | "error"
  | "cancelled";

export interface SynthesisState {
  status: SynthesisLifecycleStatus;
  mode: AnalyzeMode;
  startedAt: number | null;
  elapsedMs: number;
  nodeCount: number;
  edgeCount: number;
  groundedAnchorCount: number;
  chunkCount: number;
  errorCode?: AnalyzeErrorCode;
  errorMessage?: string;
  errorResetAt?: string;
  abortController: AbortController | null;
}

export interface SoftLimitPrompt {
  file: File;
  format: DocumentFormat;
  mimeType: DocumentMimeType;
  contentHash: string;
  byteSize: number;
  totalUnits: number;
  reasons: string[];
  defaultRange: [number, number];
}

export interface StudioNoticeAction {
  label: string;
  type: "open-byok";
}

export interface StudioNotice {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  message: string;
  action?: StudioNoticeAction;
}

export interface IngestFileOptions {
  unitRange?: [number, number];
  bypassSoftLimit?: boolean;
  /** Internal optimization when metadata/hash were already inspected */
  precomputedHash?: string;
}

export interface GenerateAtlasOptions {
  mode?: AnalyzeMode;
  unitRange?: [number, number];
  focusNodeId?: string;
}

export type StudioRightTab = "canvas" | "outline" | "bench";
export type CompactActivePane = "reader" | "atlas";

export interface CanvasFocusTarget {
  nodeId: string;
  nonce: number;
}

export interface CanvasCommand {
  type: "fit" | "zoom-tier" | "fit-nodes";
  tier?: ZoomTier;
  nodeIds?: string[];
  nonce: number;
}

export interface ReaderCommand {
  type: "open-search" | "toggle-drawer" | "rotate-cw" | "fit-width";
  nonce: number;
}

export interface RelayoutOptions {
  resetPinned?: boolean;
  direction?: "RIGHT" | "DOWN";
}

interface AtlasStoreState {
  documents: AtlasDocument[];
  activeDocumentId: string | null;
  activeDocument: AtlasDocument | null;
  activeBlob: Blob | null;
  units: DocumentUnit[];
  crossSourceDocuments: AtlasDocument[];
  activeReaderDocumentId: string | null;
  graph: AtlasGraphRecord | null;
  collapsibleNodeIds: Record<string, true>;
  hiddenCountByParent: Record<string, number>;
  duplicateWarningsByNodeId: Record<string, DuplicateNodeWarning>;
  isDemoMode: boolean;
  isHydrating: boolean;
  isLayouting: boolean;
  graphHasSavedViewport: boolean;
  layoutNonce: number;
  rightPaneTab: StudioRightTab;
  compactActivePane: CompactActivePane;
  zoomTier: ZoomTier;
  zoomTierMode: ZoomTierMode;
  theme: StudioTheme;
  onboardingModalOpen: boolean;
  onboardingBannerVisible: boolean;
  canvasFocusTarget: CanvasFocusTarget | null;
  canvasCommand: CanvasCommand | null;
  readerCommand: ReaderCommand | null;
  readerRotationByDoc: Record<string, ReaderRotation>;
  parseState: ParseState;
  ocrState: OcrState;
  synthesisState: SynthesisState;
  expandingNodeId: string | null;
  softLimitPrompt: SoftLimitPrompt | null;
  activeUnitIndex: number;
  navigationNonce: number;
  activeAnchor: SourceAnchor | null;
  anchorPulseNonce: number;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  editingNodeId: string | null;
  graphHistory: GraphHistoryState;
  historyNonce: number;
  atlasLanguage: AtlasLanguage;
  hasByokKey: boolean;
  maskedByokKey: string | null;
  byokStorageMode: ByokStorageMode;
  freeTrialQuota: FreeTrialQuota | null;
  isLoadingQuota: boolean;
  byokModalOpen: boolean;
  byokModalTab: ByokModalTab;
  reviewMode: boolean;
  reviewFilter: ReviewFilter;
  crossAtlasModalOpen: boolean;
  commandPaletteOpen: boolean;
  notice: StudioNotice | null;

  hydrateWorkspace: () => Promise<void>;
  loadInstantDemo: (options?: { silent?: boolean; resetLayout?: boolean }) => Promise<void>;
  ingestFile: (file: File, options?: IngestFileOptions) => Promise<void>;
  confirmSoftLimitPrompt: (unitRange?: [number, number]) => Promise<void>;
  dismissSoftLimitPrompt: () => void;
  cancelParsing: () => void;
  selectDocument: (documentId: string) => Promise<void>;
  deleteDocument: (documentId: string) => Promise<void>;
  createCrossAtlasWorkspace: (
    documentIds: string[],
    title?: string,
  ) => Promise<boolean>;
  switchReaderDocument: (
    documentId: string,
    options?: { unitIndex?: number; anchor?: SourceAnchor },
  ) => Promise<void>;
  setRightPaneTab: (tab: StudioRightTab) => void;
  setCompactActivePane: (pane: CompactActivePane) => void;
  syncZoomTier: (zoom: number, resetHysteresis?: boolean) => void;
  setZoomTierMode: (mode: ZoomTierMode, currentZoom?: number) => void;
  setTheme: (theme: StudioTheme) => void;
  toggleTheme: () => void;
  setOnboardingModalOpen: (open: boolean) => void;
  dismissOnboardingBanner: () => void;
  requestCanvasFit: () => void;
  requestCanvasZoomTier: (tier: ZoomTier) => void;
  requestReaderCommand: (type: ReaderCommand["type"]) => void;
  rotateReaderDocumentCw: (documentId: string) => ReaderRotation;
  setActiveUnitIndex: (unitIndex: number) => void;
  jumpToUnit: (unitIndex: number) => void;
  focusAnchorInReader: (anchor: SourceAnchor) => Promise<void>;
  focusAnchor: (anchor: SourceAnchor) => void;
  focusAnchorFromNode: (nodeId: string, anchor: SourceAnchor) => void;
  openSourceLocation: (params: {
    documentId?: string | null;
    unitIndex: number;
    anchor?: SourceAnchor | null;
  }) => Promise<void>;
  focusNodeInCanvas: (nodeId: string, anchor?: SourceAnchor) => void;
  clearActiveAnchor: () => void;
  selectNode: (nodeId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  setEditingNodeId: (nodeId: string | null) => void;
  toggleNodeCollapse: (nodeId: string) => void;
  pinNodePosition: (nodeId: string, position: { x: number; y: number }) => void;
  updateCanvasViewport: (viewport: AtlasViewport) => void;
  relayoutGraph: (options?: RelayoutOptions) => Promise<void>;
  undoGraph: () => boolean;
  redoGraph: () => boolean;
  editNode: (nodeId: string, patch: AtlasNodeEditPatch) => boolean;
  setNodeReviewStatus: (nodeId: string, status: NodeReviewStatus) => boolean;
  toggleReviewMode: () => void;
  setReviewMode: (enabled: boolean) => void;
  setReviewFilter: (filter: ReviewFilter) => void;
  addManualNode: (
    input?: CreateAtlasNodeInput & { openEditor?: boolean },
  ) => string | null;
  deleteNode: (nodeId: string) => boolean;
  connectNodes: (
    source: string,
    target: string,
    relation?: AtlasEdgeRelation,
  ) => boolean;
  updateEdgeRelation: (edgeId: string, relation: AtlasEdgeRelation) => boolean;
  deleteEdge: (edgeId: string) => boolean;
  createNodeFromSelection: (params: {
    unitIndex: number;
    selectedText: string;
    fallbackRects?: readonly NormalizedRect[];
  }) => string | null;
  setAtlasLanguage: (language: AtlasLanguage) => void;
  setByokModalOpen: (open: boolean, tab?: ByokModalTab) => void;
  setByokModalTab: (tab: ByokModalTab) => void;
  setByokStorageMode: (mode: ByokStorageMode) => void;
  setCrossAtlasModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  saveByokKey: (apiKey: string, mode?: ByokStorageMode) => void;
  removeByokKey: () => void;
  fetchFreeTrialQuota: () => Promise<void>;
  generateAtlas: (options?: GenerateAtlasOptions) => Promise<void>;
  expandNode: (focusNodeId: string) => Promise<void>;
  runPdfOcr: (options?: { unitIndices?: number[] }) => Promise<void>;
  cancelPdfOcr: () => void;
  exportWorkspaceJson: () => boolean;
  exportWorkspaceMarkdown: () => boolean;
  exportWorkspaceSvg: () => boolean;
  exportWorkspacePng: () => Promise<boolean>;
  exportWorkspaceObsidianCanvas: () => boolean;
  exportWorkspaceAnkiCsv: () => boolean;
  importWorkspaceJson: (file: File) => Promise<boolean>;
  stopSynthesis: () => void;
  clearSynthesisError: () => void;
  clearNotice: () => void;
}

let noticeCounter = 1;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let layoutRequestSeq = 0;
let readerSwitchSeq = 0;

function cancelPendingGraphPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

function extractCollapsedNodeIds(graph: AtlasGraphRecord | null): string[] {
  if (!graph) return [];
  if (Array.isArray(graph.collapsedNodeIds)) {
    return Array.from(new Set(graph.collapsedNodeIds));
  }
  const inferred: string[] = [];
  for (const node of graph.nodes) {
    if (node.data.collapsed) inferred.push(node.id);
  }
  return inferred;
}

function deriveSubtreeMeta(graph: AtlasGraphRecord | null): {
  collapsibleNodeIds: Record<string, true>;
  hiddenCountByParent: Record<string, number>;
  duplicateWarningsByNodeId: Record<string, DuplicateNodeWarning>;
} {
  if (!graph || graph.nodes.length === 0) {
    return {
      collapsibleNodeIds: {},
      hiddenCountByParent: {},
      duplicateWarningsByNodeId: {},
    };
  }
  const visible = computeVisibleGraph(
    graph.nodes,
    graph.edges,
    extractCollapsedNodeIds(graph),
  );
  const collapsibleNodeIds: Record<string, true> = {};
  for (const id of visible.collapsibleNodeIds) {
    collapsibleNodeIds[id] = true;
  }
  const hiddenCountByParent: Record<string, number> = {};
  for (const [parentId, count] of visible.hiddenCountByParent.entries()) {
    hiddenCountByParent[parentId] = count;
  }
  const duplicateWarningsByNodeId = detectDuplicateNodes(graph.nodes).byNodeId;
  return {
    collapsibleNodeIds,
    hiddenCountByParent,
    duplicateWarningsByNodeId,
  };
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

function triggerBrowserDownload(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  triggerBrowserBlobDownload(blob, fileName);
}

function sanitizeGraphForStorage(graph: AtlasGraphRecord): AtlasGraphRecord {
  const validNodeIds = new Set(graph.nodes.map((n) => n.id));
  const collapsedNodeIds = extractCollapsedNodeIds(graph).filter((id) =>
    validNodeIds.has(id),
  );
  const collapsedSet = new Set(collapsedNodeIds);

  return {
    documentId: graph.documentId,
    version: Math.max(1, Math.round(graph.version)),
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: "atlas" as const,
      position: {
        x: Number.isFinite(node.position.x) ? Math.round(node.position.x) : 0,
        y: Number.isFinite(node.position.y) ? Math.round(node.position.y) : 0,
      },
      data: {
        ...node.data,
        collapsed: collapsedSet.has(node.id),
      },
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      type: "semantic" as const,
      source: edge.source,
      target: edge.target,
      data: edge.data,
    })),
    viewport: {
      x: Number.isFinite(graph.viewport.x) ? Math.round(graph.viewport.x * 100) / 100 : 0,
      y: Number.isFinite(graph.viewport.y) ? Math.round(graph.viewport.y * 100) / 100 : 0,
      zoom:
        Number.isFinite(graph.viewport.zoom) && graph.viewport.zoom > 0
          ? Math.round(graph.viewport.zoom * 1000) / 1000
          : 0.85,
    },
    collapsedNodeIds,
    updatedAt: Number.isFinite(graph.updatedAt) ? graph.updatedAt : Date.now(),
  };
}

function persistGraphNow(graph: AtlasGraphRecord): void {
  cancelPendingGraphPersist();
  const clean = sanitizeGraphForStorage(graph);
  void saveGraph(clean).catch(() => {
    // Ignore storage errors in restricted/private browser contexts
  });
}

function schedulePersistGraph(graph: AtlasGraphRecord, delayMs = 220): void {
  cancelPendingGraphPersist();
  const clean = sanitizeGraphForStorage(graph);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void saveGraph(clean).catch(() => {
      // Ignore storage errors in restricted/private browser contexts
    });
  }, delayMs);
}

/**
 * Merges incoming streamed nodes against the live canvas nodes so already-positioned
 * or manually pinned nodes keep their coordinates smoothly between debounced ELK passes.
 */
function mergePreservedNodePositions(
  incomingNodes: readonly AtlasFlowNode[],
  existingNodes: readonly AtlasFlowNode[] | undefined,
): AtlasFlowNode[] {
  if (!existingNodes || existingNodes.length === 0) {
    return [...incomingNodes];
  }
  const existingById = new Map<string, AtlasFlowNode>();
  for (const node of existingNodes) {
    existingById.set(node.id, node);
  }
  return incomingNodes.map((node) => {
    const prev = existingById.get(node.id);
    if (!prev) return node;
    const isPinned = prev.data.pinnedPosition === true;
    return {
      ...node,
      position: { ...prev.position },
      data: isPinned
        ? { ...node.data, pinnedPosition: true }
        : node.data,
    };
  });
}

function nextNotice(
  kind: StudioNotice["kind"],
  message: string,
  action?: StudioNoticeAction,
): StudioNotice {
  return action
    ? { id: noticeCounter++, kind, message, action }
    : { id: noticeCounter++, kind, message };
}

function patchQuotaRemaining(
  quota: FreeTrialQuota | null,
  mode: AnalyzeMode,
  remaining: number | undefined,
): FreeTrialQuota | null {
  if (!quota || remaining === undefined) return quota;
  const clamped = Math.max(0, remaining);
  return mode === "expand"
    ? { ...quota, remainingExpand: Math.min(quota.limitExpand, clamped) }
    : { ...quota, remainingGenerate: Math.min(quota.limitGenerate, clamped) };
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (err instanceof Error && err.name === "AbortError") return true;
  if (err instanceof AtlasSynthesisError && err.code === "ABORTED") return true;
  return false;
}

function stripFileExtension(fileName: string): string {
  return fileName.replace(/\.(pdf|pptx)$/i, "").trim() || fileName;
}

function createDocumentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `doc_${crypto.randomUUID()}`;
  }
  return `doc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function createCrossWorkspaceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cross_${crypto.randomUUID()}`;
  }
  return `cross_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function countGroundedAnchors(graph: AtlasGraphRecord | null): number {
  if (!graph) return 0;
  let total = 0;
  for (const node of graph.nodes) {
    total += node.data.anchors.length;
  }
  return total;
}

function buildIdleOcrState(documentId: string | null = null): OcrState {
  return {
    status: "idle",
    documentId,
    completed: 0,
    total: 0,
    currentPages: [],
    abortController: null,
  };
}

function buildIdleSynthesisState(graph: AtlasGraphRecord | null): SynthesisState {
  return {
    status: graph && graph.nodes.length > 0 ? "complete" : "idle",
    mode: "initial",
    startedAt: null,
    elapsedMs: 0,
    nodeCount: graph?.nodes.length ?? 0,
    edgeCount: graph?.edges.length ?? 0,
    groundedAnchorCount: countGroundedAnchors(graph),
    chunkCount: 0,
    abortController: null,
  };
}

export const useAtlasStore = create<AtlasStoreState>((set, get) => ({
  documents: [],
  activeDocumentId: null,
  activeDocument: null,
  activeBlob: null,
  units: [],
  crossSourceDocuments: [],
  activeReaderDocumentId: null,
  graph: null,
  collapsibleNodeIds: {},
  hiddenCountByParent: {},
  duplicateWarningsByNodeId: {},
  isDemoMode: false,
  isHydrating: true,
  isLayouting: false,
  graphHasSavedViewport: false,
  layoutNonce: 0,
  rightPaneTab: "canvas",
  compactActivePane: "atlas",
  zoomTier: "meso",
  zoomTierMode: "auto",
  theme: DEFAULT_THEME,
  onboardingModalOpen: false,
  onboardingBannerVisible: false,
  canvasFocusTarget: null,
  canvasCommand: null,
  readerCommand: null,
  readerRotationByDoc: {},
  parseState: { status: "idle", abortController: null },
  ocrState: buildIdleOcrState(null),
  synthesisState: buildIdleSynthesisState(null),
  expandingNodeId: null,
  softLimitPrompt: null,
  activeUnitIndex: 1,
  navigationNonce: 0,
  activeAnchor: null,
  anchorPulseNonce: 0,
  selectedNodeId: null,
  selectedEdgeId: null,
  editingNodeId: null,
  graphHistory: createGraphHistory(),
  historyNonce: 0,
  atlasLanguage: "auto",
  hasByokKey: false,
  maskedByokKey: null,
  byokStorageMode: "local",
  freeTrialQuota: null,
  isLoadingQuota: false,
  byokModalOpen: false,
  byokModalTab: "api-key",
  reviewMode: false,
  reviewFilter: "all",
  crossAtlasModalOpen: false,
  commandPaletteOpen: false,
  notice: null,

  hydrateWorkspace: async () => {
    const storedKey = getStoredGeminiApiKey();
    const storedKeyMode = getStoredGeminiApiKeyMode();
    const storedLanguage = getStoredAtlasLanguage();
    const initialTheme = resolveInitialTheme();
    applyThemeToDocument(initialTheme);
    const onboardingDismissed = readOnboardingDismissed();

    set({
      isHydrating: true,
      theme: initialTheme,
      onboardingBannerVisible: !onboardingDismissed,
      atlasLanguage: storedLanguage,
      hasByokKey: Boolean(storedKey),
      maskedByokKey: maskApiKey(storedKey),
      byokStorageMode: storedKeyMode,
    });

    if (!storedKey) {
      void get().fetchFreeTrialQuota();
    }

    try {
      const lastId = getLastActiveDocumentId();
      const workspace = await loadMostRecentWorkspace();

      // Open Instant Demo when IndexedDB has no user documents OR user explicitly left Demo active
      if (workspace.documents.length === 0 || lastId === INSTANT_DEMO_DOCUMENT_ID) {
        const demo = createInstantDemoBundle();
        const savedDemoGraph = await getGraph(INSTANT_DEMO_DOCUMENT_ID).catch(
          () => undefined,
        );

        let demoGraph: AtlasGraphRecord;
        let hasSavedViewport = false;
        if (savedDemoGraph && savedDemoGraph.nodes.length > 0) {
          demoGraph = savedDemoGraph;
          hasSavedViewport = true;
        } else {
          const layout = await computeAtlasLayout(
            demo.graph.nodes,
            demo.graph.edges,
          );
          demoGraph = {
            ...demo.graph,
            nodes: layout.nodes,
          };
        }

        const normalizedDemoGraph: AtlasGraphRecord = {
          ...demoGraph,
          collapsedNodeIds: extractCollapsedNodeIds(demoGraph),
        };

        set({
          documents: workspace.documents,
          activeDocumentId: demo.document.id,
          activeDocument: demo.document,
          activeBlob: null,
          units: demo.units,
          crossSourceDocuments: [],
          activeReaderDocumentId: null,
          graph: normalizedDemoGraph,
          ...deriveSubtreeMeta(normalizedDemoGraph),
          isDemoMode: true,
          graphHasSavedViewport: hasSavedViewport,
          zoomTier: resolveEffectiveZoomTier(
            normalizedDemoGraph.viewport.zoom,
            get().zoomTierMode,
          ),
          activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          selectedNodeId: normalizedDemoGraph.nodes[0]?.id ?? null,
          selectedEdgeId: null,
          editingNodeId: null,
          graphHistory: createGraphHistory(),
          synthesisState: buildIdleSynthesisState(normalizedDemoGraph),
          expandingNodeId: null,
          isHydrating: false,
        });
        return;
      }

      const firstUnit = workspace.units[0]?.unitIndex ?? 1;
      const normalizedRestoredGraph = workspace.graph
        ? {
            ...workspace.graph,
            collapsedNodeIds: extractCollapsedNodeIds(workspace.graph),
          }
        : null;

      set({
        documents: workspace.documents,
        activeDocumentId: workspace.activeDocument?.id ?? null,
        activeDocument: workspace.activeDocument,
        activeBlob: workspace.activeBlob,
        units: workspace.units,
        crossSourceDocuments: workspace.crossSourceDocuments ?? [],
        activeReaderDocumentId: workspace.activeReaderDocumentId ?? null,
        graph: normalizedRestoredGraph,
        ...deriveSubtreeMeta(normalizedRestoredGraph),
        isDemoMode: false,
        graphHasSavedViewport: Boolean(normalizedRestoredGraph),
        zoomTier: normalizedRestoredGraph
          ? resolveEffectiveZoomTier(
              normalizedRestoredGraph.viewport.zoom,
              get().zoomTierMode,
            )
          : resolveEffectiveZoomTier(0.8, get().zoomTierMode),
        activeUnitIndex: firstUnit,
        activeAnchor: null,
        selectedNodeId: normalizedRestoredGraph?.nodes[0]?.id ?? null,
        selectedEdgeId: null,
        editingNodeId: null,
        graphHistory: createGraphHistory(),
        synthesisState: buildIdleSynthesisState(normalizedRestoredGraph),
        expandingNodeId: null,
        isHydrating: false,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể khôi phục workspace từ IndexedDB.";
      set({
        isHydrating: false,
        notice: nextNotice("error", message),
      });
    }
  },

  loadInstantDemo: async (options) => {
    get().parseState.abortController?.abort();
    get().ocrState.abortController?.abort();
    get().synthesisState.abortController?.abort();
    cancelPendingGraphPersist();

    const demo = createInstantDemoBundle();
    setLastActiveDocumentId(INSTANT_DEMO_DOCUMENT_ID);

    const savedDemoGraph = options?.resetLayout
      ? undefined
      : await getGraph(INSTANT_DEMO_DOCUMENT_ID).catch(() => undefined);

    let demoGraph: AtlasGraphRecord;
    let hasSavedViewport = false;
    if (savedDemoGraph && savedDemoGraph.nodes.length > 0) {
      demoGraph = savedDemoGraph;
      hasSavedViewport = true;
    } else {
      const layout = await computeAtlasLayout(demo.graph.nodes, demo.graph.edges);
      demoGraph = {
        ...demo.graph,
        nodes: layout.nodes,
      };
    }

    const normalizedDemoGraph: AtlasGraphRecord = {
      ...demoGraph,
      collapsedNodeIds: extractCollapsedNodeIds(demoGraph),
    };

    set((state) => ({
      activeDocumentId: demo.document.id,
      activeDocument: demo.document,
      activeBlob: null,
      units: demo.units,
      crossSourceDocuments: [],
      activeReaderDocumentId: null,
      graph: normalizedDemoGraph,
      ...deriveSubtreeMeta(normalizedDemoGraph),
      isDemoMode: true,
      graphHasSavedViewport: hasSavedViewport,
      layoutNonce: hasSavedViewport ? state.layoutNonce : state.layoutNonce + 1,
      zoomTier: resolveEffectiveZoomTier(
        normalizedDemoGraph.viewport.zoom,
        state.zoomTierMode,
      ),
      softLimitPrompt: null,
      parseState: { status: "idle", abortController: null },
      ocrState: buildIdleOcrState(demo.document.id),
      synthesisState: buildIdleSynthesisState(normalizedDemoGraph),
      expandingNodeId: null,
      activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
      navigationNonce: state.navigationNonce + 1,
      activeAnchor: null,
      selectedNodeId: normalizedDemoGraph.nodes[0]?.id ?? null,
      selectedEdgeId: null,
      editingNodeId: null,
      graphHistory: createGraphHistory(),
      notice: options?.silent
        ? state.notice
        : nextNotice(
            "info",
            "Đã mở Instant Demo (0 API call) — bấm vào bất kỳ chip trích dẫn màu Archival Amber nào để kiểm chứng highlight 0..1.",
          ),
    }));
  },

  ingestFile: async (file: File, options?: IngestFileOptions) => {
    const detected = detectFileFormat(file.name, file.type);
    if (!detected) {
      set({
        notice: nextNotice(
          "error",
          `Định dạng chưa hỗ trợ (${file.name}). V1 chỉ hỗ trợ tệp .pdf và .pptx.`,
        ),
      });
      return;
    }

    // Cancel any previous in-flight parse, OCR, or synthesis cleanly
    get().parseState.abortController?.abort();
    get().ocrState.abortController?.abort();
    get().synthesisState.abortController?.abort();

    const abortController = new AbortController();
    set({
      softLimitPrompt: null,
      parseState: {
        status: "inspecting",
        fileName: file.name,
        progress: { current: 0, total: 1, phase: "Kiểm tra tệp & mã SHA-256" },
        abortController,
      },
    });

    try {
      const buffer = await file.arrayBuffer();
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const contentHash =
        options?.precomputedHash ?? (await computeContentHash(buffer));
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      // Deduplicate identical files unless the user explicitly requested a custom unitRange
      const existing = await findDocumentByContentHash(contentHash);
      if (existing && !options?.unitRange && !options?.bypassSoftLimit) {
        await touchDocument(existing.id);
        setLastActiveDocumentId(existing.id);
        const [documents, blob, units, existingGraph] = await Promise.all([
          listDocuments(),
          getDocumentBlob(existing.id),
          getDocumentUnits(existing.id),
          getGraph(existing.id),
        ]);
        const freshDoc = documents.find((d) => d.id === existing.id) ?? existing;

        const normalizedExistingGraph = existingGraph
          ? {
              ...existingGraph,
              collapsedNodeIds: extractCollapsedNodeIds(existingGraph),
            }
          : null;

        set({
          documents,
          activeDocumentId: freshDoc.id,
          activeDocument: freshDoc,
          activeBlob: blob ?? null,
          units,
          crossSourceDocuments: [],
          activeReaderDocumentId: null,
          graph: normalizedExistingGraph,
          ...deriveSubtreeMeta(normalizedExistingGraph),
          isDemoMode: false,
          graphHasSavedViewport: Boolean(normalizedExistingGraph),
          zoomTier: normalizedExistingGraph
            ? resolveEffectiveZoomTier(
                normalizedExistingGraph.viewport.zoom,
                get().zoomTierMode,
              )
            : resolveEffectiveZoomTier(0.8, get().zoomTierMode),
          activeUnitIndex: units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          selectedNodeId: normalizedExistingGraph?.nodes[0]?.id ?? null,
          selectedEdgeId: null,
          editingNodeId: null,
          graphHistory: createGraphHistory(),
          parseState: { status: "idle", abortController: null },
          ocrState: buildIdleOcrState(freshDoc.id),
          synthesisState: buildIdleSynthesisState(normalizedExistingGraph),
          expandingNodeId: null,
          notice: nextNotice(
            "info",
            `Tệp "${freshDoc.fileName}" đã có sẵn trong IndexedDB (trùng SHA-256) — đã mở bản đã lưu.`,
          ),
        });
        return;
      }

      // Inspect total page/slide count to enforce V1 soft limits before heavy extraction
      if (!options?.unitRange && !options?.bypassSoftLimit) {
        const totalUnits =
          detected.format === "pdf"
            ? (await inspectPdfMetadata(buffer, abortController.signal)).pageCount
            : (await inspectPptxMetadata(buffer)).slideCount;

        if (abortController.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }

        const evaluation = evaluateSoftLimits({
          format: detected.format,
          byteSize: file.size,
          unitCount: totalUnits,
        });

        if (evaluation.exceeded) {
          set({
            parseState: { status: "idle", abortController: null },
            softLimitPrompt: {
              file,
              format: detected.format,
              mimeType: detected.mimeType,
              contentHash,
              byteSize: file.size,
              totalUnits,
              reasons: evaluation.reasons,
              defaultRange: evaluation.defaultRange,
            },
          });
          return;
        }
      }

      set({
        parseState: {
          status: "parsing",
          fileName: file.name,
          progress: {
            current: 0,
            total: 1,
            phase:
              detected.format === "pdf"
                ? "Đang phân tích văn bản & tọa độ PDF"
                : "Đang giải nén OOXML PPTX",
          },
          abortController,
        },
      });

      const onProgress = (progress: ParseProgress) => {
        set((state) => {
          if (state.parseState.abortController !== abortController) {
            return state;
          }
          return {
            parseState: {
              ...state.parseState,
              status: "parsing",
              progress,
            },
          };
        });
      };

      const parsed =
        detected.format === "pdf"
          ? await parsePdfDocument(buffer, {
              signal: abortController.signal,
              onProgress,
              unitRange: options?.unitRange,
            })
          : await parsePptxDocument(buffer, {
              signal: abortController.signal,
              onProgress,
              unitRange: options?.unitRange,
            });

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const now = Date.now();
      const docId = existing ? existing.id : createDocumentId();
      const title =
        parsed.outline[0]?.title ||
        parsed.units[0]?.heading ||
        stripFileExtension(file.name);

      const scanDetection =
        detected.format === "pdf" ? detectScannedUnits(parsed.units) : null;
      const hasScannedPages = Boolean(
        scanDetection && scanDetection.scannedIndices.length > 0,
      );

      const atlasDoc: AtlasDocument = {
        id: docId,
        title,
        fileName: file.name,
        format: detected.format,
        mimeType: detected.mimeType,
        byteSize: file.size,
        contentHash,
        unitCount: parsed.units.length,
        language: parsed.language,
        parseStatus: "ready",
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        outline: parsed.outline,
        ...(hasScannedPages ? { isScanned: true, ocrProcessed: false } : {}),
      };

      const blob = new Blob([buffer], { type: detected.mimeType });
      await saveDocumentBundle(atlasDoc, blob, parsed.units);
      setLastActiveDocumentId(atlasDoc.id);

      const [documents, existingGraph] = await Promise.all([
        listDocuments(),
        existing ? getGraph(existing.id) : Promise.resolve(undefined),
      ]);
      const firstUnitIndex = parsed.units[0]?.unitIndex ?? 1;

      const normalizedExistingGraph = existingGraph
        ? {
            ...existingGraph,
            collapsedNodeIds: extractCollapsedNodeIds(existingGraph),
          }
        : null;

      set({
        documents,
        activeDocumentId: atlasDoc.id,
        activeDocument: atlasDoc,
        activeBlob: blob,
        units: parsed.units,
        crossSourceDocuments: [],
        activeReaderDocumentId: null,
        graph: normalizedExistingGraph,
        ...deriveSubtreeMeta(normalizedExistingGraph),
        isDemoMode: false,
        graphHasSavedViewport: Boolean(normalizedExistingGraph),
        zoomTier: normalizedExistingGraph
          ? resolveEffectiveZoomTier(
              normalizedExistingGraph.viewport.zoom,
              get().zoomTierMode,
            )
          : resolveEffectiveZoomTier(0.8, get().zoomTierMode),
        activeUnitIndex: firstUnitIndex,
        activeAnchor: null,
        selectedNodeId: normalizedExistingGraph?.nodes[0]?.id ?? null,
        selectedEdgeId: null,
        editingNodeId: null,
        graphHistory: createGraphHistory(),
        parseState: { status: "idle", abortController: null },
        ocrState: buildIdleOcrState(atlasDoc.id),
        synthesisState: buildIdleSynthesisState(normalizedExistingGraph),
        expandingNodeId: null,
        notice: nextNotice(
          "success",
          `Đã phân tích ${parsed.units.length} ${detected.format === "pdf" ? "trang" : "slide"} từ "${file.name}" và lưu cục bộ vào IndexedDB.`,
        ),
      });
    } catch (error) {
      if (isAbortError(error)) {
        set((state) => ({
          parseState:
            state.parseState.abortController === abortController
              ? {
                  status: "cancelled",
                  fileName: file.name,
                  abortController: null,
                }
              : state.parseState,
          notice: nextNotice("warning", `Đã hủy phân tích tệp "${file.name}".`),
        }));
        return;
      }

      const message =
        error instanceof Error ? error.message : "Lỗi không xác định khi phân tích tệp.";
      set({
        parseState: {
          status: "error",
          fileName: file.name,
          error: message,
          abortController: null,
        },
        notice: nextNotice("error", `Không thể đọc "${file.name}": ${message}`),
      });
    }
  },

  confirmSoftLimitPrompt: async (unitRange?: [number, number]) => {
    const prompt = get().softLimitPrompt;
    if (!prompt) return;
    set({ softLimitPrompt: null });
    await get().ingestFile(prompt.file, {
      unitRange,
      bypassSoftLimit: true,
      precomputedHash: prompt.contentHash,
    });
  },

  dismissSoftLimitPrompt: () => {
    set({ softLimitPrompt: null });
  },

  cancelParsing: () => {
    get().parseState.abortController?.abort();
  },

  selectDocument: async (documentId: string) => {
    try {
      get().ocrState.abortController?.abort();
      get().synthesisState.abortController?.abort();
      cancelPendingGraphPersist();

      const doc = await getDocument(documentId);
      if (!doc) return;

      await touchDocument(documentId);
      setLastActiveDocumentId(documentId);

      const [documents, graph] = await Promise.all([
        listDocuments(),
        getGraph(documentId),
      ]);
      const freshDoc = documents.find((d) => d.id === documentId) ?? doc;

      let blob: Blob | null = null;
      let units: DocumentUnit[] = [];
      let crossSourceDocuments: AtlasDocument[] = [];
      let activeReaderDocumentId: string | null = null;

      if (
        freshDoc.workspaceKind === "cross" &&
        freshDoc.sourceDocumentIds &&
        freshDoc.sourceDocumentIds.length > 0
      ) {
        crossSourceDocuments = await resolveCrossSourceDocuments(
          freshDoc.sourceDocumentIds,
        );
        const firstSourceId = crossSourceDocuments[0]?.id ?? null;
        activeReaderDocumentId = firstSourceId;
        if (firstSourceId) {
          const bundle = await loadSourceReaderBundle(firstSourceId);
          blob = bundle.blob;
          units = bundle.units;
        }
      } else {
        const [loadedBlob, loadedUnits] = await Promise.all([
          getDocumentBlob(documentId),
          getDocumentUnits(documentId),
        ]);
        blob = loadedBlob ?? null;
        units = loadedUnits;
      }

      const normalizedGraph = graph
        ? { ...graph, collapsedNodeIds: extractCollapsedNodeIds(graph) }
        : null;

      set((state) => ({
        documents,
        activeDocumentId: freshDoc.id,
        activeDocument: freshDoc,
        activeBlob: blob,
        units,
        crossSourceDocuments,
        activeReaderDocumentId,
        graph: normalizedGraph,
        ...deriveSubtreeMeta(normalizedGraph),
        isDemoMode: false,
        graphHasSavedViewport: Boolean(normalizedGraph),
        zoomTier: normalizedGraph
          ? resolveEffectiveZoomTier(
              normalizedGraph.viewport.zoom,
              state.zoomTierMode,
            )
          : resolveEffectiveZoomTier(0.8, state.zoomTierMode),
        activeUnitIndex: units[0]?.unitIndex ?? 1,
        navigationNonce: state.navigationNonce + 1,
        activeAnchor: null,
        selectedNodeId: normalizedGraph?.nodes[0]?.id ?? null,
        selectedEdgeId: null,
        editingNodeId: null,
        graphHistory: createGraphHistory(),
        ocrState: buildIdleOcrState(freshDoc.id),
        synthesisState: buildIdleSynthesisState(normalizedGraph),
        expandingNodeId: null,
      }));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể mở tài liệu đã chọn.";
      set({ notice: nextNotice("error", message) });
    }
  },

  deleteDocument: async (documentId: string) => {
    try {
      const target = get().documents.find((d) => d.id === documentId);
      if (get().activeDocumentId === documentId) {
        get().ocrState.abortController?.abort();
        get().synthesisState.abortController?.abort();
        cancelPendingGraphPersist();
      }

      await deleteDocumentFromDb(documentId);
      const remaining = await listDocuments();

      if (get().activeDocumentId === documentId) {
        if (remaining.length > 0) {
          const nextDoc = remaining[0];
          setLastActiveDocumentId(nextDoc.id);
          const graph = await getGraph(nextDoc.id);
          let blob: Blob | null = null;
          let units: DocumentUnit[] = [];
          let crossSourceDocuments: AtlasDocument[] = [];
          let activeReaderDocumentId: string | null = null;

          if (
            nextDoc.workspaceKind === "cross" &&
            nextDoc.sourceDocumentIds &&
            nextDoc.sourceDocumentIds.length > 0
          ) {
            crossSourceDocuments = await resolveCrossSourceDocuments(
              nextDoc.sourceDocumentIds,
            );
            activeReaderDocumentId = crossSourceDocuments[0]?.id ?? null;
            if (activeReaderDocumentId) {
              const bundle = await loadSourceReaderBundle(activeReaderDocumentId);
              blob = bundle.blob;
              units = bundle.units;
            }
          } else {
            const [loadedBlob, loadedUnits] = await Promise.all([
              getDocumentBlob(nextDoc.id),
              getDocumentUnits(nextDoc.id),
            ]);
            blob = loadedBlob ?? null;
            units = loadedUnits;
          }

          const normalizedNextGraph = graph
            ? { ...graph, collapsedNodeIds: extractCollapsedNodeIds(graph) }
            : null;
          set({
            documents: remaining,
            activeDocumentId: nextDoc.id,
            activeDocument: nextDoc,
            activeBlob: blob,
            units,
            crossSourceDocuments,
            activeReaderDocumentId,
            graph: normalizedNextGraph,
            ...deriveSubtreeMeta(normalizedNextGraph),
            isDemoMode: false,
            graphHasSavedViewport: Boolean(normalizedNextGraph),
            zoomTier: normalizedNextGraph
              ? resolveEffectiveZoomTier(
                  normalizedNextGraph.viewport.zoom,
                  get().zoomTierMode,
                )
              : resolveEffectiveZoomTier(0.8, get().zoomTierMode),
            activeUnitIndex: units[0]?.unitIndex ?? 1,
            activeAnchor: null,
            selectedNodeId: normalizedNextGraph?.nodes[0]?.id ?? null,
            selectedEdgeId: null,
            editingNodeId: null,
            graphHistory: createGraphHistory(),
            ocrState: buildIdleOcrState(nextDoc.id),
            synthesisState: buildIdleSynthesisState(normalizedNextGraph),
            expandingNodeId: null,
            notice: nextNotice(
              "info",
              `Đã xóa "${target?.fileName ?? documentId}" khỏi IndexedDB.`,
            ),
          });
        } else {
          setLastActiveDocumentId(null);
          set({
            documents: [],
            activeDocumentId: null,
            activeDocument: null,
            activeBlob: null,
            units: [],
            crossSourceDocuments: [],
            activeReaderDocumentId: null,
            graph: null,
            collapsibleNodeIds: {},
            hiddenCountByParent: {},
            isDemoMode: false,
            activeUnitIndex: 1,
            activeAnchor: null,
            selectedNodeId: null,
            selectedEdgeId: null,
            editingNodeId: null,
            graphHistory: createGraphHistory(),
            ocrState: buildIdleOcrState(null),
            synthesisState: buildIdleSynthesisState(null),
            expandingNodeId: null,
            notice: nextNotice(
              "info",
              `Đã xóa "${target?.fileName ?? documentId}" khỏi IndexedDB.`,
            ),
          });
        }
      } else {
        set((state) => ({
          documents: remaining,
          crossSourceDocuments: state.crossSourceDocuments.filter(
            (d) => d.id !== documentId,
          ),
          notice: nextNotice(
            "info",
            `Đã xóa "${target?.fileName ?? documentId}" khỏi IndexedDB.`,
          ),
        }));
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể xóa tài liệu.";
      set({ notice: nextNotice("error", message) });
    }
  },

  createCrossAtlasWorkspace: async (documentIds: string[], title?: string) => {
    const uniqueIds = Array.from(
      new Set(documentIds.map((id) => id.trim()).filter(Boolean)),
    );

    if (
      uniqueIds.length < CROSS_ATLAS_MIN_SOURCES ||
      uniqueIds.length > CROSS_ATLAS_MAX_SOURCES
    ) {
      set({
        notice: nextNotice(
          "warning",
          `Hãy chọn từ ${CROSS_ATLAS_MIN_SOURCES} đến ${CROSS_ATLAS_MAX_SOURCES} tài liệu nguồn để tạo Cross-Atlas.`,
        ),
      });
      return false;
    }

    try {
      const loadedBundles = await Promise.all(
        uniqueIds.map((id) => loadSourceReaderBundle(id)),
      );

      const validSources: Array<{
        document: AtlasDocument;
        blob: Blob | null;
        units: DocumentUnit[];
      }> = [];
      for (const bundle of loadedBundles) {
        if (
          bundle.document &&
          bundle.document.workspaceKind !== "cross" &&
          bundle.units.length > 0
        ) {
          validSources.push({
            document: bundle.document,
            blob: bundle.blob,
            units: bundle.units,
          });
        }
      }

      if (validSources.length < CROSS_ATLAS_MIN_SOURCES) {
        set({
          notice: nextNotice(
            "error",
            "Không đủ tài liệu nguồn hợp lệ có nội dung để đối chiếu Cross-Atlas.",
          ),
        });
        return false;
      }

      get().parseState.abortController?.abort();
      get().ocrState.abortController?.abort();
      get().synthesisState.abortController?.abort();
      cancelPendingGraphPersist();

      const now = Date.now();
      const firstDoc = validSources[0].document;
      const defaultTitle =
        validSources.length === 2
          ? `${validSources[0].document.title} × ${validSources[1].document.title}`
          : `${validSources[0].document.title} × ${validSources[1].document.title} (+${validSources.length - 2})`;
      const workspaceTitle = (title?.trim() || defaultTitle).slice(0, 140);
      const totalUnitCount = validSources.reduce(
        (acc, src) => acc + src.units.length,
        0,
      );
      const totalByteSize = validSources.reduce(
        (acc, src) => acc + src.document.byteSize,
        0,
      );
      const sourceIds = validSources.map((src) => src.document.id);

      const crossDocument: AtlasDocument = {
        id: createCrossWorkspaceId(),
        title: workspaceTitle,
        fileName: `${workspaceTitle} (Cross-Atlas)`,
        format: firstDoc.format,
        mimeType: firstDoc.mimeType,
        byteSize: totalByteSize,
        contentHash: `cross:${sourceIds.join("+")}:${now}`,
        unitCount: totalUnitCount,
        language: firstDoc.language || "vi",
        parseStatus: "ready",
        createdAt: now,
        updatedAt: now,
        outline: [],
        workspaceKind: "cross",
        sourceDocumentIds: sourceIds,
      };

      // Save metadata & sourceDocumentIds references only — never duplicate heavy blobs/units
      await saveCrossAtlasDocument(crossDocument);
      setLastActiveDocumentId(crossDocument.id);
      const documents = await listDocuments();

      const firstSource = validSources[0];
      set((state) => ({
        documents,
        activeDocumentId: crossDocument.id,
        activeDocument: crossDocument,
        activeBlob: firstSource.blob,
        units: firstSource.units,
        crossSourceDocuments: validSources.map((s) => s.document),
        activeReaderDocumentId: firstSource.document.id,
        graph: null,
        collapsibleNodeIds: {},
        hiddenCountByParent: {},
        isDemoMode: false,
        graphHasSavedViewport: false,
        rightPaneTab: "canvas",
        compactActivePane: "atlas",
        zoomTier: resolveEffectiveZoomTier(0.8, state.zoomTierMode),
        softLimitPrompt: null,
        crossAtlasModalOpen: false,
        parseState: { status: "idle", abortController: null },
        ocrState: buildIdleOcrState(crossDocument.id),
        synthesisState: buildIdleSynthesisState(null),
        expandingNodeId: null,
        activeUnitIndex: firstSource.units[0]?.unitIndex ?? 1,
        navigationNonce: state.navigationNonce + 1,
        activeAnchor: null,
        selectedNodeId: null,
        selectedEdgeId: null,
        editingNodeId: null,
        graphHistory: createGraphHistory(),
      }));

      await get().generateAtlas({ mode: "cross" });
      return true;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể khởi tạo không gian đối chiếu Cross-Atlas.";
      set({ notice: nextNotice("error", message) });
      return false;
    }
  },

  switchReaderDocument: async (
    documentId: string,
    options?: { unitIndex?: number; anchor?: SourceAnchor },
  ) => {
    const seq = ++readerSwitchSeq;
    try {
      const bundle = await loadSourceReaderBundle(documentId);
      if (seq !== readerSwitchSeq) return;
      if (!bundle.document || bundle.units.length === 0) return;

      const requestedIndex =
        options?.anchor?.unitIndex ?? options?.unitIndex ?? bundle.units[0].unitIndex;
      const exactUnit = bundle.units.find((u) => u.unitIndex === requestedIndex);
      const targetUnitIndex = exactUnit
        ? exactUnit.unitIndex
        : bundle.units[0].unitIndex;

      set((state) => ({
        activeReaderDocumentId: bundle.document!.id,
        activeBlob: bundle.blob,
        units: bundle.units,
        activeUnitIndex: targetUnitIndex,
        navigationNonce: state.navigationNonce + 1,
        ...(options?.anchor
          ? {
              activeAnchor: options.anchor,
              anchorPulseNonce: state.anchorPulseNonce + 1,
              compactActivePane: "reader" as const,
            }
          : {
              activeAnchor:
                state.activeAnchor &&
                state.activeAnchor.documentId &&
                state.activeAnchor.documentId !== bundle.document!.id
                  ? null
                  : state.activeAnchor,
            }),
      }));
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể chuyển tài liệu trong Source Reader.";
      set({ notice: nextNotice("error", message) });
    }
  },

  setRightPaneTab: (tab: StudioRightTab) => {
    set({ rightPaneTab: tab, compactActivePane: "atlas" });
  },

  setCompactActivePane: (pane: CompactActivePane) => {
    set({ compactActivePane: pane });
  },

  syncZoomTier: (zoom: number, resetHysteresis = false) => {
    set((state) => {
      const nextTier = resolveEffectiveZoomTier(
        zoom,
        state.zoomTierMode,
        resetHysteresis ? undefined : state.zoomTier,
      );
      if (nextTier === state.zoomTier) return state;
      return { zoomTier: nextTier };
    });
  },

  setZoomTierMode: (mode: ZoomTierMode, currentZoom?: number) => {
    set((state) => {
      const nextTier =
        mode === "auto"
          ? currentZoom !== undefined
            ? resolveZoomTier(currentZoom)
            : state.zoomTier
          : mode;
      return {
        zoomTierMode: mode,
        zoomTier: nextTier,
      };
    });
  },

  setTheme: (theme: StudioTheme) => {
    applyThemeToDocument(theme);
    persistTheme(theme);
    set({ theme });
  },

  toggleTheme: () => {
    const next = flipStudioTheme(get().theme);
    applyThemeToDocument(next);
    persistTheme(next);
    set({ theme: next });
  },

  setOnboardingModalOpen: (open: boolean) => {
    if (open) {
      set({ onboardingModalOpen: true });
    } else {
      writeOnboardingDismissed(true);
      set({ onboardingModalOpen: false, onboardingBannerVisible: false });
    }
  },

  dismissOnboardingBanner: () => {
    writeOnboardingDismissed(true);
    set({ onboardingBannerVisible: false });
  },

  requestCanvasFit: () => {
    set((state) => ({
      rightPaneTab: "canvas",
      compactActivePane: "atlas",
      canvasCommand: {
        type: "fit",
        nonce: (state.canvasCommand?.nonce ?? 0) + 1,
      },
    }));
  },

  requestCanvasZoomTier: (tier: ZoomTier) => {
    set((state) => ({
      rightPaneTab: "canvas",
      compactActivePane: "atlas",
      zoomTierMode: "auto",
      zoomTier: tier,
      canvasCommand: {
        type: "zoom-tier",
        tier,
        nonce: (state.canvasCommand?.nonce ?? 0) + 1,
      },
    }));
  },

  requestReaderCommand: (type: ReaderCommand["type"]) => {
    set((state) => ({
      compactActivePane: "reader",
      readerCommand: {
        type,
        nonce: (state.readerCommand?.nonce ?? 0) + 1,
      },
    }));
  },

  rotateReaderDocumentCw: (documentId: string) => {
    const current = get().readerRotationByDoc[documentId] ?? 0;
    const next = normalizeRotation(current + 90);
    set((state) => ({
      readerRotationByDoc: {
        ...state.readerRotationByDoc,
        [documentId]: next,
      },
    }));
    return next;
  },

  setActiveUnitIndex: (unitIndex: number) => {
    const units = get().units;
    if (units.length === 0) return;
    const exact = units.find((u) => u.unitIndex === unitIndex);
    if (exact) {
      set({ activeUnitIndex: exact.unitIndex });
      return;
    }
    const minIdx = units[0].unitIndex;
    const maxIdx = units[units.length - 1].unitIndex;
    const clamped = Math.max(minIdx, Math.min(maxIdx, unitIndex));
    set({ activeUnitIndex: clamped });
  },

  jumpToUnit: (unitIndex: number) => {
    const units = get().units;
    if (units.length === 0) return;
    const exact = units.find((u) => u.unitIndex === unitIndex);
    const minIdx = units[0].unitIndex;
    const maxIdx = units[units.length - 1].unitIndex;
    const target = exact
      ? exact.unitIndex
      : Math.max(minIdx, Math.min(maxIdx, unitIndex));
    set((state) => ({
      activeUnitIndex: target,
      navigationNonce: state.navigationNonce + 1,
      compactActivePane: "reader",
    }));
  },

  focusAnchorInReader: async (anchor: SourceAnchor) => {
    const state = get();
    const isCross = state.activeDocument?.workspaceKind === "cross";
    if (
      isCross &&
      anchor.documentId &&
      anchor.documentId !== state.activeReaderDocumentId
    ) {
      await get().switchReaderDocument(anchor.documentId, {
        unitIndex: anchor.unitIndex,
        anchor,
      });
      return;
    }

    set((prev) => ({
      activeUnitIndex: anchor.unitIndex,
      navigationNonce: prev.navigationNonce + 1,
      activeAnchor: anchor,
      anchorPulseNonce: prev.anchorPulseNonce + 1,
      compactActivePane: "reader",
    }));
  },

  focusAnchor: (anchor: SourceAnchor) => {
    void get().focusAnchorInReader(anchor);
  },

  focusAnchorFromNode: (nodeId: string, anchor: SourceAnchor) => {
    set({ selectedNodeId: nodeId });
    void get().focusAnchorInReader(anchor);
  },

  openSourceLocation: async ({ documentId, unitIndex, anchor }) => {
    if (anchor) {
      await get().focusAnchorInReader(anchor);
      return;
    }

    const state = get();
    const isCross = state.activeDocument?.workspaceKind === "cross";
    if (
      isCross &&
      documentId &&
      documentId !== state.activeReaderDocumentId
    ) {
      await get().switchReaderDocument(documentId, { unitIndex });
      return;
    }

    get().jumpToUnit(unitIndex);
  },

  focusNodeInCanvas: (nodeId: string, anchor?: SourceAnchor) => {
    const currentGraph = get().graph;
    let updatedGraphForPersist: AtlasGraphRecord | null = null;

    if (currentGraph) {
      const currentCollapsed = extractCollapsedNodeIds(currentGraph);
      if (currentCollapsed.length > 0) {
        const ancestors = new Set(
          collectHierarchyAncestors(currentGraph.edges, nodeId),
        );
        const nextCollapsed = currentCollapsed.filter((id) => !ancestors.has(id));
        if (nextCollapsed.length !== currentCollapsed.length) {
          const nextCollapsedSet = new Set(nextCollapsed);
          updatedGraphForPersist = {
            ...currentGraph,
            collapsedNodeIds: nextCollapsed,
            nodes: currentGraph.nodes.map((node) => ({
              ...node,
              data: {
                ...node.data,
                collapsed: nextCollapsedSet.has(node.id),
              },
            })),
            updatedAt: Date.now(),
          };
        }
      }
    }

    const currentState = get();
    const needsCrossReaderSwitch = Boolean(
      anchor &&
        currentState.activeDocument?.workspaceKind === "cross" &&
        anchor.documentId &&
        anchor.documentId !== currentState.activeReaderDocumentId,
    );

    set((state) => ({
      ...(updatedGraphForPersist
        ? {
            graph: updatedGraphForPersist,
            ...deriveSubtreeMeta(updatedGraphForPersist),
          }
        : {}),
      selectedNodeId: nodeId,
      selectedEdgeId: null,
      rightPaneTab: "canvas",
      compactActivePane: "atlas",
      canvasFocusTarget: {
        nodeId,
        nonce: (state.canvasFocusTarget?.nonce ?? 0) + 1,
      },
      ...(anchor && !needsCrossReaderSwitch
        ? {
            activeUnitIndex: anchor.unitIndex,
            activeAnchor: anchor,
            anchorPulseNonce: state.anchorPulseNonce + 1,
          }
        : {}),
    }));

    if (anchor && needsCrossReaderSwitch) {
      void get().focusAnchorInReader(anchor);
    }

    if (updatedGraphForPersist) {
      persistGraphNow(updatedGraphForPersist);
    }
  },

  clearActiveAnchor: () => {
    set({ activeAnchor: null });
  },

  selectNode: (nodeId: string | null) => {
    set((state) => ({
      selectedNodeId: nodeId,
      ...(nodeId !== null ? { selectedEdgeId: null } : {}),
      ...(state.editingNodeId && state.editingNodeId !== nodeId
        ? { editingNodeId: null }
        : {}),
    }));
  },

  selectEdge: (edgeId: string | null) => {
    set((state) => ({
      selectedEdgeId: edgeId,
      ...(edgeId !== null
        ? { selectedNodeId: null, editingNodeId: null }
        : { editingNodeId: state.editingNodeId }),
    }));
  },

  setEditingNodeId: (nodeId: string | null) => {
    set((state) => {
      if (nodeId === null) {
        return { editingNodeId: null };
      }
      const exists = state.graph?.nodes.some((n) => n.id === nodeId);
      if (!exists) return state;
      return {
        editingNodeId: nodeId,
        selectedNodeId: nodeId,
        selectedEdgeId: null,
      };
    });
  },

  toggleNodeCollapse: (nodeId: string) => {
    const current = get().graph;
    if (!current || current.nodes.length === 0) return;

    const currentCollapsed = extractCollapsedNodeIds(current);
    const preview = computeVisibleGraph(
      current.nodes,
      current.edges,
      currentCollapsed,
    );
    if (!preview.collapsibleNodeIds.has(nodeId)) return;

    const nextCollapsed = toggleCollapsedNodeId(currentCollapsed, nodeId);
    const nextCollapsedSet = new Set(nextCollapsed);
    const updatedGraph: AtlasGraphRecord = {
      ...current,
      collapsedNodeIds: nextCollapsed,
      nodes: current.nodes.map((node) =>
        node.data.collapsed === nextCollapsedSet.has(node.id)
          ? node
          : {
              ...node,
              data: {
                ...node.data,
                collapsed: nextCollapsedSet.has(node.id),
              },
            },
      ),
      updatedAt: Date.now(),
    };

    const nextVisible = computeVisibleGraph(
      updatedGraph.nodes,
      updatedGraph.edges,
      nextCollapsed,
    );
    const currentSelected = get().selectedNodeId;
    const nextSelected =
      currentSelected && nextVisible.hiddenNodeIds.has(currentSelected)
        ? nodeId
        : currentSelected;

    set({
      graph: updatedGraph,
      ...deriveSubtreeMeta(updatedGraph),
      selectedNodeId: nextSelected,
    });

    persistGraphNow(updatedGraph);
  },

  pinNodePosition: (nodeId: string, position: { x: number; y: number }) => {
    const current = get().graph;
    if (!current) return;
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return;

    const nextX = Math.round(position.x);
    const nextY = Math.round(position.y);
    const targetNode = current.nodes.find((n) => n.id === nodeId);
    if (!targetNode) return;
    if (
      Math.round(targetNode.position.x) === nextX &&
      Math.round(targetNode.position.y) === nextY &&
      targetNode.data.pinnedPosition === true
    ) {
      return;
    }

    const previousSnapshot = cloneGraphSnapshot(current);
    const nextNodes = current.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      return {
        ...node,
        position: { x: nextX, y: nextY },
        data: {
          ...node.data,
          pinnedPosition: true,
        },
      };
    });

    const updatedGraph: AtlasGraphRecord = {
      ...current,
      nodes: nextNodes,
      updatedAt: Date.now(),
    };

    set((state) => ({
      graph: updatedGraph,
      graphHistory: pushGraphHistory(state.graphHistory, previousSnapshot),
      graphHasSavedViewport: true,
    }));

    // Persist immediately after drag stop so F5 always restores the dragged coordinates
    persistGraphNow(updatedGraph);
  },

  updateCanvasViewport: (viewport: AtlasViewport) => {
    const current = get().graph;
    if (!current) return;
    if (
      !Number.isFinite(viewport.x) ||
      !Number.isFinite(viewport.y) ||
      !Number.isFinite(viewport.zoom) ||
      viewport.zoom <= 0
    ) {
      return;
    }

    const dx = Math.abs(current.viewport.x - viewport.x);
    const dy = Math.abs(current.viewport.y - viewport.y);
    const dz = Math.abs(current.viewport.zoom - viewport.zoom);
    if (dx < 0.5 && dy < 0.5 && dz < 0.002) return;

    const updatedGraph: AtlasGraphRecord = {
      ...current,
      viewport: {
        x: Math.round(viewport.x * 100) / 100,
        y: Math.round(viewport.y * 100) / 100,
        zoom: Math.round(viewport.zoom * 1000) / 1000,
      },
      updatedAt: Date.now(),
    };

    set({
      graph: updatedGraph,
      graphHasSavedViewport: true,
    });
    schedulePersistGraph(updatedGraph, 240);
  },

  relayoutGraph: async (options?: RelayoutOptions) => {
    const current = get().graph;
    if (!current || current.nodes.length === 0) return;

    const runId = ++layoutRequestSeq;
    const docId = current.documentId;
    set({ isLayouting: true });

    try {
      const result = await computeAtlasLayout(current.nodes, current.edges, {
        direction: options?.direction ?? "RIGHT",
        resetPinned: options?.resetPinned ?? false,
      });

      const latest = get().graph;
      if (
        runId !== layoutRequestSeq ||
        !latest ||
        latest.documentId !== docId
      ) {
        return;
      }

      const previousSnapshot = cloneGraphSnapshot(latest);
      const updatedGraph: AtlasGraphRecord = {
        ...latest,
        nodes: result.nodes,
        updatedAt: Date.now(),
      };

      set((state) => ({
        graph: updatedGraph,
        graphHistory: pushGraphHistory(state.graphHistory, previousSnapshot),
        editingNodeId: null,
        isLayouting: false,
        layoutNonce: state.layoutNonce + 1,
        graphHasSavedViewport: false,
        notice: options?.resetPinned
          ? nextNotice(
              "info",
              `Đã sắp xếp lại toàn bộ ${result.nodes.length} nút bằng ELK Auto-Layout (${result.elapsedMs}ms).`,
            )
          : state.notice,
      }));

      persistGraphNow(updatedGraph);
    } catch {
      if (runId === layoutRequestSeq) {
        set({ isLayouting: false });
      }
    }
  },

  undoGraph: () => {
    const state = get();
    if (
      !state.graph ||
      state.isLayouting ||
      state.synthesisState.status === "streaming"
    ) {
      return false;
    }

    const currentSnapshot = cloneGraphSnapshot(state.graph);
    const transition = undoGraphHistory(state.graphHistory, currentSnapshot);
    if (!transition) return false;

    const restoredGraph = applySnapshotToGraph(state.graph, transition.snapshot);
    const nodeIds = new Set(restoredGraph.nodes.map((n) => n.id));
    const edgeIds = new Set(restoredGraph.edges.map((e) => e.id));
    const nextSelectedNodeId =
      state.selectedNodeId && nodeIds.has(state.selectedNodeId)
        ? state.selectedNodeId
        : null;
    const nextSelectedEdgeId =
      state.selectedEdgeId && edgeIds.has(state.selectedEdgeId)
        ? state.selectedEdgeId
        : null;
    const anchorStillExists =
      state.activeAnchor !== null &&
      restoredGraph.nodes.some((n) =>
        n.data.anchors.some((a) => a.id === state.activeAnchor?.id),
      );

    set((prev) => ({
      graph: restoredGraph,
      ...deriveSubtreeMeta(restoredGraph),
      graphHistory: transition.history,
      historyNonce: prev.historyNonce + 1,
      selectedNodeId: nextSelectedNodeId,
      selectedEdgeId: nextSelectedEdgeId,
      editingNodeId: null,
      activeAnchor: anchorStillExists ? prev.activeAnchor : null,
      synthesisState:
        prev.synthesisState.status === "complete"
          ? {
              ...prev.synthesisState,
              nodeCount: restoredGraph.nodes.length,
              edgeCount: restoredGraph.edges.length,
              groundedAnchorCount: countGroundedAnchors(restoredGraph),
            }
          : prev.synthesisState,
      notice: nextNotice("info", "Đã hoàn tác thay đổi đồ thị."),
    }));

    persistGraphNow(restoredGraph);
    return true;
  },

  redoGraph: () => {
    const state = get();
    if (
      !state.graph ||
      state.isLayouting ||
      state.synthesisState.status === "streaming"
    ) {
      return false;
    }

    const currentSnapshot = cloneGraphSnapshot(state.graph);
    const transition = redoGraphHistory(state.graphHistory, currentSnapshot);
    if (!transition) return false;

    const restoredGraph = applySnapshotToGraph(state.graph, transition.snapshot);
    const nodeIds = new Set(restoredGraph.nodes.map((n) => n.id));
    const edgeIds = new Set(restoredGraph.edges.map((e) => e.id));
    const nextSelectedNodeId =
      state.selectedNodeId && nodeIds.has(state.selectedNodeId)
        ? state.selectedNodeId
        : null;
    const nextSelectedEdgeId =
      state.selectedEdgeId && edgeIds.has(state.selectedEdgeId)
        ? state.selectedEdgeId
        : null;

    set((prev) => ({
      graph: restoredGraph,
      ...deriveSubtreeMeta(restoredGraph),
      graphHistory: transition.history,
      historyNonce: prev.historyNonce + 1,
      selectedNodeId: nextSelectedNodeId,
      selectedEdgeId: nextSelectedEdgeId,
      editingNodeId: null,
      synthesisState:
        prev.synthesisState.status === "complete"
          ? {
              ...prev.synthesisState,
              nodeCount: restoredGraph.nodes.length,
              edgeCount: restoredGraph.edges.length,
              groundedAnchorCount: countGroundedAnchors(restoredGraph),
            }
          : prev.synthesisState,
      notice: nextNotice("info", "Đã làm lại thay đổi đồ thị."),
    }));

    persistGraphNow(restoredGraph);
    return true;
  },

  editNode: (nodeId: string, patch: AtlasNodeEditPatch) => {
    const state = get();
    if (!state.graph) return false;

    const existing = state.graph.nodes.find((n) => n.id === nodeId);
    if (!existing) return false;

    const result = updateAtlasNode(state.graph, nodeId, patch);
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const unchanged =
      existing.data.title === result.node.data.title &&
      existing.data.summary === result.node.data.summary &&
      existing.data.kind === result.node.data.kind &&
      existing.data.verbatimExcerpt === result.node.data.verbatimExcerpt &&
      JSON.stringify(existing.data.keyPoints) ===
        JSON.stringify(result.node.data.keyPoints) &&
      JSON.stringify(existing.data.tags) === JSON.stringify(result.node.data.tags);

    if (unchanged) {
      set({ editingNodeId: null });
      return true;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      editingNodeId: null,
      selectedNodeId: nodeId,
      selectedEdgeId: null,
      notice: nextNotice("success", `Đã cập nhật nút "${result.node.data.title}".`),
    }));

    persistGraphNow(result.graph);
    return true;
  },

  setNodeReviewStatus: (nodeId: string, status: NodeReviewStatus) => {
    const state = get();
    if (!state.graph) return false;

    const existing = state.graph.nodes.find((n) => n.id === nodeId);
    if (!existing) return false;

    const currentStatus = existing.data.reviewStatus ?? "unreviewed";
    if (currentStatus === status) return true;

    const result = updateAtlasNodeReviewStatus(state.graph, nodeId, status);
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    const statusLabel = REVIEW_STATUS_META[status].label;

    set((prev) => ({
      graph: result.graph,
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      notice: nextNotice(
        status === "verified" ? "success" : "info",
        `Đã gắn trạng thái "${statusLabel}" cho "${result.node.data.title}".`,
      ),
    }));

    persistGraphNow(result.graph);
    return true;
  },

  toggleReviewMode: () => {
    set((prev) => {
      const nextMode = !prev.reviewMode;
      return {
        reviewMode: nextMode,
        reviewFilter: nextMode ? prev.reviewFilter : "all",
      };
    });
  },

  setReviewMode: (enabled: boolean) => {
    set((prev) => ({
      reviewMode: enabled,
      reviewFilter: enabled ? prev.reviewFilter : "all",
    }));
  },

  setReviewFilter: (filter: ReviewFilter) => {
    set({ reviewFilter: filter });
  },

  addManualNode: (input) => {
    const state = get();
    const { activeDocument } = state;
    const baseGraph =
      state.graph && state.graph.nodes.length > 0
        ? state.graph
        : activeDocument
          ? bootstrapEmptyGraph(activeDocument)
          : null;

    if (!baseGraph) {
      set({
        notice: nextNotice(
          "warning",
          "Hãy mở tài liệu hoặc Instant Demo trước khi thêm nút mới.",
        ),
      });
      return null;
    }

    const previousSnapshot = state.graph
      ? cloneGraphSnapshot(state.graph)
      : null;

    const parentId =
      input?.parentId !== undefined ? input.parentId : state.selectedNodeId;

    const result = addAtlasNode(baseGraph, {
      ...input,
      parentId,
      pinnedPosition: input?.pinnedPosition ?? true,
    });

    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return null;
    }

    const shouldOpenEditor = input?.openEditor ?? true;
    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: previousSnapshot
        ? pushGraphHistory(prev.graphHistory, previousSnapshot)
        : prev.graphHistory,
      rightPaneTab: "canvas",
      compactActivePane: "atlas",
      selectedNodeId: result.node.id,
      selectedEdgeId: null,
      editingNodeId: shouldOpenEditor ? result.node.id : null,
      canvasFocusTarget: {
        nodeId: result.node.id,
        nonce: (prev.canvasFocusTarget?.nonce ?? 0) + 1,
      },
      synthesisState:
        prev.synthesisState.status === "complete" || prev.synthesisState.status === "idle"
          ? {
              ...prev.synthesisState,
              status: "complete",
              nodeCount: result.graph.nodes.length,
              edgeCount: result.graph.edges.length,
              groundedAnchorCount: countGroundedAnchors(result.graph),
            }
          : prev.synthesisState,
      notice: nextNotice("success", `Đã thêm nút "${result.node.data.title}".`),
    }));

    persistGraphNow(result.graph);
    return result.node.id;
  },

  deleteNode: (nodeId: string) => {
    const state = get();
    if (!state.graph) return false;

    const result = deleteAtlasNode(state.graph, nodeId);
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    const removedAnchorHit =
      state.activeAnchor !== null &&
      result.removedNode.data.anchors.some(
        (a) => a.id === state.activeAnchor?.id,
      );

    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      selectedNodeId: prev.selectedNodeId === nodeId ? null : prev.selectedNodeId,
      selectedEdgeId:
        prev.selectedEdgeId && result.removedEdgeIds.includes(prev.selectedEdgeId)
          ? null
          : prev.selectedEdgeId,
      editingNodeId: prev.editingNodeId === nodeId ? null : prev.editingNodeId,
      activeAnchor: removedAnchorHit ? null : prev.activeAnchor,
      synthesisState:
        prev.synthesisState.status === "complete"
          ? {
              ...prev.synthesisState,
              nodeCount: result.graph.nodes.length,
              edgeCount: result.graph.edges.length,
              groundedAnchorCount: countGroundedAnchors(result.graph),
            }
          : prev.synthesisState,
      notice: nextNotice(
        "info",
        `Đã xóa nút "${result.removedNode.data.title}" (Ctrl+Z để hoàn tác).`,
      ),
    }));

    persistGraphNow(result.graph);
    return true;
  },

  connectNodes: (
    source: string,
    target: string,
    relation: AtlasEdgeRelation = "references",
  ) => {
    const state = get();
    if (!state.graph) return false;

    const result = connectAtlasNodes(state.graph, { source, target, relation });
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      selectedEdgeId: result.edge.id,
      selectedNodeId: null,
      editingNodeId: null,
      synthesisState:
        prev.synthesisState.status === "complete"
          ? {
              ...prev.synthesisState,
              edgeCount: result.graph.edges.length,
            }
          : prev.synthesisState,
      notice: nextNotice(
        "success",
        "Đã tạo liên kết mới — bấm chọn cạnh để đổi loại quan hệ.",
      ),
    }));

    persistGraphNow(result.graph);
    return true;
  },

  updateEdgeRelation: (edgeId: string, relation: AtlasEdgeRelation) => {
    const state = get();
    if (!state.graph) return false;

    const existing = state.graph.edges.find((e) => e.id === edgeId);
    if (!existing) return false;
    if ((existing.data?.relation ?? "hierarchy") === relation) return true;

    const result = updateAtlasEdgeRelation(state.graph, edgeId, relation);
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      selectedEdgeId: edgeId,
    }));

    persistGraphNow(result.graph);
    return true;
  },

  deleteEdge: (edgeId: string) => {
    const state = get();
    if (!state.graph) return false;

    const result = deleteAtlasEdge(state.graph, edgeId);
    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return false;
    }

    const previousSnapshot = cloneGraphSnapshot(state.graph);
    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: pushGraphHistory(prev.graphHistory, previousSnapshot),
      selectedEdgeId: prev.selectedEdgeId === edgeId ? null : prev.selectedEdgeId,
      synthesisState:
        prev.synthesisState.status === "complete"
          ? {
              ...prev.synthesisState,
              edgeCount: result.graph.edges.length,
            }
          : prev.synthesisState,
      notice: nextNotice("info", "Đã xóa cạnh liên kết (Ctrl+Z để hoàn tác)."),
    }));

    persistGraphNow(result.graph);
    return true;
  },

  createNodeFromSelection: ({ unitIndex, selectedText, fallbackRects }) => {
    const state = get();
    const { activeDocument, units } = state;
    if (!activeDocument) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có tài liệu đang mở để tạo nút trích dẫn.",
        ),
      });
      return null;
    }

    const unit = units.find((u) => u.unitIndex === unitIndex);
    if (!unit) {
      set({
        notice: nextNotice("warning", "Không tìm thấy trang/slide nguồn tương ứng."),
      });
      return null;
    }

    const baseGraph =
      state.graph && state.graph.nodes.length > 0
        ? state.graph
        : bootstrapEmptyGraph(activeDocument);

    const previousSnapshot = state.graph
      ? cloneGraphSnapshot(state.graph)
      : null;

    const isCrossWorkspace = activeDocument.workspaceKind === "cross";
    const activeReaderDoc = isCrossWorkspace
      ? state.crossSourceDocuments.find(
          (d) => d.id === state.activeReaderDocumentId,
        ) ??
        state.crossSourceDocuments[0] ??
        activeDocument
      : activeDocument;
    const unitKind = activeReaderDoc.format === "pdf" ? "pdf-page" : "pptx-slide";
    const result = createNodeFromSourceSelection({
      graph: baseGraph,
      documentId: activeReaderDoc.id,
      ...(isCrossWorkspace ? { documentTitle: activeReaderDoc.title } : {}),
      unit,
      unitKind,
      selectedText,
      fallbackRects,
      parentId: state.selectedNodeId,
    });

    if (!result.ok) {
      set({ notice: nextNotice("warning", result.error) });
      return null;
    }

    const unitLabel =
      unitKind === "pptx-slide"
        ? `sl. ${String(unit.unitIndex).padStart(2, "0")}`
        : `p. ${unit.unitIndex}`;

    set((prev) => ({
      graph: result.graph,
      ...deriveSubtreeMeta(result.graph),
      graphHistory: previousSnapshot
        ? pushGraphHistory(prev.graphHistory, previousSnapshot)
        : prev.graphHistory,
      rightPaneTab: "canvas",
      compactActivePane: "atlas",
      selectedNodeId: result.node.id,
      selectedEdgeId: null,
      editingNodeId: null,
      canvasFocusTarget: {
        nodeId: result.node.id,
        nonce: (prev.canvasFocusTarget?.nonce ?? 0) + 1,
      },
      ...(result.anchor
        ? {
            activeUnitIndex: result.anchor.unitIndex,
            activeAnchor: result.anchor,
            anchorPulseNonce: prev.anchorPulseNonce + 1,
          }
        : {}),
      synthesisState:
        prev.synthesisState.status === "complete" || prev.synthesisState.status === "idle"
          ? {
              ...prev.synthesisState,
              status: "complete",
              nodeCount: result.graph.nodes.length,
              edgeCount: result.graph.edges.length,
              groundedAnchorCount: countGroundedAnchors(result.graph),
            }
          : prev.synthesisState,
      notice: nextNotice(
        "success",
        result.anchor
          ? `Đã tạo nút trích dẫn mới từ ${unitLabel} (${Math.round(result.anchor.confidence * 100)}% tọa độ 0..1).`
          : `Đã tạo nút trích dẫn mới từ ${unitLabel}.`,
      ),
    }));

    persistGraphNow(result.graph);
    return result.node.id;
  },

  setAtlasLanguage: (language: AtlasLanguage) => {
    setStoredAtlasLanguage(language);
    set({ atlasLanguage: language });
  },

  setByokModalOpen: (open: boolean, tab?: ByokModalTab) => {
    set((prev) => ({
      byokModalOpen: open,
      byokModalTab: open ? (tab ?? "api-key") : prev.byokModalTab,
    }));
  },

  setByokModalTab: (tab: ByokModalTab) => {
    set({ byokModalTab: tab });
  },

  setByokStorageMode: (mode: ByokStorageMode) => {
    const result = setStoredGeminiApiKeyMode(mode);
    const storedKey = getStoredGeminiApiKey();
    set({
      byokStorageMode: result.mode,
      hasByokKey: Boolean(storedKey),
      maskedByokKey: maskApiKey(storedKey),
      notice: nextNotice(
        "info",
        mode === "session"
          ? result.migrated
            ? "Đã chuyển API Key sang sessionStorage (tự xóa ngay khi đóng tab)."
            : "Đã chọn lưu API Key theo phiên (sessionStorage — tự xóa khi đóng tab)."
          : result.migrated
            ? "Đã chuyển API Key sang localStorage (giữ lại giữa các lần mở trình duyệt)."
            : "Đã chọn lưu API Key trên trình duyệt (localStorage).",
      ),
    });
  },

  setCrossAtlasModalOpen: (open: boolean) => {
    set({ crossAtlasModalOpen: open });
  },

  setCommandPaletteOpen: (open: boolean) => {
    set({ commandPaletteOpen: open });
  },

  saveByokKey: (apiKey: string, mode?: ByokStorageMode) => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      get().removeByokKey();
      return;
    }
    const targetMode = mode ?? get().byokStorageMode;
    setStoredGeminiApiKey(trimmed, targetMode);
    set((state) => ({
      hasByokKey: true,
      maskedByokKey: maskApiKey(trimmed),
      byokStorageMode: targetMode,
      synthesisState:
        state.synthesisState.status === "error" &&
        (state.synthesisState.errorCode === "MISSING_API_KEY" ||
          state.synthesisState.errorCode === "INVALID_API_KEY" ||
          state.synthesisState.errorCode === "FREE_QUOTA_EXCEEDED")
          ? buildIdleSynthesisState(state.graph)
          : state.synthesisState,
      notice: nextNotice(
        "success",
        targetMode === "session"
          ? "Đã lưu Gemini API Key (BYOK) vào sessionStorage — tự xóa ngay khi đóng tab."
          : "Đã lưu Gemini API Key (BYOK) vào localStorage trình duyệt.",
      ),
    }));
  },

  removeByokKey: () => {
    clearStoredGeminiApiKey();
    set({
      hasByokKey: false,
      maskedByokKey: null,
      notice: nextNotice(
        "info",
        "Đã xóa sạch Gemini API Key khỏi cả localStorage và sessionStorage.",
      ),
    });
    void get().fetchFreeTrialQuota();
  },

  fetchFreeTrialQuota: async () => {
    if (typeof window === "undefined") return;
    set({ isLoadingQuota: true });
    try {
      const response = await fetch("/api/quota", {
        method: "GET",
        cache: "no-store",
      });
      if (!response.ok) {
        set({ isLoadingQuota: false });
        return;
      }
      const json: unknown = await response.json();
      const parsed = freeTrialQuotaSchema.safeParse(json);
      if (parsed.success) {
        set({ freeTrialQuota: parsed.data, isLoadingQuota: false });
      } else {
        set({ isLoadingQuota: false });
      }
    } catch {
      set({ isLoadingQuota: false });
    }
  },

  generateAtlas: async (options?: GenerateAtlasOptions) => {
    if (options?.mode === "expand" && options.focusNodeId) {
      await get().expandNode(options.focusNodeId);
      return;
    }

    const {
      activeDocument,
      units,
      atlasLanguage,
      graph: previousGraph,
      isDemoMode,
      crossSourceDocuments,
    } = get();

    const isCrossMode =
      options?.mode === "cross" || activeDocument?.workspaceKind === "cross";

    if (!activeDocument || (!isCrossMode && units.length === 0)) {
      set({
        notice: nextNotice(
          "warning",
          "Hãy tải tệp PDF/PPTX hoặc mở Instant Demo trước khi tổng hợp Atlas.",
        ),
      });
      return;
    }

    // Cancel any existing stream cleanly
    get().synthesisState.abortController?.abort();

    const mode: AnalyzeMode = isCrossMode ? "cross" : (options?.mode ?? "initial");
    const apiKey = getStoredGeminiApiKey();
    const isFreeTrialRun = !apiKey;
    const abortController = new AbortController();
    const startedAt = Date.now();
    const nextVersion = (previousGraph?.version ?? 0) + 1;
    let receivedAnyPartial = false;
    let chunkCount = 0;

    try {
      let crossSourceBundles: CrossDocumentSourceBundle[] = [];
      let rawRequestPayload: Record<string, unknown>;

      if (isCrossMode) {
        const sourceIds =
          activeDocument.sourceDocumentIds &&
          activeDocument.sourceDocumentIds.length > 0
            ? activeDocument.sourceDocumentIds
            : crossSourceDocuments.map((d) => d.id);

        const loaded = await Promise.all(
          sourceIds.map((id) => loadSourceReaderBundle(id)),
        );
        crossSourceBundles = loaded
          .filter(
            (b): b is { document: AtlasDocument; blob: Blob | null; units: DocumentUnit[] } =>
              Boolean(b.document && b.units.length > 0),
          )
          .map((b) => ({ document: b.document, units: b.units }));

        if (crossSourceBundles.length < CROSS_ATLAS_MIN_SOURCES) {
          const emptyCrossMsg =
            "Cross-Atlas cần ít nhất 2 tài liệu nguồn còn khả dụng trong thư viện cục bộ để đối chiếu.";
          set({
            synthesisState: {
              ...buildIdleSynthesisState(previousGraph),
              status: "error",
              mode: "cross",
              errorCode: "INVALID_REQUEST",
              errorMessage: emptyCrossMsg,
            },
            notice: nextNotice("error", emptyCrossMsg),
          });
          return;
        }

        const crossPromptPayload =
          buildCrossDocumentPromptPayload(crossSourceBundles);
        chunkCount = crossPromptPayload.sources.length;
        rawRequestPayload = {
          documentId: activeDocument.id,
          documentTitle: activeDocument.title,
          format: activeDocument.format,
          mode: "cross",
          language: atlasLanguage,
          detectedLanguage: activeDocument.language,
          crossSources: crossPromptPayload.sources.map((src) => ({
            docKey: src.docKey,
            documentId: src.documentId,
            title: src.title,
            format: src.format,
            outline: src.outline,
            units: src.units,
          })),
        };
      } else {
        const chunked = chunkDocumentUnits(units, {
          format: activeDocument.format,
          outline: activeDocument.outline,
          unitRange: options?.unitRange,
        });

        if (chunked.selectedUnits.length === 0) {
          const emptyMessage =
            "Không tìm thấy văn bản trích xuất hợp lệ để gửi lên đường ống tổng hợp AI.";
          set({
            synthesisState: {
              ...buildIdleSynthesisState(previousGraph),
              status: "error",
              mode,
              errorCode: "INVALID_REQUEST",
              errorMessage: emptyMessage,
            },
            notice: nextNotice("error", emptyMessage),
          });
          return;
        }

        chunkCount = chunked.chunks.length;

        const focusFlowNode = options?.focusNodeId
          ? previousGraph?.nodes.find((n) => n.id === options.focusNodeId)
          : undefined;

        rawRequestPayload = {
          documentId: activeDocument.id,
          documentTitle: activeDocument.title,
          format: activeDocument.format,
          mode,
          language: atlasLanguage,
          detectedLanguage: activeDocument.language,
          unitRange: chunked.appliedUnitRange ?? undefined,
          outline: activeDocument.outline,
          units: chunked.selectedUnits,
          ...(mode === "expand" && focusFlowNode
            ? {
                focusNode: {
                  nodeId: focusFlowNode.id,
                  title: focusFlowNode.data.title,
                  summary: focusFlowNode.data.summary,
                  unitRange: focusFlowNode.data.unitRange,
                },
              }
            : {}),
        };
      }

      const parsedPayload = analyzeRequestSchema.safeParse(rawRequestPayload);

      if (!parsedPayload.success) {
        const firstIssue = parsedPayload.error.issues[0];
        const validationMessage =
          firstIssue?.message ??
          "Dữ liệu tài liệu đầu vào không hợp lệ để tổng hợp Atlas.";
        set({
          synthesisState: {
            ...buildIdleSynthesisState(previousGraph),
            status: "error",
            mode,
            chunkCount,
            errorCode: "INVALID_REQUEST",
            errorMessage: validationMessage,
          },
          notice: nextNotice("error", validationMessage),
        });
        return;
      }

      const payload = parsedPayload.data;

      set({
        synthesisState: {
          status: "streaming",
          mode,
          startedAt,
          elapsedMs: 0,
          nodeCount: 0,
          edgeCount: 0,
          groundedAnchorCount: 0,
          chunkCount,
          abortController,
        },
      });

      const layoutScheduler = createDebouncedLayoutScheduler(
        LAYOUT_STREAM_DEBOUNCE_MS,
      );
      let streamLayoutSeq = 0;

      const scheduleStreamLayout = () => {
        layoutScheduler.schedule(async () => {
          const seq = ++streamLayoutSeq;
          const liveState = get();
          if (
            liveState.synthesisState.abortController !== abortController ||
            !liveState.graph ||
            liveState.graph.nodes.length === 0
          ) {
            return;
          }

          const snapshot = liveState.graph;
          try {
            const layout = await computeAtlasLayout(
              snapshot.nodes,
              snapshot.edges,
              { resetPinned: false },
            );
            if (seq !== streamLayoutSeq) return;
            set((state) => {
              if (
                state.synthesisState.abortController !== abortController ||
                !state.graph ||
                state.graph.documentId !== snapshot.documentId
              ) {
                return state;
              }
              const posById = new Map(
                layout.nodes.map((n) => [n.id, n.position]),
              );
              const nextNodes = state.graph.nodes.map((node) => {
                if (node.data.pinnedPosition) return node;
                const pos = posById.get(node.id);
                return pos ? { ...node, position: pos } : node;
              });
              return {
                graph: {
                  ...state.graph,
                  nodes: nextNodes,
                },
              };
            });
          } catch {
            // Keep canvas responsive if an intermediate layout run fails
          }
        });
      };

      const result = await streamAtlasAnalysis({
        payload,
        apiKey,
        signal: abortController.signal,
        onPartial: (event) => {
          if (get().synthesisState.abortController !== abortController) return;
          const partialGraph = isCrossMode
            ? buildCrossAtlasGraphFromSynthesis({
                workspaceDocument: activeDocument,
                sources: crossSourceBundles,
                batch: event.data,
                isComplete: false,
                version: nextVersion,
              })
            : buildAtlasGraphFromSynthesis({
                document: activeDocument,
                units,
                batch: event.data,
                isComplete: false,
                version: nextVersion,
              });
          if (partialGraph.nodes.length === 0) return;

          receivedAnyPartial = true;
          set((state) => {
            if (state.synthesisState.abortController !== abortController) {
              return state;
            }
            const mergedNodes = mergePreservedNodePositions(
              partialGraph.nodes,
              state.graph?.documentId === activeDocument.id
                ? state.graph.nodes
                : undefined,
            );
            const nextPartialGraph: AtlasGraphRecord = {
              ...partialGraph,
              nodes: mergedNodes,
              viewport:
                state.graph?.documentId === activeDocument.id
                  ? state.graph.viewport
                  : partialGraph.viewport,
              collapsedNodeIds: [],
            };
            return {
              graph: nextPartialGraph,
              ...deriveSubtreeMeta(nextPartialGraph),
              synthesisState: {
                ...state.synthesisState,
                status: "streaming",
                elapsedMs: event.elapsedMs,
                nodeCount: mergedNodes.length,
                edgeCount: partialGraph.edges.length,
                groundedAnchorCount: countGroundedAnchors(partialGraph),
              },
            };
          });

          scheduleStreamLayout();
        },
      });

      layoutScheduler.cancel();

      if (
        abortController.signal.aborted ||
        get().synthesisState.abortController !== abortController
      ) {
        return;
      }

      const rawFinalGraph = isCrossMode
        ? buildCrossAtlasGraphFromSynthesis({
            workspaceDocument: activeDocument,
            sources: crossSourceBundles,
            batch: result.batch,
            isComplete: true,
            version: nextVersion,
          })
        : buildAtlasGraphFromSynthesis({
            document: activeDocument,
            units,
            batch: result.batch,
            isComplete: true,
            version: nextVersion,
          });

      const currentLiveGraph = get().graph;
      const mergedFinalNodes = mergePreservedNodePositions(
        rawFinalGraph.nodes,
        currentLiveGraph?.documentId === activeDocument.id
          ? currentLiveGraph.nodes
          : undefined,
      );

      const finalLayout = await computeAtlasLayout(
        mergedFinalNodes,
        rawFinalGraph.edges,
        { resetPinned: false },
      );

      const finalGraph: AtlasGraphRecord = {
        ...rawFinalGraph,
        nodes: finalLayout.nodes,
        collapsedNodeIds: [],
      };

      // Persist synthesized graph into Dexie `graphs` table for F5 persistence
      if (!isDemoMode) {
        await saveGraph(sanitizeGraphForStorage(finalGraph));
      }

      const groundedCount = countGroundedAnchors(finalGraph);
      const crossSummary = isCrossMode
        ? summarizeCrossAtlasCoverage(finalGraph, crossSourceBundles)
        : null;
      const successMessage =
        isCrossMode && crossSummary
          ? `Đã tổng hợp Cross-Atlas gồm ${finalGraph.nodes.length} nút (${groundedCount} trích dẫn 0..1) và ${crossSummary.crossDocumentEdgeCounts.total} liên kết xuyên tài liệu (${crossSummary.crossDocumentEdgeCounts.supports} củng cố · ${crossSummary.crossDocumentEdgeCounts.contrasts} đối chiếu) từ ${crossSourceBundles.length} nguồn.`
          : `Đã tổng hợp ${finalGraph.nodes.length} nút tri thức (${groundedCount} trích dẫn 0..1 đã định vị)${
              isDemoMode ? "." : " và lưu vào IndexedDB."
            }`;

      set((state) => ({
        graph: finalGraph,
        ...deriveSubtreeMeta(finalGraph),
        graphHistory:
          previousGraph &&
          previousGraph.documentId === activeDocument.id &&
          previousGraph.nodes.length > 0
            ? pushGraphHistory(
                state.graphHistory,
                cloneGraphSnapshot(previousGraph),
              )
            : createGraphHistory(),
        graphHasSavedViewport: false,
        layoutNonce: state.layoutNonce + 1,
        selectedNodeId: finalGraph.nodes[0]?.id ?? null,
        selectedEdgeId: null,
        editingNodeId: null,
        expandingNodeId: null,
        freeTrialQuota: isFreeTrialRun
          ? patchQuotaRemaining(state.freeTrialQuota, mode, result.quotaRemaining)
          : state.freeTrialQuota,
        synthesisState: {
          status: "complete",
          mode,
          startedAt,
          elapsedMs: result.elapsedMs,
          nodeCount: finalGraph.nodes.length,
          edgeCount: finalGraph.edges.length,
          groundedAnchorCount: groundedCount,
          chunkCount,
          abortController: null,
        },
        notice: nextNotice("success", successMessage),
      }));

      if (isFreeTrialRun) {
        void get().fetchFreeTrialQuota();
      }
    } catch (error) {
      const currentController = get().synthesisState.abortController;
      if (currentController && currentController !== abortController) {
        return;
      }

      if (isAbortError(error)) {
        const currentGraph = receivedAnyPartial ? get().graph : previousGraph;
        set({
          graph: currentGraph,
          ...deriveSubtreeMeta(currentGraph),
          expandingNodeId: null,
          synthesisState: {
            status: "cancelled",
            mode,
            startedAt,
            elapsedMs: Date.now() - startedAt,
            nodeCount: currentGraph?.nodes.length ?? 0,
            edgeCount: currentGraph?.edges.length ?? 0,
            groundedAnchorCount: countGroundedAnchors(currentGraph),
            chunkCount,
            abortController: null,
          },
          notice: nextNotice("warning", "Đã dừng luồng tổng hợp Knowledge Atlas."),
        });
        if (isFreeTrialRun) {
          void get().fetchFreeTrialQuota();
        }
        return;
      }

      const errorCode: AnalyzeErrorCode =
        error instanceof AtlasSynthesisError ? error.code : "MODEL_ERROR";
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Không thể kết nối đường ống tổng hợp AI.";
      const errorResetAt =
        error instanceof AtlasSynthesisError ? error.resetAt : undefined;
      const isFreeQuotaExceeded = errorCode === "FREE_QUOTA_EXCEEDED";

      const restoredGraph = receivedAnyPartial ? get().graph : previousGraph;
      set((state) => ({
        graph: restoredGraph,
        ...deriveSubtreeMeta(restoredGraph),
        expandingNodeId: null,
        freeTrialQuota: isFreeQuotaExceeded
          ? patchQuotaRemaining(state.freeTrialQuota, mode, 0)
          : state.freeTrialQuota,
        synthesisState: {
          status: "error",
          mode,
          startedAt,
          elapsedMs: Date.now() - startedAt,
          nodeCount: restoredGraph?.nodes.length ?? 0,
          edgeCount: restoredGraph?.edges.length ?? 0,
          groundedAnchorCount: countGroundedAnchors(restoredGraph),
          chunkCount,
          errorCode,
          errorMessage,
          errorResetAt,
          abortController: null,
        },
        notice: isFreeQuotaExceeded
          ? nextNotice("warning", errorMessage, {
              label: "Nhập API Key (BYOK)",
              type: "open-byok",
            })
          : nextNotice("error", errorMessage),
      }));

      if (isFreeTrialRun) {
        void get().fetchFreeTrialQuota();
      }
    }
  },

  expandNode: async (focusNodeId: string) => {
    const { activeDocument, units, atlasLanguage, graph: baseGraph } = get();

    if (!activeDocument || units.length === 0 || !baseGraph || baseGraph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Cần có tài liệu và đồ thị hiện tại trước khi đào sâu nút tri thức.",
        ),
      });
      return;
    }

    const focusNode = baseGraph.nodes.find((n) => n.id === focusNodeId);
    if (!focusNode) {
      set({
        notice: nextNotice(
          "warning",
          "Không tìm thấy nút mục tiêu trong bản đồ hiện tại.",
        ),
      });
      return;
    }

    // Cancel any existing stream cleanly before starting drilldown
    get().synthesisState.abortController?.abort();

    const apiKey = getStoredGeminiApiKey();
    const isFreeTrialRun = !apiKey;
    const abortController = new AbortController();
    const startedAt = Date.now();
    const minUnitIdx = units[0]?.unitIndex ?? 1;
    const maxUnitIdx = units[units.length - 1]?.unitIndex ?? minUnitIdx;
    const expandedRange: [number, number] = [
      Math.max(minUnitIdx, focusNode.data.unitRange[0] - 1),
      Math.min(maxUnitIdx, focusNode.data.unitRange[1] + 1),
    ];

    let chunkCount = 0;

    try {
      let chunked = chunkDocumentUnits(units, {
        format: activeDocument.format,
        outline: activeDocument.outline,
        unitRange: expandedRange,
      });
      if (chunked.selectedUnits.length === 0) {
        chunked = chunkDocumentUnits(units, {
          format: activeDocument.format,
          outline: activeDocument.outline,
        });
      }

      if (chunked.selectedUnits.length === 0) {
        const emptyMsg =
          "Không có đủ văn bản nguồn quanh nút này để thực hiện đào sâu.";
        set({
          expandingNodeId: null,
          synthesisState: {
            ...buildIdleSynthesisState(baseGraph),
            status: "error",
            mode: "expand",
            errorCode: "INVALID_REQUEST",
            errorMessage: emptyMsg,
          },
          notice: nextNotice("error", emptyMsg),
        });
        return;
      }

      chunkCount = chunked.chunks.length;

      const parsedPayload = analyzeRequestSchema.safeParse({
        documentId: activeDocument.id,
        documentTitle: activeDocument.title,
        format: activeDocument.format,
        mode: "expand",
        language: atlasLanguage,
        detectedLanguage: activeDocument.language,
        unitRange: chunked.appliedUnitRange ?? undefined,
        outline: activeDocument.outline,
        units: chunked.selectedUnits,
        focusNode: {
          nodeId: focusNode.id,
          title: focusNode.data.title,
          summary: focusNode.data.summary,
          unitRange: focusNode.data.unitRange,
        },
      });

      if (!parsedPayload.success) {
        const msg =
          parsedPayload.error.issues[0]?.message ??
          "Yêu cầu đào sâu không đạt chuẩn kiểm tra.";
        set({
          expandingNodeId: null,
          synthesisState: {
            ...buildIdleSynthesisState(baseGraph),
            status: "error",
            mode: "expand",
            chunkCount,
            errorCode: "INVALID_REQUEST",
            errorMessage: msg,
          },
          notice: nextNotice("error", msg),
        });
        return;
      }

      set({
        expandingNodeId: focusNodeId,
        selectedNodeId: focusNodeId,
        synthesisState: {
          status: "streaming",
          mode: "expand",
          startedAt,
          elapsedMs: 0,
          nodeCount: baseGraph.nodes.length,
          edgeCount: baseGraph.edges.length,
          groundedAnchorCount: countGroundedAnchors(baseGraph),
          chunkCount,
          abortController,
        },
      });

      const layoutScheduler = createDebouncedLayoutScheduler(
        LAYOUT_STREAM_DEBOUNCE_MS,
      );
      let streamLayoutSeq = 0;

      const scheduleExpandLayout = () => {
        layoutScheduler.schedule(async () => {
          const seq = ++streamLayoutSeq;
          const liveState = get();
          if (
            liveState.synthesisState.abortController !== abortController ||
            !liveState.graph ||
            liveState.graph.nodes.length === 0
          ) {
            return;
          }

          const snapshot = liveState.graph;
          try {
            const layout = await computeAtlasLayout(
              snapshot.nodes,
              snapshot.edges,
              { resetPinned: false },
            );
            if (seq !== streamLayoutSeq) return;
            set((state) => {
              if (
                state.synthesisState.abortController !== abortController ||
                !state.graph ||
                state.graph.documentId !== snapshot.documentId
              ) {
                return state;
              }
              const posById = new Map(
                layout.nodes.map((n) => [n.id, n.position]),
              );
              const nextNodes = state.graph.nodes.map((node) => {
                if (node.data.pinnedPosition) return node;
                const pos = posById.get(node.id);
                return pos ? { ...node, position: pos } : node;
              });
              return {
                graph: {
                  ...state.graph,
                  nodes: nextNodes,
                },
              };
            });
          } catch {
            // Preserve live graph smoothly if intermediate layout throws
          }
        });
      };

      const result = await streamAtlasAnalysis({
        payload: parsedPayload.data,
        apiKey,
        signal: abortController.signal,
        onPartial: (event) => {
          if (get().synthesisState.abortController !== abortController) return;
          const merged = mergeExpandedSubgraph(
            baseGraph,
            event.data,
            focusNodeId,
            {
              document: activeDocument,
              units,
              isComplete: false,
            },
          );
          if (merged.addedNodeIds.length === 0) return;

          set((state) => {
            if (state.synthesisState.abortController !== abortController) {
              return state;
            }
            const preservedNodes = mergePreservedNodePositions(
              merged.graph.nodes,
              state.graph?.documentId === activeDocument.id
                ? state.graph.nodes
                : undefined,
            );
            const liveMerged: AtlasGraphRecord = {
              ...merged.graph,
              nodes: preservedNodes,
              viewport: state.graph?.viewport ?? baseGraph.viewport,
            };
            return {
              graph: liveMerged,
              ...deriveSubtreeMeta(liveMerged),
              synthesisState: {
                ...state.synthesisState,
                status: "streaming",
                elapsedMs: event.elapsedMs,
                nodeCount: liveMerged.nodes.length,
                edgeCount: liveMerged.edges.length,
                groundedAnchorCount: countGroundedAnchors(liveMerged),
              },
            };
          });

          scheduleExpandLayout();
        },
      });

      layoutScheduler.cancel();

      if (
        abortController.signal.aborted ||
        get().synthesisState.abortController !== abortController
      ) {
        return;
      }

      const mergedFinal = mergeExpandedSubgraph(
        baseGraph,
        result.batch,
        focusNodeId,
        {
          document: activeDocument,
          units,
          isComplete: true,
        },
      );

      const finalLayout = await computeAtlasLayout(
        mergedFinal.graph.nodes,
        mergedFinal.graph.edges,
        { resetPinned: false },
      );

      const finalGraph: AtlasGraphRecord = {
        ...mergedFinal.graph,
        nodes: finalLayout.nodes,
        viewport: get().graph?.viewport ?? baseGraph.viewport,
        updatedAt: Date.now(),
      };

      persistGraphNow(finalGraph);

      const groundedCount = countGroundedAnchors(finalGraph);
      const focusClusterIds =
        mergedFinal.addedNodeIds.length > 0
          ? [focusNodeId, ...mergedFinal.addedNodeIds]
          : [focusNodeId];

      set((state) => ({
        graph: finalGraph,
        ...deriveSubtreeMeta(finalGraph),
        graphHistory: pushGraphHistory(
          state.graphHistory,
          cloneGraphSnapshot(baseGraph),
        ),
        expandingNodeId: null,
        selectedNodeId: mergedFinal.addedNodeIds[0] ?? focusNodeId,
        selectedEdgeId: null,
        editingNodeId: null,
        freeTrialQuota: isFreeTrialRun
          ? patchQuotaRemaining(state.freeTrialQuota, "expand", result.quotaRemaining)
          : state.freeTrialQuota,
        canvasCommand: {
          type: "fit-nodes",
          nodeIds: focusClusterIds,
          nonce: (state.canvasCommand?.nonce ?? 0) + 1,
        },
        synthesisState: {
          status: "complete",
          mode: "expand",
          startedAt,
          elapsedMs: result.elapsedMs,
          nodeCount: finalGraph.nodes.length,
          edgeCount: finalGraph.edges.length,
          groundedAnchorCount: groundedCount,
          chunkCount,
          abortController: null,
        },
        notice: nextNotice(
          "success",
          `Đã đào sâu thêm ${mergedFinal.addedNodeIds.length} nút tri thức dưới "${focusNode.data.title}".`,
        ),
      }));

      if (isFreeTrialRun) {
        void get().fetchFreeTrialQuota();
      }
    } catch (error) {
      const currentController = get().synthesisState.abortController;
      if (currentController && currentController !== abortController) {
        return;
      }

      if (isAbortError(error)) {
        // Non-destructive rollback: restore exact baseGraph when drilldown is cancelled
        set({
          graph: baseGraph,
          ...deriveSubtreeMeta(baseGraph),
          expandingNodeId: null,
          synthesisState: {
            status: "cancelled",
            mode: "expand",
            startedAt,
            elapsedMs: Date.now() - startedAt,
            nodeCount: baseGraph.nodes.length,
            edgeCount: baseGraph.edges.length,
            groundedAnchorCount: countGroundedAnchors(baseGraph),
            chunkCount,
            abortController: null,
          },
          notice: nextNotice(
            "warning",
            "Đã dừng đào sâu nhánh — toàn bộ bản đồ hiện tại được giữ nguyên.",
          ),
        });
        if (isFreeTrialRun) {
          void get().fetchFreeTrialQuota();
        }
        return;
      }

      const errorCode: AnalyzeErrorCode =
        error instanceof AtlasSynthesisError ? error.code : "MODEL_ERROR";
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Không thể kết nối đường ống đào sâu AI.";
      const errorResetAt =
        error instanceof AtlasSynthesisError ? error.resetAt : undefined;
      const isFreeQuotaExceeded = errorCode === "FREE_QUOTA_EXCEEDED";

      // Non-destructive rollback: NEVER lose or corrupt existing graph (including Instant Demo)
      set((state) => ({
        graph: baseGraph,
        ...deriveSubtreeMeta(baseGraph),
        expandingNodeId: null,
        freeTrialQuota: isFreeQuotaExceeded
          ? patchQuotaRemaining(state.freeTrialQuota, "expand", 0)
          : state.freeTrialQuota,
        synthesisState: {
          status: "error",
          mode: "expand",
          startedAt,
          elapsedMs: Date.now() - startedAt,
          nodeCount: baseGraph.nodes.length,
          edgeCount: baseGraph.edges.length,
          groundedAnchorCount: countGroundedAnchors(baseGraph),
          chunkCount,
          errorCode,
          errorMessage,
          errorResetAt,
          abortController: null,
        },
        notice: isFreeQuotaExceeded
          ? nextNotice("warning", errorMessage, {
              label: "Nhập API Key (BYOK)",
              type: "open-byok",
            })
          : nextNotice("error", errorMessage),
      }));

      if (isFreeTrialRun) {
        void get().fetchFreeTrialQuota();
      }
    }
  },

  exportWorkspaceJson: () => {
    const { activeDocument, units, graph } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất tệp .mindatlas.json.",
        ),
      });
      return false;
    }

    try {
      const jsonContent = serializeAtlasBackup({
        document: activeDocument,
        units,
        graph,
      });
      const fileName = buildExportFileName(
        activeDocument.title,
        ".mindatlas.json",
      );
      triggerBrowserDownload(
        jsonContent,
        fileName,
        "application/json;charset=utf-8",
      );
      set({
        notice: nextNotice(
          "success",
          `Đã xuất bản sao lưu "${fileName}" (${graph.nodes.length} nút, gồm vị trí ghim & trạng thái gập nhánh).`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể đóng gói bản sao lưu .mindatlas.json.";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  exportWorkspaceMarkdown: () => {
    const { activeDocument, graph } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất dàn ý Markdown.",
        ),
      });
      return false;
    }

    try {
      const mdContent = exportAtlasToMarkdown({
        document: activeDocument,
        graph,
      });
      const fileName = buildExportFileName(activeDocument.title, ".md");
      triggerBrowserDownload(
        mdContent,
        fileName,
        "text/markdown;charset=utf-8",
      );
      set({
        notice: nextNotice(
          "success",
          `Đã xuất dàn ý Markdown "${fileName}" kèm YAML frontmatter và trích dẫn trang/slide.`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể xuất dàn ý Markdown.";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  exportWorkspaceSvg: () => {
    const { activeDocument, graph, crossSourceDocuments } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất đồ thị vector SVG.",
        ),
      });
      return false;
    }

    try {
      const visible = computeVisibleGraph(
        graph.nodes,
        graph.edges,
        extractCollapsedNodeIds(graph),
      );
      const svgContent = renderAtlasToSvg(graph, {
        title: activeDocument.title,
        format: activeDocument.format,
        fileName: activeDocument.fileName,
        workspaceKind: activeDocument.workspaceKind,
        sourceDocumentTitles: crossSourceDocuments.map((d) => d.title),
      });
      const fileName = buildExportFileName(activeDocument.title, ".svg");
      triggerBrowserDownload(
        svgContent,
        fileName,
        "image/svg+xml;charset=utf-8",
      );
      set({
        notice: nextNotice(
          "success",
          `Đã xuất đồ thị vector "${fileName}" (${visible.nodes.length} nút hiển thị).`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể xuất đồ thị vector SVG.";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  exportWorkspacePng: async () => {
    const { activeDocument, graph, crossSourceDocuments } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất ảnh PNG Retina.",
        ),
      });
      return false;
    }

    try {
      const visible = computeVisibleGraph(
        graph.nodes,
        graph.edges,
        extractCollapsedNodeIds(graph),
      );
      const svgContent = renderAtlasToSvg(graph, {
        title: activeDocument.title,
        format: activeDocument.format,
        fileName: activeDocument.fileName,
        workspaceKind: activeDocument.workspaceKind,
        sourceDocumentTitles: crossSourceDocuments.map((d) => d.title),
      });
      const pngBlob = await renderSvgToPngBlob(svgContent, 2);
      const fileName = buildExportFileName(activeDocument.title, ".png");
      triggerBrowserBlobDownload(pngBlob, fileName);
      set({
        notice: nextNotice(
          "success",
          `Đã xuất ảnh Retina 2x "${fileName}" (${visible.nodes.length} nút hiển thị).`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể kết xuất ảnh PNG Retina 2x.";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  exportWorkspaceObsidianCanvas: () => {
    const { activeDocument, graph, crossSourceDocuments } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất Obsidian Canvas (.canvas).",
        ),
      });
      return false;
    }

    try {
      const visible = computeVisibleGraph(
        graph.nodes,
        graph.edges,
        extractCollapsedNodeIds(graph),
      );
      const canvasJson = exportAtlasToObsidianCanvas(graph, {
        title: activeDocument.title,
        format: activeDocument.format,
        fileName: activeDocument.fileName,
        workspaceKind: activeDocument.workspaceKind,
        sourceDocumentTitles: crossSourceDocuments.map((d) => d.title),
      });
      const fileName = buildExportFileName(activeDocument.title, ".canvas");
      triggerBrowserDownload(
        canvasJson,
        fileName,
        "application/json;charset=utf-8",
      );
      set({
        notice: nextNotice(
          "success",
          `Đã xuất Obsidian Canvas "${fileName}" (${visible.nodes.length} nút, ${visible.edges.length} cạnh · JSON Canvas 1.0).`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể xuất tệp Obsidian Canvas (.canvas).";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  exportWorkspaceAnkiCsv: () => {
    const { activeDocument, graph, crossSourceDocuments } = get();
    if (!activeDocument || !graph || graph.nodes.length === 0) {
      set({
        notice: nextNotice(
          "warning",
          "Chưa có bản đồ tri thức để xuất thẻ ôn tập Anki (.csv).",
        ),
      });
      return false;
    }

    try {
      const meta = {
        title: activeDocument.title,
        format: activeDocument.format,
        fileName: activeDocument.fileName,
        workspaceKind: activeDocument.workspaceKind,
        sourceDocumentTitles: crossSourceDocuments.map((d) => d.title),
      };
      const cards = buildAnkiFlashcards(graph, meta);
      if (cards.length === 0) {
        set({
          notice: nextNotice(
            "warning",
            "Chưa có nút khái niệm, bằng chứng hoặc câu hỏi đang mở để tạo thẻ ôn Anki.",
          ),
        });
        return false;
      }

      const csvContent = exportAtlasToAnkiCsv(graph, meta);
      const fileName = buildExportFileName(activeDocument.title, ".csv");
      triggerBrowserDownload(csvContent, fileName, "text/csv;charset=utf-8");
      set({
        notice: nextNotice(
          "success",
          `Đã xuất ${cards.length} thẻ ôn tập Anki "${fileName}" (UTF-8 BOM · RFC 4180).`,
        ),
      });
      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể xuất thẻ ôn tập Anki (.csv).";
      set({ notice: nextNotice("error", msg) });
      return false;
    }
  },

  importWorkspaceJson: async (file: File) => {
    if (file.size > MAX_IMPORT_JSON_BYTES) {
      set({
        notice: nextNotice(
          "error",
          `Tệp "${file.name}" vượt giới hạn an toàn ${(
            MAX_IMPORT_JSON_BYTES /
            (1024 * 1024)
          ).toFixed(0)} MB cho bản sao lưu .mindatlas.json.`,
        ),
      });
      return false;
    }

    try {
      const rawText = await file.text();
      const existingIds = get().documents.map((d) => d.id);
      const parsed = parseAtlasBackupJson(rawText, {
        existingDocumentIds: existingIds,
      });

      if (!parsed.ok) {
        set({
          notice: nextNotice("error", `Nhập thất bại: ${parsed.error}`),
        });
        return false;
      }

      get().parseState.abortController?.abort();
      get().synthesisState.abortController?.abort();
      cancelPendingGraphPersist();

      const { document: importedDoc, units: importedUnits, graph: importedGraph, remappedDocumentId } =
        parsed.data;

      await saveImportedWorkspace(importedDoc, importedUnits, importedGraph);
      setLastActiveDocumentId(importedDoc.id);
      const documents = await listDocuments();

      let importedCrossSources: AtlasDocument[] = [];
      let importedReaderDocId: string | null = null;
      let readerUnits = importedUnits;
      let readerBlob: Blob | null = null;
      if (
        importedDoc.workspaceKind === "cross" &&
        importedDoc.sourceDocumentIds &&
        importedDoc.sourceDocumentIds.length > 0
      ) {
        importedCrossSources = await resolveCrossSourceDocuments(
          importedDoc.sourceDocumentIds,
        );
        importedReaderDocId = importedCrossSources[0]?.id ?? null;
        if (importedReaderDocId) {
          const bundle = await loadSourceReaderBundle(importedReaderDocId);
          if (bundle.units.length > 0) {
            readerUnits = bundle.units;
            readerBlob = bundle.blob;
          }
        }
      }

      set((state) => ({
        documents,
        activeDocumentId: importedDoc.id,
        activeDocument: importedDoc,
        activeBlob: readerBlob,
        units: readerUnits,
        crossSourceDocuments: importedCrossSources,
        activeReaderDocumentId: importedReaderDocId,
        graph: importedGraph,
        ...deriveSubtreeMeta(importedGraph),
        isDemoMode: false,
        graphHasSavedViewport: true,
        rightPaneTab: "canvas",
        compactActivePane: "atlas",
        zoomTier: resolveEffectiveZoomTier(
          importedGraph.viewport.zoom,
          state.zoomTierMode,
        ),
        softLimitPrompt: null,
        parseState: { status: "idle", abortController: null },
        ocrState: buildIdleOcrState(importedDoc.id),
        synthesisState: buildIdleSynthesisState(importedGraph),
        expandingNodeId: null,
        activeUnitIndex: readerUnits[0]?.unitIndex ?? 1,
        navigationNonce: state.navigationNonce + 1,
        activeAnchor: null,
        selectedNodeId: importedGraph.nodes[0]?.id ?? null,
        selectedEdgeId: null,
        editingNodeId: null,
        graphHistory: createGraphHistory(),
        notice: nextNotice(
          "success",
          `Đã nhập "${importedDoc.title}" (${importedGraph.nodes.length} nút) vào IndexedDB${
            remappedDocumentId ? " (đã tự cấp ID mới tránh ghi đè bản cũ)" : ""
          }.`,
        ),
      }));

      return true;
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Không thể đọc tệp .mindatlas.json.";
      set({
        notice: nextNotice("error", `Nhập thất bại: ${msg}`),
      });
      return false;
    }
  },

  runPdfOcr: async (options?: { unitIndices?: number[] }) => {
    const { activeDocument, activeBlob, units, atlasLanguage } = get();
    if (!activeDocument || activeDocument.format !== "pdf" || !activeBlob) {
      set({
        notice: nextNotice(
          "warning",
          "Hãy mở một tệp PDF gốc để chạy nhận diện chữ (OCR) bằng Gemini Vision.",
        ),
      });
      return;
    }

    const detected = detectScannedUnits(units);
    const targetUnitIndices =
      options?.unitIndices && options.unitIndices.length > 0
        ? options.unitIndices
        : detected.scannedIndices;

    if (targetUnitIndices.length === 0) {
      set({
        notice: nextNotice(
          "info",
          "Tất cả trang của tệp PDF này đã có lớp chữ (hoặc đã được OCR).",
        ),
      });
      return;
    }

    get().ocrState.abortController?.abort();
    const abortController = new AbortController();
    const targetDocumentId = activeDocument.id;
    const apiKey = getStoredGeminiApiKey();

    set({
      ocrState: {
        status: "running",
        documentId: targetDocumentId,
        completed: 0,
        total: targetUnitIndices.length,
        currentPages: [],
        phase: `Đang khởi tạo OCR cho ${targetUnitIndices.length} trang…`,
        abortController,
      },
    });

    try {
      const result = await runPdfOcrPipeline({
        blob: activeBlob,
        units,
        targetUnitIndices,
        apiKey,
        language: atlasLanguage,
        signal: abortController.signal,
        onProgress: (progress) => {
          set((state) => {
            if (state.ocrState.abortController !== abortController) {
              return state;
            }
            return {
              ocrState: {
                ...state.ocrState,
                status: "running",
                completed: progress.completed,
                total: progress.total,
                currentPages: progress.currentUnitIndices,
                phase: progress.phase,
              },
            };
          });
        },
        onBatchComplete: async (batchUpdatedUnits, meta) => {
          const currentState = get();
          if (currentState.activeDocumentId !== targetDocumentId) {
            // Still persist completed OCR pages to Dexie even if user switched document
            await updateDocumentUnits(targetDocumentId, batchUpdatedUnits, {
              isScanned: true,
            });
            return;
          }

          const updatedMap = new Map<number, DocumentUnit>();
          for (const u of currentState.units) {
            updatedMap.set(u.unitIndex, u);
          }
          for (const u of batchUpdatedUnits) {
            updatedMap.set(u.unitIndex, u);
          }
          const mergedUnits = Array.from(updatedMap.values()).sort(
            (a, b) => a.unitIndex - b.unitIndex,
          );

          const remainingAfterBatch = detectScannedUnits(mergedUnits).scannedIndices;
          const sampleText = mergedUnits
            .filter((u) => u.plainText.length > 0)
            .slice(0, 8)
            .map((u) => u.plainText.slice(0, 500))
            .join("\n");
          const detectedLanguage =
            sampleText.length > 0
              ? detectDocumentLanguage(sampleText)
              : currentState.activeDocument?.language ?? "en";

          const docPatch = {
            isScanned: true,
            ocrProcessed: remainingAfterBatch.length === 0,
            language: detectedLanguage,
          };

          await updateDocumentUnits(targetDocumentId, batchUpdatedUnits, docPatch);

          const now = Date.now();
          set((state) => {
            if (state.activeDocumentId !== targetDocumentId || !state.activeDocument) {
              return state;
            }
            const nextDoc: AtlasDocument = {
              ...state.activeDocument,
              ...docPatch,
              updatedAt: now,
            };
            const nextDocuments = state.documents.map((doc) =>
              doc.id === targetDocumentId ? nextDoc : doc,
            );
            const nextQuota =
              meta.remainingOcrPages !== undefined && state.freeTrialQuota
                ? {
                    ...state.freeTrialQuota,
                    remainingOcrPages: meta.remainingOcrPages,
                  }
                : state.freeTrialQuota;

            return {
              units: mergedUnits,
              activeDocument: nextDoc,
              documents: nextDocuments,
              freeTrialQuota: nextQuota,
            };
          });
        },
      });

      if (!apiKey) {
        void get().fetchFreeTrialQuota();
      }

      if (result.aborted) {
        set((state) => ({
          ocrState:
            state.ocrState.abortController === abortController
              ? {
                  ...state.ocrState,
                  status: "cancelled",
                  completed: result.processedCount,
                  total: result.totalTargetCount,
                  currentPages: [],
                  phase: undefined,
                  abortController: null,
                }
              : state.ocrState,
          notice: nextNotice(
            "warning",
            result.processedCount > 0
              ? `Đã hủy OCR. Đã lưu kết quả ${result.processedCount}/${result.totalTargetCount} trang vào IndexedDB.`
              : "Đã hủy quá trình nhận diện chữ (OCR).",
          ),
        }));
        return;
      }

      set((state) => ({
        ocrState:
          state.ocrState.abortController === abortController
            ? {
                ...state.ocrState,
                status: "complete",
                completed: result.processedCount,
                total: result.totalTargetCount,
                currentPages: [],
                phase: undefined,
                abortController: null,
              }
            : state.ocrState,
        notice: nextNotice(
          "success",
          `Đã OCR xong ${result.processedCount} trang bằng Gemini Vision và lưu vào IndexedDB. Bạn có thể bôi đen chữ hoặc bấm Generate Atlas ngay.`,
        ),
      }));
    } catch (error) {
      if (!apiKey) {
        void get().fetchFreeTrialQuota();
      }

      if (error instanceof PdfOcrError) {
        const shouldPromptByok =
          error.code === "FREE_QUOTA_EXCEEDED" ||
          error.code === "MISSING_API_KEY" ||
          error.code === "INVALID_API_KEY";

        set((state) => ({
          ocrState:
            state.ocrState.abortController === abortController
              ? {
                  ...state.ocrState,
                  status: "error",
                  currentPages: [],
                  phase: undefined,
                  errorCode: error.code,
                  errorMessage: error.message,
                  abortController: null,
                }
              : state.ocrState,
          freeTrialQuota:
            error.remainingOcrPages !== undefined && state.freeTrialQuota
              ? {
                  ...state.freeTrialQuota,
                  remainingOcrPages: error.remainingOcrPages,
                }
              : state.freeTrialQuota,
          notice: nextNotice(
            error.code === "FREE_QUOTA_EXCEEDED" ? "warning" : "error",
            error.message,
            shouldPromptByok
              ? { label: "Nhập API Key (BYOK)", type: "open-byok" }
              : undefined,
          ),
        }));
        return;
      }

      const message =
        error instanceof Error
          ? error.message
          : "Không thể hoàn tất nhận diện chữ (OCR) cho tệp PDF này.";
      set((state) => ({
        ocrState:
          state.ocrState.abortController === abortController
            ? {
                ...state.ocrState,
                status: "error",
                currentPages: [],
                phase: undefined,
                errorCode: "MODEL_ERROR",
                errorMessage: message,
                abortController: null,
              }
            : state.ocrState,
        notice: nextNotice("error", message),
      }));
    }
  },

  cancelPdfOcr: () => {
    get().ocrState.abortController?.abort();
  },

  stopSynthesis: () => {
    get().synthesisState.abortController?.abort();
  },

  clearSynthesisError: () => {
    set((state) => ({
      synthesisState:
        state.synthesisState.status === "error"
          ? buildIdleSynthesisState(state.graph)
          : state.synthesisState,
    }));
  },

  clearNotice: () => {
    set({ notice: null });
  },
}));
