"use client";

import { create } from "zustand";
import {
  clearStoredGeminiApiKey,
  getStoredAtlasLanguage,
  getStoredGeminiApiKey,
  maskApiKey,
  setStoredAtlasLanguage,
  setStoredGeminiApiKey,
} from "@/lib/ai/byok-storage";
import { chunkDocumentUnits } from "@/lib/ai/chunker";
import {
  AtlasSynthesisError,
  streamAtlasAnalysis,
} from "@/lib/ai/client-stream";
import { buildAtlasGraphFromSynthesis } from "@/lib/ai/graph-mapper";
import {
  analyzeRequestSchema,
  type AnalyzeErrorCode,
  type AnalyzeMode,
  type AtlasLanguage,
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
  saveDocumentBundle,
  saveGraph,
  setLastActiveDocumentId,
  touchDocument,
} from "@/lib/db";
import {
  createInstantDemoBundle,
  INSTANT_DEMO_DOCUMENT_ID,
} from "@/lib/demo/instant-demo";
import {
  computeAtlasLayout,
  createDebouncedLayoutScheduler,
  LAYOUT_STREAM_DEBOUNCE_MS,
} from "@/lib/layout/elk-layout";
import { resolveZoomTier, type ZoomTier } from "@/lib/layout/semantic-zoom";
import { inspectPdfMetadata, parsePdfDocument } from "@/lib/parsers/pdf-parser";
import { inspectPptxMetadata, parsePptxDocument } from "@/lib/parsers/pptx-parser";
import type {
  AtlasDocument,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasViewport,
  DocumentFormat,
  DocumentMimeType,
  DocumentUnit,
  ParseProgress,
  SourceAnchor,
} from "@/types/atlas";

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

export interface StudioNotice {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  message: string;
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

export interface CanvasFocusTarget {
  nodeId: string;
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
  graph: AtlasGraphRecord | null;
  isDemoMode: boolean;
  isHydrating: boolean;
  isLayouting: boolean;
  graphHasSavedViewport: boolean;
  layoutNonce: number;
  rightPaneTab: StudioRightTab;
  zoomTier: ZoomTier;
  canvasFocusTarget: CanvasFocusTarget | null;
  parseState: ParseState;
  synthesisState: SynthesisState;
  softLimitPrompt: SoftLimitPrompt | null;
  activeUnitIndex: number;
  navigationNonce: number;
  activeAnchor: SourceAnchor | null;
  anchorPulseNonce: number;
  selectedNodeId: string | null;
  atlasLanguage: AtlasLanguage;
  hasByokKey: boolean;
  maskedByokKey: string | null;
  byokModalOpen: boolean;
  notice: StudioNotice | null;

