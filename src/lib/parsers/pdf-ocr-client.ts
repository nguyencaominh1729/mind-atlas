import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  convertOcrBlocksToSourceUnit,
  OCR_CLIENT_BATCH_SIZE,
  OCR_JPEG_QUALITY,
  OCR_MAX_IMAGE_EDGE_PX,
  OCR_MAX_PAGES_PER_REQUEST,
  ocrApiResponseSchema,
} from "@/lib/ai/ocr-schema";
import {
  analyzeErrorCodeSchema,
  type AnalyzeErrorCode,
  type AtlasLanguage,
} from "@/lib/ai/schemas";
import { loadPdfJsClient } from "@/lib/parsers/pdf-parser";
import type { DocumentUnit } from "@/types/atlas";

export class PdfOcrError extends Error {
  readonly code: AnalyzeErrorCode;
  readonly status?: number;
  readonly resetAt?: string;
  readonly remainingOcrPages?: number;

  constructor(
    code: AnalyzeErrorCode,
    message: string,
    options?: {
      status?: number;
      resetAt?: string;
      remainingOcrPages?: number;
    },
  ) {
    super(message);
    this.name = "PdfOcrError";
    this.code = code;
    this.status = options?.status;
    this.resetAt = options?.resetAt;
    this.remainingOcrPages = options?.remainingOcrPages;
  }
}

export interface PdfOcrProgress {
  completed: number;
  total: number;
  currentUnitIndices: number[];
  phase: string;
}

export interface RunPdfOcrParams {
  blob: Blob;
  units: readonly DocumentUnit[];
  targetUnitIndices: readonly number[];
  apiKey?: string | null;
  language?: AtlasLanguage;
  batchSize?: number;
  maxEdgePx?: number;
  quality?: number;
  signal?: AbortSignal;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: PdfOcrProgress) => void;
  onBatchComplete?: (
    updatedBatchUnits: DocumentUnit[],
    meta: { remainingOcrPages?: number },
  ) => Promise<void> | void;
}

export interface RunPdfOcrResult {
  updatedUnits: DocumentUnit[];
  processedCount: number;
  totalTargetCount: number;
  aborted: boolean;
  remainingOcrPages?: number;
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  if (
    error &&
    typeof error === "object" &&
    "name" in error &&
    String(error.name) === "RenderingCancelledException"
  ) {
    return true;
  }
  return false;
}

/**
 * Computes a deterministic render scale so the rendered canvas longest edge
 * never exceeds `maxEdgePx` (default 1400px) while keeping scanned text sharp
 * and JPEG payload sizes well below Vercel's 4.5 MB limit.
 */
export function computeOcrRenderScale(
  baseWidth: number,
  baseHeight: number,
  maxEdgePx = OCR_MAX_IMAGE_EDGE_PX,
): number {
  const longest = Math.max(baseWidth, baseHeight);
  if (!Number.isFinite(longest) || longest <= 0) {
    return 1;
  }
  const safeMaxEdge = Math.max(320, maxEdgePx);
  const rawScale = safeMaxEdge / longest;
  return Math.min(rawScale, 2.5);
}

/**
 * Renders a single PDF page onto an offscreen white-backed `<canvas>` and
 * exports a compressed JPEG base64 payload (without the `data:` URL prefix).
 */
