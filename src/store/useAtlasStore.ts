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
  listDocuments,
  loadMostRecentWorkspace,
  saveDocumentBundle,
  saveGraph,
  setLastActiveDocumentId,
  touchDocument,
} from "@/lib/db";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import { inspectPdfMetadata, parsePdfDocument } from "@/lib/parsers/pdf-parser";
import { inspectPptxMetadata, parsePptxDocument } from "@/lib/parsers/pptx-parser";
import type {
  AtlasDocument,
  AtlasGraphRecord,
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

interface AtlasStoreState {
  documents: AtlasDocument[];
  activeDocumentId: string | null;
  activeDocument: AtlasDocument | null;
  activeBlob: Blob | null;
  units: DocumentUnit[];
  graph: AtlasGraphRecord | null;
  isDemoMode: boolean;
  isHydrating: boolean;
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
  loadInstantDemo: (options?: { silent?: boolean }) => void;
  ingestFile: (file: File, options?: IngestFileOptions) => Promise<void>;
  confirmSoftLimitPrompt: (unitRange?: [number, number]) => Promise<void>;
  dismissSoftLimitPrompt: () => void;
  cancelParsing: () => void;
  selectDocument: (documentId: string) => Promise<void>;
  deleteDocument: (documentId: string) => Promise<void>;
  setActiveUnitIndex: (unitIndex: number) => void;
  jumpToUnit: (unitIndex: number) => void;
  focusAnchor: (anchor: SourceAnchor) => void;
  clearActiveAnchor: () => void;
  selectNode: (nodeId: string | null) => void;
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
      const workspace = await loadMostRecentWorkspace();

      // First-time visit (empty IndexedDB): open Instant Demo directly (0 API calls)
      if (workspace.documents.length === 0) {
        const demo = createInstantDemoBundle();
        set({
          documents: [],
          activeDocumentId: demo.document.id,
          activeDocument: demo.document,
          activeBlob: null,
          units: demo.units,
          graph: demo.graph,
          isDemoMode: true,
          activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          selectedNodeId: demo.graph.nodes[0]?.id ?? null,
          synthesisState: buildIdleSynthesisState(demo.graph),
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

  loadInstantDemo: (options) => {
    get().parseState.abortController?.abort();
    get().synthesisState.abortController?.abort();

    const demo = createInstantDemoBundle();
    set((state) => ({
      activeDocumentId: demo.document.id,
      activeDocument: demo.document,
      activeBlob: null,
      units: demo.units,
      graph: demo.graph,
      isDemoMode: true,
      softLimitPrompt: null,
      parseState: { status: "idle", abortController: null },
      synthesisState: buildIdleSynthesisState(demo.graph),
      activeUnitIndex: demo.units[0]?.unitIndex ?? 1,
      navigationNonce: state.navigationNonce + 1,
      activeAnchor: null,
      selectedNodeId: demo.graph.nodes[0]?.id ?? null,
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

  clearActiveAnchor: () => {
    set({ activeAnchor: null });
  },

  selectNode: (nodeId: string | null) => {
    set({ selectedNodeId: nodeId });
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
            return {
              graph: partialGraph,
              synthesisState: {
                ...state.synthesisState,
                status: "streaming",
                elapsedMs: event.elapsedMs,
                nodeCount: partialGraph.nodes.length,
                edgeCount: partialGraph.edges.length,
                groundedAnchorCount: countGroundedAnchors(partialGraph),
              },
            };
          });
        },
      });

      if (
        abortController.signal.aborted ||
        get().synthesisState.abortController !== abortController
      ) {
        return;
      }

      const finalGraph = buildAtlasGraphFromSynthesis({
        document: activeDocument,
        units,
        batch: result.batch,
        isComplete: true,
        version: nextVersion,
      });

      // Persist synthesized graph into Dexie `graphs` table for F5 persistence
      if (!isDemoMode) {
        await saveGraph(finalGraph);
      }

      const groundedCount = countGroundedAnchors(finalGraph);
      set({
        graph: finalGraph,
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
      });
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