  hydrateWorkspace: () => Promise<void>;
  loadInstantDemo: (options?: { silent?: boolean; resetLayout?: boolean }) => Promise<void>;
  ingestFile: (file: File, options?: IngestFileOptions) => Promise<void>;
  confirmSoftLimitPrompt: (unitRange?: [number, number]) => Promise<void>;
  dismissSoftLimitPrompt: () => void;
  cancelParsing: () => void;
  selectDocument: (documentId: string) => Promise<void>;
  deleteDocument: (documentId: string) => Promise<void>;
  setRightPaneTab: (tab: StudioRightTab) => void;
  syncZoomTier: (zoom: number, resetHysteresis?: boolean) => void;
  setActiveUnitIndex: (unitIndex: number) => void;
  jumpToUnit: (unitIndex: number) => void;
  focusAnchor: (anchor: SourceAnchor) => void;
  focusAnchorFromNode: (nodeId: string, anchor: SourceAnchor) => void;
  focusNodeInCanvas: (nodeId: string, anchor?: SourceAnchor) => void;
  clearActiveAnchor: () => void;
  selectNode: (nodeId: string | null) => void;
  pinNodePosition: (nodeId: string, position: { x: number; y: number }) => void;
  updateCanvasViewport: (viewport: AtlasViewport) => void;
  relayoutGraph: (options?: RelayoutOptions) => Promise<void>;
  setAtlasLanguage: (language: AtlasLanguage) => void;
  setByokModalOpen: (open: boolean) => void;
  saveByokKey: (apiKey: string) => void;
  removeByokKey: () => void;
  generateAtlas: (options?: GenerateAtlasOptions) => Promise<void>;
  stopSynthesis: () => void;
  clearSynthesisError: () => void;
  clearNotice: () => void;
}

let noticeCounter = 1;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let layoutRequestSeq = 0;

function cancelPendingGraphPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

function sanitizeGraphForStorage(graph: AtlasGraphRecord): AtlasGraphRecord {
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
      data: node.data,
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
): StudioNotice {
  return { id: noticeCounter++, kind, message };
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

function countGroundedAnchors(graph: AtlasGraphRecord | null): number {
  if (!graph) return 0;
  let total = 0;
  for (const node of graph.nodes) {
    total += node.data.anchors.length;
  }
  return total;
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
  graph: null,
  isDemoMode: false,
  isHydrating: true,
  isLayouting: false,
  graphHasSavedViewport: false,
  layoutNonce: 0,
  rightPaneTab: "canvas",
  zoomTier: "meso",
  canvasFocusTarget: null,
  parseState: { status: "idle", abortController: null },
  synthesisState: buildIdleSynthesisState(null),
  softLimitPrompt: null,
  activeUnitIndex: 1,
  navigationNonce: 0,
  activeAnchor: null,
  anchorPulseNonce: 0,
  selectedNodeId: null,
  atlasLanguage: "auto",
  hasByokKey: false,
  maskedByokKey: null,
  byokModalOpen: false,
  notice: null,

  hydrateWorkspace: async () => {
    const storedKey = getStoredGeminiApiKey();
    const storedLanguage = getStoredAtlasLanguage();

    set({
      isHydrating: true,
      atlasLanguage: storedLanguage,
      hasByokKey: Boolean(storedKey),
      maskedByokKey: maskApiKey(storedKey),
    });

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

        set({
          documents: workspace.documents,
          activeDocumentId: demo.document.id,
          activeDocument: demo.document,
          activeBlob: null,
          units: demo.units,
          graph: demoGraph,
          isDemoMode: true,
          graphHasSavedViewport: hasSavedViewport,
          zoomTier: resolveZoomTier(demoGraph.viewport.zoom),
          activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          selectedNodeId: demoGraph.nodes[0]?.id ?? null,
          synthesisState: buildIdleSynthesisState(demoGraph),
          isHydrating: false,
        });
        return;
      }

      const firstUnit = workspace.units[0]?.unitIndex ?? 1;
      set({
        documents: workspace.documents,
        activeDocumentId: workspace.activeDocument?.id ?? null,
        activeDocument: workspace.activeDocument,
        activeBlob: workspace.activeBlob,
        units: workspace.units,
        graph: workspace.graph,
        isDemoMode: false,
        graphHasSavedViewport: Boolean(workspace.graph),
        zoomTier: workspace.graph
          ? resolveZoomTier(workspace.graph.viewport.zoom)
          : "meso",
        activeUnitIndex: firstUnit,
        activeAnchor: null,
        selectedNodeId: workspace.graph?.nodes[0]?.id ?? null,
        synthesisState: buildIdleSynthesisState(workspace.graph),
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

    set((state) => ({
      activeDocumentId: demo.document.id,
      activeDocument: demo.document,
      activeBlob: null,
      units: demo.units,
      graph: demoGraph,
      isDemoMode: true,
      graphHasSavedViewport: hasSavedViewport,
      layoutNonce: hasSavedViewport ? state.layoutNonce : state.layoutNonce + 1,
      zoomTier: resolveZoomTier(demoGraph.viewport.zoom),
      softLimitPrompt: null,
      parseState: { status: "idle", abortController: null },
      synthesisState: buildIdleSynthesisState(demoGraph),
      activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
      navigationNonce: state.navigationNonce + 1,
      activeAnchor: null,
      selectedNodeId: demoGraph.nodes[0]?.id ?? null,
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

    // Cancel any previous in-flight parse or synthesis cleanly
    get().parseState.abortController?.abort();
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

        set({
          documents,
          activeDocumentId: freshDoc.id,
          activeDocument: freshDoc,
          activeBlob: blob ?? null,
          units,
          graph: existingGraph ?? null,
          isDemoMode: false,
          graphHasSavedViewport: Boolean(existingGraph),
          zoomTier: existingGraph
            ? resolveZoomTier(existingGraph.viewport.zoom)
            : "meso",
          activeUnitIndex: units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          selectedNodeId: existingGraph?.nodes[0]?.id ?? null,
          parseState: { status: "idle", abortController: null },
          synthesisState: buildIdleSynthesisState(existingGraph ?? null),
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
      };

      const blob = new Blob([buffer], { type: detected.mimeType });
      await saveDocumentBundle(atlasDoc, blob, parsed.units);
      setLastActiveDocumentId(atlasDoc.id);

      const [documents, existingGraph] = await Promise.all([
        listDocuments(),
        existing ? getGraph(existing.id) : Promise.resolve(undefined),
      ]);
      const firstUnitIndex = parsed.units[0]?.unitIndex ?? 1;

      set({
        documents,
        activeDocumentId: atlasDoc.id,
        activeDocument: atlasDoc,
        activeBlob: blob,
        units: parsed.units,
        graph: existingGraph ?? null,
        isDemoMode: false,
        graphHasSavedViewport: Boolean(existingGraph),
        zoomTier: existingGraph
          ? resolveZoomTier(existingGraph.viewport.zoom)
          : "meso",
        activeUnitIndex: firstUnitIndex,
        activeAnchor: null,
        selectedNodeId: existingGraph?.nodes[0]?.id ?? null,
        parseState: { status: "idle", abortController: null },
        synthesisState: buildIdleSynthesisState(existingGraph ?? null),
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
      get().synthesisState.abortController?.abort();
      cancelPendingGraphPersist();

      const doc = await getDocument(documentId);
      if (!doc) return;

      await touchDocument(documentId);
      setLastActiveDocumentId(documentId);

      const [documents, blob, units, graph] = await Promise.all([
        listDocuments(),
        getDocumentBlob(documentId),
        getDocumentUnits(documentId),
        getGraph(documentId),
      ]);
      const freshDoc = documents.find((d) => d.id === documentId) ?? doc;

      set({
        documents,
        activeDocumentId: freshDoc.id,
        activeDocument: freshDoc,
        activeBlob: blob ?? null,
        units,
        graph: graph ?? null,
        isDemoMode: false,
        graphHasSavedViewport: Boolean(graph),
        zoomTier: graph ? resolveZoomTier(graph.viewport.zoom) : "meso",
        activeUnitIndex: units[0]?.unitIndex ?? 1,
        activeAnchor: null,
        selectedNodeId: graph?.nodes[0]?.id ?? null,
        synthesisState: buildIdleSynthesisState(graph ?? null),
      });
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
        get().synthesisState.abortController?.abort();
        cancelPendingGraphPersist();
      }

      await deleteDocumentFromDb(documentId);
      const remaining = await listDocuments();

      if (get().activeDocumentId === documentId) {
        if (remaining.length > 0) {
          const nextDoc = remaining[0];
          setLastActiveDocumentId(nextDoc.id);
          const [blob, units, graph] = await Promise.all([
            getDocumentBlob(nextDoc.id),
            getDocumentUnits(nextDoc.id),
            getGraph(nextDoc.id),
          ]);
          set({
            documents: remaining,
            activeDocumentId: nextDoc.id,
            activeDocument: nextDoc,
            activeBlob: blob ?? null,
            units,
            graph: graph ?? null,
            isDemoMode: false,
            graphHasSavedViewport: Boolean(graph),
            zoomTier: graph ? resolveZoomTier(graph.viewport.zoom) : "meso",
            activeUnitIndex: units[0]?.unitIndex ?? 1,
            activeAnchor: null,
            selectedNodeId: graph?.nodes[0]?.id ?? null,
            synthesisState: buildIdleSynthesisState(graph ?? null),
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
            graph: null,
            isDemoMode: false,
            activeUnitIndex: 1,
            activeAnchor: null,
            selectedNodeId: null,
            synthesisState: buildIdleSynthesisState(null),
            notice: nextNotice(
              "info",
              `Đã xóa "${target?.fileName ?? documentId}" khỏi IndexedDB.`,
            ),
          });
        }
      } else {
        set({
          documents: remaining,
          notice: nextNotice(
            "info",
            `Đã xóa "${target?.fileName ?? documentId}" khỏi IndexedDB.`,
          ),
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể xóa tài liệu.";
      set({ notice: nextNotice("error", message) });
    }
  },

  setRightPaneTab: (tab: StudioRightTab) => {
    set({ rightPaneTab: tab });
  },

  syncZoomTier: (zoom: number, resetHysteresis = false) => {
    set((state) => {
      const nextTier = resolveZoomTier(
        zoom,
        resetHysteresis ? undefined : state.zoomTier,
      );
      if (nextTier === state.zoomTier) return state;
      return { zoomTier: nextTier };
    });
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
    }));
  },

  focusAnchor: (anchor: SourceAnchor) => {
    set((state) => ({
      activeUnitIndex: anchor.unitIndex,
      activeAnchor: anchor,
      anchorPulseNonce: state.anchorPulseNonce + 1,
    }));
  },

  focusAnchorFromNode: (nodeId: string, anchor: SourceAnchor) => {
    set((state) => ({
      selectedNodeId: nodeId,
      activeUnitIndex: anchor.unitIndex,
      activeAnchor: anchor,
      anchorPulseNonce: state.anchorPulseNonce + 1,
    }));
  },

  focusNodeInCanvas: (nodeId: string, anchor?: SourceAnchor) => {
    set((state) => ({
      selectedNodeId: nodeId,
      rightPaneTab: "canvas",
      canvasFocusTarget: {
        nodeId,
        nonce: (state.canvasFocusTarget?.nonce ?? 0) + 1,
      },
      ...(anchor
        ? {
            activeUnitIndex: anchor.unitIndex,
            activeAnchor: anchor,
            anchorPulseNonce: state.anchorPulseNonce + 1,
          }
        : {}),
    }));
  },

  clearActiveAnchor: () => {
    set({ activeAnchor: null });
  },

  selectNode: (nodeId: string | null) => {
    set({ selectedNodeId: nodeId });
  },

  pinNodePosition: (nodeId: string, position: { x: number; y: number }) => {
    const current = get().graph;
    if (!current) return;
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return;

    const nextX = Math.round(position.x);
    const nextY = Math.round(position.y);
    let changed = false;

    const nextNodes = current.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      changed = true;
      return {
        ...node,
        position: { x: nextX, y: nextY },
        data: {
          ...node.data,
          pinnedPosition: true,
        },
      };
    });

    if (!changed) return;

    const updatedGraph: AtlasGraphRecord = {
      ...current,
      nodes: nextNodes,
      updatedAt: Date.now(),
    };

    set({
      graph: updatedGraph,
      graphHasSavedViewport: true,
    });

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

      const updatedGraph: AtlasGraphRecord = {
        ...latest,
        nodes: result.nodes,
        updatedAt: Date.now(),
      };

      set((state) => ({
        graph: updatedGraph,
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

  setAtlasLanguage: (language: AtlasLanguage) => {
    setStoredAtlasLanguage(language);
    set({ atlasLanguage: language });
  },

  setByokModalOpen: (open: boolean) => {
    set({ byokModalOpen: open });
  },

  saveByokKey: (apiKey: string) => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      get().removeByokKey();
      return;
    }
    setStoredGeminiApiKey(trimmed);
    set((state) => ({
      hasByokKey: true,
      maskedByokKey: maskApiKey(trimmed),
      synthesisState:
        state.synthesisState.status === "error" &&
        (state.synthesisState.errorCode === "MISSING_API_KEY" ||
          state.synthesisState.errorCode === "INVALID_API_KEY")
          ? buildIdleSynthesisState(state.graph)
          : state.synthesisState,
      notice: nextNotice(
        "success",
        "Đã lưu Gemini API Key (BYOK) vào localStorage trình duyệt.",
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
        "Đã xóa Gemini API Key khỏi localStorage trình duyệt.",
      ),
    });
  },

  generateAtlas: async (options?: GenerateAtlasOptions) => {
    const { activeDocument, units, atlasLanguage, graph: previousGraph, isDemoMode } =
      get();

    if (!activeDocument || units.length === 0) {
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

    const mode: AnalyzeMode = options?.mode ?? "initial";
    const abortController = new AbortController();
    const startedAt = Date.now();
    const nextVersion = (previousGraph?.version ?? 0) + 1;
    let receivedAnyPartial = false;
    let chunkCount = 0;

    try {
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

      const parsedPayload = analyzeRequestSchema.safeParse({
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
      });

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

      const apiKey = getStoredGeminiApiKey();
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
          const partialGraph = buildAtlasGraphFromSynthesis({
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
            return {
              graph: {
                ...partialGraph,
                nodes: mergedNodes,
                viewport:
                  state.graph?.documentId === activeDocument.id
                    ? state.graph.viewport
                    : partialGraph.viewport,
              },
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

      const rawFinalGraph = buildAtlasGraphFromSynthesis({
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
      };

      // Persist synthesized graph into Dexie `graphs` table for F5 persistence
      if (!isDemoMode) {
        await saveGraph(sanitizeGraphForStorage(finalGraph));
      }

      const groundedCount = countGroundedAnchors(finalGraph);
      set((state) => ({
        graph: finalGraph,
        graphHasSavedViewport: false,
        layoutNonce: state.layoutNonce + 1,
        selectedNodeId: finalGraph.nodes[0]?.id ?? null,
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
        notice: nextNotice(
          "success",
          `Đã tổng hợp ${finalGraph.nodes.length} nút tri thức (${groundedCount} trích dẫn 0..1 đã định vị)${
            isDemoMode ? "." : " và lưu vào IndexedDB."
          }`,
        ),
      }));
    } catch (error) {
      const currentController = get().synthesisState.abortController;
      if (currentController && currentController !== abortController) {
        return;
      }

      if (isAbortError(error)) {
        const currentGraph = receivedAnyPartial ? get().graph : previousGraph;
        set({
          graph: currentGraph,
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
        return;
      }

      const errorCode: AnalyzeErrorCode =
        error instanceof AtlasSynthesisError ? error.code : "MODEL_ERROR";
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Không thể kết nối đường ống tổng hợp AI.";

      const restoredGraph = receivedAnyPartial ? get().graph : previousGraph;
      set({
        graph: restoredGraph,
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
          abortController: null,
        },
        notice: nextNotice("error", errorMessage),
      });
    }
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
