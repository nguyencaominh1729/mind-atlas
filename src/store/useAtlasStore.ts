"use client";

import { create } from "zustand";
import {
  computeContentHash,
  deleteDocument as deleteDocumentFromDb,
  detectFileFormat,
  evaluateSoftLimits,
  findDocumentByContentHash,
  getDocument,
  getDocumentBlob,
  getDocumentUnits,
  listDocuments,
  loadMostRecentWorkspace,
  saveDocumentBundle,
  setLastActiveDocumentId,
  touchDocument,
} from "@/lib/db";
import { inspectPdfMetadata, parsePdfDocument } from "@/lib/parsers/pdf-parser";
import { inspectPptxMetadata, parsePptxDocument } from "@/lib/parsers/pptx-parser";
import type {
  AtlasDocument,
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

interface AtlasStoreState {
  documents: AtlasDocument[];
  activeDocumentId: string | null;
  activeDocument: AtlasDocument | null;
  activeBlob: Blob | null;
  units: DocumentUnit[];
  isHydrating: boolean;
  parseState: ParseState;
  softLimitPrompt: SoftLimitPrompt | null;
  activeUnitIndex: number;
  navigationNonce: number;
  activeAnchor: SourceAnchor | null;
  anchorPulseNonce: number;
  notice: StudioNotice | null;

  hydrateWorkspace: () => Promise<void>;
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

export const useAtlasStore = create<AtlasStoreState>((set, get) => ({
  documents: [],
  activeDocumentId: null,
  activeDocument: null,
  activeBlob: null,
  units: [],
  isHydrating: true,
  parseState: { status: "idle", abortController: null },
  softLimitPrompt: null,
  activeUnitIndex: 1,
  navigationNonce: 0,
  activeAnchor: null,
  anchorPulseNonce: 0,
  notice: null,

  hydrateWorkspace: async () => {
    set({ isHydrating: true });
    try {
      const workspace = await loadMostRecentWorkspace();
      const firstUnit = workspace.units[0]?.unitIndex ?? 1;
      set({
        documents: workspace.documents,
        activeDocumentId: workspace.activeDocument?.id ?? null,
        activeDocument: workspace.activeDocument,
        activeBlob: workspace.activeBlob,
        units: workspace.units,
        activeUnitIndex: firstUnit,
        activeAnchor: null,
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

    // Cancel any previous in-flight parse cleanly
    const prevController = get().parseState.abortController;
    if (prevController) {
      prevController.abort();
    }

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
        const [documents, blob, units] = await Promise.all([
          listDocuments(),
          getDocumentBlob(existing.id),
          getDocumentUnits(existing.id),
        ]);
        const freshDoc = documents.find((d) => d.id === existing.id) ?? existing;

        set({
          documents,
          activeDocumentId: freshDoc.id,
          activeDocument: freshDoc,
          activeBlob: blob ?? null,
          units,
          activeUnitIndex: units[0]?.unitIndex ?? 1,
          activeAnchor: null,
          parseState: { status: "idle", abortController: null },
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

      const documents = await listDocuments();
      const firstUnitIndex = parsed.units[0]?.unitIndex ?? 1;

      set({
        documents,
        activeDocumentId: atlasDoc.id,
        activeDocument: atlasDoc,
        activeBlob: blob,
        units: parsed.units,
        activeUnitIndex: firstUnitIndex,
        activeAnchor: null,
        parseState: { status: "idle", abortController: null },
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
    const controller = get().parseState.abortController;
    if (controller) {
      controller.abort();
    }
  },

  selectDocument: async (documentId: string) => {
    try {
      const doc = await getDocument(documentId);
      if (!doc) return;

      await touchDocument(documentId);
      setLastActiveDocumentId(documentId);

      const [documents, blob, units] = await Promise.all([
        listDocuments(),
        getDocumentBlob(documentId),
        getDocumentUnits(documentId),
      ]);
      const freshDoc = documents.find((d) => d.id === documentId) ?? doc;

      set({
        documents,
        activeDocumentId: freshDoc.id,
        activeDocument: freshDoc,
        activeBlob: blob ?? null,
        units,
        activeUnitIndex: units[0]?.unitIndex ?? 1,
        activeAnchor: null,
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
      await deleteDocumentFromDb(documentId);
      const remaining = await listDocuments();

      if (get().activeDocumentId === documentId) {
        if (remaining.length > 0) {
          const nextDoc = remaining[0];
          setLastActiveDocumentId(nextDoc.id);
          const [blob, units] = await Promise.all([
            getDocumentBlob(nextDoc.id),
            getDocumentUnits(nextDoc.id),
          ]);
          set({
            documents: remaining,
            activeDocumentId: nextDoc.id,
            activeDocument: nextDoc,
            activeBlob: blob ?? null,
            units,
            activeUnitIndex: units[0]?.unitIndex ?? 1,
            activeAnchor: null,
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
            activeUnitIndex: 1,
            activeAnchor: null,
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
    // Clamp to nearest available unitIndex (important when parsed with a custom unitRange)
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

  clearNotice: () => {
    set({ notice: null });
  },
}));