async function renderPdfPageToJpegBase64(
  pdf: PDFDocumentProxy,
  pageNum: number,
  options: {
    maxEdgePx: number;
    quality: number;
    signal?: AbortSignal;
  },
): Promise<{ mimeType: "image/jpeg"; dataBase64: string }> {
  if (options.signal?.aborted) {
    throw new DOMException("OCR render aborted", "AbortError");
  }

  const page = await pdf.getPage(pageNum);
  let renderTask: RenderTask | null = null;
  const canvas = document.createElement("canvas");

  const onAbort = () => {
    try {
      renderTask?.cancel();
    } catch {
      // Ignore cancel edge cases
    }
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = computeOcrRenderScale(
      baseViewport.width,
      baseViewport.height,
      options.maxEdgePx,
    );
    const renderViewport = page.getViewport({ scale });

    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));

    // JPEG has no alpha channel: paint solid white background before PDF rendering
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    renderTask = page.render({
      canvas,
      viewport: renderViewport,
    });

    await renderTask.promise;
    if (options.signal?.aborted) {
      throw new DOMException("OCR render aborted", "AbortError");
    }

    const dataUrl = canvas.toDataURL("image/jpeg", options.quality);
    const commaIdx = dataUrl.indexOf(",");
    const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    if (!dataBase64 || dataBase64.length < 16) {
      throw new PdfOcrError(
        "INVALID_REQUEST",
        `Không thể kết xuất ảnh JPEG hợp lệ cho trang ${pageNum}.`,
      );
    }

    return {
      mimeType: "image/jpeg",
      dataBase64,
    };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    renderTask = null;
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function parseRemainingHeader(response: Response): number | undefined {
  const raw =
    response.headers.get("X-MindAtlas-Ocr-Quota-Remaining") ??
    response.headers.get("X-MindAtlas-Quota-Remaining");
  if (raw === null) return undefined;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Client-side PDF Scan OCR pipeline:
 * 1. Renders target scanned PDF pages via local `pdfjs-dist` to compressed JPEG
 *    (max longest edge 1400px, quality 0.78).
 * 2. Sends sequential batches (`2` pages/request) to `POST /api/ocr` with
 *    optional BYOK header and `AbortSignal` support.
 * 3. Normalizes `box_2d` (0..1000) -> `DocumentUnit` spans (0..1) and invokes
 *    `onBatchComplete` immediately after each batch so completed pages are saved
 *    even if the user cancels mid-way.
 */
export async function runPdfOcrPipeline(
  params: RunPdfOcrParams,
): Promise<RunPdfOcrResult> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new PdfOcrError(
      "INVALID_REQUEST",
      "Pipeline OCR PDF chỉ chạy trên trình duyệt.",
    );
  }

  const unitByIndex = new Map<number, DocumentUnit>();
  for (const unit of params.units) {
    unitByIndex.set(unit.unitIndex, unit);
  }

  const uniqueTargets = Array.from(
    new Set(
      params.targetUnitIndices.filter((idx) => unitByIndex.has(idx)),
    ),
  ).sort((a, b) => a - b);

  if (uniqueTargets.length === 0) {
    return {
      updatedUnits: [],
      processedCount: 0,
      totalTargetCount: 0,
      aborted: false,
    };
  }

  const batchSize = Math.max(
    1,
    Math.min(
      OCR_MAX_PAGES_PER_REQUEST,
      Math.floor(params.batchSize ?? OCR_CLIENT_BATCH_SIZE),
    ),
  );
  const maxEdgePx = params.maxEdgePx ?? OCR_MAX_IMAGE_EDGE_PX;
  const quality = params.quality ?? OCR_JPEG_QUALITY;
  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = params.endpoint ?? "/api/ocr";
  const language: AtlasLanguage = params.language ?? "auto";

  const pdfjs = await loadPdfJsClient();
  const rawBuffer = await params.blob.arrayBuffer();
  if (params.signal?.aborted) {
    return {
      updatedUnits: [],
      processedCount: 0,
      totalTargetCount: uniqueTargets.length,
      aborted: true,
    };
  }

  const copy = new Uint8Array(rawBuffer);
  const loadingTask: PDFDocumentLoadingTask = pdfjs.getDocument({ data: copy });
  const onAbortDoc = () => {
    void loadingTask.destroy();
  };
  params.signal?.addEventListener("abort", onAbortDoc, { once: true });

  const allUpdatedUnits: DocumentUnit[] = [];
  let latestRemainingOcrPages: number | undefined;
  let aborted = false;

  try {
    const pdf = await loadingTask.promise;
    const total = uniqueTargets.length;

    for (let offset = 0; offset < total; offset += batchSize) {
      if (params.signal?.aborted) {
        aborted = true;
        break;
      }

      const batchIndices = uniqueTargets.slice(offset, offset + batchSize);
      const completedSoFar = allUpdatedUnits.length;
      const firstOrdinal = completedSoFar + 1;
      const lastOrdinal = Math.min(total, completedSoFar + batchIndices.length);
      const ordinalLabel =
        firstOrdinal === lastOrdinal
          ? `${firstOrdinal}/${total}`
          : `${firstOrdinal}–${lastOrdinal}/${total}`;

      params.onProgress?.({
        completed: completedSoFar,
        total,
        currentUnitIndices: batchIndices,
        phase: `Đang chuẩn bị ảnh trang ${ordinalLabel}…`,
      });

      const renderedPages: Array<{
        unitIndex: number;
        mimeType: "image/jpeg";
        dataBase64: string;
      }> = [];

      try {
        for (const unitIndex of batchIndices) {
          if (params.signal?.aborted) {
            aborted = true;
            break;
          }
          const rendered = await renderPdfPageToJpegBase64(pdf, unitIndex, {
            maxEdgePx,
            quality,
            signal: params.signal,
          });
          renderedPages.push({
            unitIndex,
            mimeType: rendered.mimeType,
            dataBase64: rendered.dataBase64,
          });
        }
      } catch (error) {
        if (isAbortLikeError(error, params.signal)) {
          aborted = true;
          break;
        }
        throw error;
      }

      if (aborted || renderedPages.length === 0) {
        break;
      }

      params.onProgress?.({
        completed: completedSoFar,
        total,
        currentUnitIndices: batchIndices,
        phase: `Đang OCR trang ${ordinalLabel}…`,
      });

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      const trimmedKey = params.apiKey?.trim();
      if (trimmedKey) {
        headers["x-gemini-api-key"] = trimmedKey;
      }

      let response: Response;
      try {
        response = await fetchFn(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            pages: renderedPages,
            language,
          }),
          signal: params.signal,
        });
      } catch (error) {
        if (isAbortLikeError(error, params.signal)) {
          aborted = true;
          break;
        }
        throw new PdfOcrError(
          "MODEL_ERROR",
          error instanceof Error
            ? error.message
            : "Không thể kết nối tới dịch vụ OCR `/api/ocr`.",
        );
      }

      const headerRemaining = parseRemainingHeader(response);
      if (headerRemaining !== undefined) {
        latestRemainingOcrPages = headerRemaining;
      }

      if (!response.ok) {
        let errorCode: AnalyzeErrorCode =
          response.status === 401
            ? "MISSING_API_KEY"
            : response.status === 403
              ? "INVALID_API_KEY"
              : response.status === 404
                ? "MODEL_NOT_FOUND"
                : response.status === 429
                  ? "RATE_LIMITED"
                  : response.status === 400
                    ? "INVALID_REQUEST"
                    : "MODEL_ERROR";
        let errorMessage = `OCR thất bại với mã HTTP ${response.status}.`;
        let resetAt: string | undefined;
        let remainingFromBody: number | undefined = headerRemaining;

        try {
          const json: unknown = await response.json();
          if (typeof json === "object" && json !== null) {
            const rec = json as Record<string, unknown>;
            if (typeof rec.message === "string" && rec.message.trim().length > 0) {
              errorMessage = rec.message;
            }
            if (typeof rec.resetAt === "string" && rec.resetAt.trim().length > 0) {
              resetAt = rec.resetAt.trim();
            }
            if (
              typeof rec.remainingOcrPages === "number" &&
              Number.isFinite(rec.remainingOcrPages)
            ) {
              remainingFromBody = Math.max(0, Math.floor(rec.remainingOcrPages));
            }
            if (typeof rec.code === "string") {
              const parsedCode = analyzeErrorCodeSchema.safeParse(rec.code);
              if (parsedCode.success) {
                errorCode = parsedCode.data;
              }
            }
          }
        } catch {
          // Non-JSON error body; keep fallback message
        }

        throw new PdfOcrError(errorCode, errorMessage, {
          status: response.status,
          resetAt,
          remainingOcrPages: remainingFromBody,
        });
      }

      const rawJson: unknown = await response.json();
      const parsedResponse = ocrApiResponseSchema.safeParse(rawJson);
      if (!parsedResponse.success) {
        throw new PdfOcrError(
          "MODEL_ERROR",
          "Phản hồi OCR từ máy chủ không đúng định dạng dữ liệu mong đợi.",
          { status: 502 },
        );
      }

      const blocksByUnit = new Map<
        number,
        Array<{ text: string; box_2d: number[] }>
      >();
      for (const pageOut of parsedResponse.data.pages) {
        blocksByUnit.set(pageOut.unitIndex, pageOut.blocks);
      }

      const batchUpdatedUnits: DocumentUnit[] = [];
      for (const unitIndex of batchIndices) {
        const baseUnit = unitByIndex.get(unitIndex);
        if (!baseUnit) continue;
        const blocks = blocksByUnit.get(unitIndex) ?? [];
        const converted = convertOcrBlocksToSourceUnit(baseUnit, blocks);
        batchUpdatedUnits.push(converted);
        allUpdatedUnits.push(converted);
        unitByIndex.set(unitIndex, converted);
      }

      if (batchUpdatedUnits.length > 0) {
        await params.onBatchComplete?.(batchUpdatedUnits, {
          remainingOcrPages: latestRemainingOcrPages,
        });
      }

      params.onProgress?.({
        completed: allUpdatedUnits.length,
        total,
        currentUnitIndices: batchIndices,
        phase: `Đã hoàn tất OCR ${allUpdatedUnits.length}/${total} trang`,
      });
    }

    return {
      updatedUnits: allUpdatedUnits,
      processedCount: allUpdatedUnits.length,
      totalTargetCount: uniqueTargets.length,
      aborted,
      remainingOcrPages: latestRemainingOcrPages,
    };
  } catch (error) {
    if (isAbortLikeError(error, params.signal)) {
      return {
        updatedUnits: allUpdatedUnits,
        processedCount: allUpdatedUnits.length,
        totalTargetCount: uniqueTargets.length,
        aborted: true,
        remainingOcrPages: latestRemainingOcrPages,
      };
    }
    throw error;
  } finally {
    params.signal?.removeEventListener("abort", onAbortDoc);
    await loadingTask.destroy();
  }
}
