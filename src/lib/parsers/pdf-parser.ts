import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  buildUnitPlainTextAndSpans,
  detectDocumentLanguage,
  filterRepeatedHeaderFooter,
  pdfItemToNormalizedRect,
  sortPdfItemsReadingOrder,
  type PositionedTextFragment,
} from "@/lib/parsers/geometry";
import type {
  DocumentOutlineItem,
  DocumentUnit,
  ParsedDocumentResult,
  ParserOptions,
} from "@/types/atlas";

export const PDF_WORKER_SRC = "/pdf.worker.min.mjs";

type PdfJsModule = typeof import("pdfjs-dist");

let cachedPdfJs: PdfJsModule | null = null;

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("PDF parsing was aborted", "AbortError");
  }
  const err = new Error("PDF parsing was aborted");
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Dynamically loads pdfjs-dist exclusively in browser contexts and configures
 * the self-hosted worker before any getDocument call.
 */
export async function loadPdfJsClient(): Promise<PdfJsModule> {
  if (typeof window === "undefined") {
    throw new Error("pdf-parser is client-only and cannot run during SSR/Node.");
  }
  if (!cachedPdfJs) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
    cachedPdfJs = pdfjs;
  } else if (cachedPdfJs.GlobalWorkerOptions.workerSrc !== PDF_WORKER_SRC) {
    cachedPdfJs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
  }
  return cachedPdfJs;
}

interface RawOutlineNode {
  title: string;
  dest: unknown;
  items?: RawOutlineNode[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPdfRefLike(value: unknown): value is { num: number; gen: number } {
  return (
    isRecord(value) &&
    typeof value.num === "number" &&
    typeof value.gen === "number"
  );
}

async function resolveOutlineDestToPage(
  pdf: PDFDocumentProxy,
  dest: unknown,
): Promise<number | null> {
  try {
    let explicitDest: unknown[] | null = null;
    if (typeof dest === "string") {
      explicitDest = await pdf.getDestination(dest);
    } else if (Array.isArray(dest)) {
      explicitDest = dest;
    }

    if (!explicitDest || explicitDest.length === 0) return null;
    const refOrIndex = explicitDest[0];
    if (typeof refOrIndex === "number" && Number.isInteger(refOrIndex)) {
      return refOrIndex + 1;
    }
    if (isPdfRefLike(refOrIndex)) {
      const zeroBased = await pdf.getPageIndex(refOrIndex);
      return zeroBased + 1;
    }
  } catch {
    return null;
  }
  return null;
}

async function extractPdfOutline(
  pdf: PDFDocumentProxy,
  signal?: AbortSignal,
): Promise<DocumentOutlineItem[]> {
  const rawOutline = await pdf.getOutline();
  if (!rawOutline || rawOutline.length === 0) return [];

  const flat: DocumentOutlineItem[] = [];

  const walk = async (nodes: readonly RawOutlineNode[], level: number) => {
    for (const node of nodes) {
      throwIfAborted(signal);
      const title = node.title.trim();
      if (title.length > 0) {
        const pageNum = await resolveOutlineDestToPage(pdf, node.dest);
        if (pageNum !== null && pageNum >= 1 && pageNum <= pdf.numPages) {
          flat.push({ title, unitIndex: pageNum, level });
        }
      }
      if (Array.isArray(node.items) && node.items.length > 0) {
        await walk(node.items, level + 1);
      }
    }
  };

  await walk(rawOutline as unknown as RawOutlineNode[], 0);
  return flat;
}

function toNumericTransform(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length < 6) return null;
  const nums: number[] = [];
  for (let i = 0; i < 6; i++) {
    const val = raw[i];
    if (typeof val !== "number" || !Number.isFinite(val)) return null;
    nums.push(val);
  }
  return nums;
}

export interface PdfMetadata {
  pageCount: number;
}

/**
 * Inspects a PDF binary in the browser to determine its page count for V1
 * soft-limit enforcement before parsing every page.
 */
export async function inspectPdfMetadata(
  data: ArrayBuffer | Uint8Array,
  signal?: AbortSignal,
): Promise<PdfMetadata> {
  const pdfjs = await loadPdfJsClient();
  throwIfAborted(signal);

  const copy = new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data));
  const loadingTask = pdfjs.getDocument({ data: copy });
  const onAbort = () => {
    void loadingTask.destroy();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const pdf = await loadingTask.promise;
    throwIfAborted(signal);
    return { pageCount: pdf.numPages };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await loadingTask.destroy();
  }
}

/**
 * Parses a digital-text PDF 100% client-side into DocumentUnit[] with 2-column
 * reading order, repeated header/footer filtering, normalized 0..1 span
 * geometries, and PDF outline extraction.
 */
export async function parsePdfDocument(
  data: ArrayBuffer | Uint8Array,
  options?: ParserOptions,
): Promise<ParsedDocumentResult> {
  const pdfjs = await loadPdfJsClient();
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  throwIfAborted(signal);
  onProgress?.({ current: 0, total: 1, phase: "Opening PDF document" });

  // Copy bytes because pdf.js transfers the Uint8Array to its web worker
  const copy = new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data));
  const loadingTask = pdfjs.getDocument({ data: copy });
  const onAbort = () => {
    void loadingTask.destroy();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  let pdf: PDFDocumentProxy | null = null;
  try {
    pdf = await loadingTask.promise;
    throwIfAborted(signal);

    const totalUnitCount = pdf.numPages;
    const outline = await extractPdfOutline(pdf, signal);
    throwIfAborted(signal);

    const startPage = options?.unitRange
      ? Math.max(1, Math.min(totalUnitCount, options.unitRange[0]))
      : 1;
    const endPage = options?.unitRange
      ? Math.max(startPage, Math.min(totalUnitCount, options.unitRange[1]))
      : totalUnitCount;

    const targetCount = endPage - startPage + 1;
    const pageMeta: Array<{
      unitIndex: number;
      aspectRatio: number;
      rawFragments: PositionedTextFragment[];
    }> = [];

    for (let pageNum = startPage; pageNum <= endPage; pageNum++) {
      throwIfAborted(signal);

      const page = await pdf.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const aspectRatio =
          viewport.height > 0 ? viewport.width / viewport.height : 8.5 / 11;
        const textContent = await page.getTextContent();
        throwIfAborted(signal);

        const fragments: PositionedTextFragment[] = [];
        for (const item of textContent.items) {
          if (!("str" in item)) continue;
          const str = item.str;
          if (!str || str.trim().length === 0) continue;

          const transform = toNumericTransform(item.transform);
          if (!transform) continue;

          const rect = pdfItemToNormalizedRect(
            viewport.transform,
            transform,
            typeof item.width === "number" ? item.width : 0,
            typeof item.height === "number" ? item.height : 0,
            viewport.width,
            viewport.height,
          );

          if (rect.w > 0 || rect.h > 0) {
            fragments.push({ text: str, rect });
          }
        }

        pageMeta.push({
          unitIndex: pageNum,
          aspectRatio,
          rawFragments: fragments,
        });
      } finally {
        page.cleanup();
      }

      const processed = pageNum - startPage + 1;
      onProgress?.({
        current: processed,
        total: targetCount,
        phase: `Extracted text from page ${pageNum} of ${endPage}`,
      });

      // Yield every 2 pages so browser rendering & Cancel button stay responsive
      if (processed % 2 === 0) {
        await yieldToEventLoop();
      }
    }

    throwIfAborted(signal);

    // Filter repeated running headers/footers across extracted pages
    const cleanedPages = filterRepeatedHeaderFooter(
      pageMeta.map((p) => p.rawFragments),
    );

    const outlineByPage = new Map<number, string>();
    for (const item of outline) {
      if (!outlineByPage.has(item.unitIndex)) {
        outlineByPage.set(item.unitIndex, item.title);
      }
    }

    const units: DocumentUnit[] = [];
    const sampleChunks: string[] = [];

    for (let i = 0; i < pageMeta.length; i++) {
      const meta = pageMeta[i];
      const ordered = sortPdfItemsReadingOrder(cleanedPages[i]);
      const { plainText, spans } = buildUnitPlainTextAndSpans(ordered);

      // Infer heading from PDF outline or tallest text fragment in top 25% of page
      let heading = outlineByPage.get(meta.unitIndex);
      if (!heading && ordered.length > 0) {
        const topCandidates = ordered.filter(
          (frag) => frag.rect.y < 0.25 && frag.text.trim().length >= 3,
        );
        if (topCandidates.length > 0) {
          topCandidates.sort((a, b) => b.rect.h - a.rect.h);
          const best = topCandidates[0].text.trim();
          if (best.length <= 120) {
            heading = best;
          }
        }
      }

      if (sampleChunks.length < 10 && plainText.length > 0) {
        sampleChunks.push(plainText.slice(0, 600));
      }

      units.push({
        unitIndex: meta.unitIndex,
        aspectRatio: meta.aspectRatio,
        heading,
        plainText,
        spans,
      });
    }

    return {
      units,
      outline: outline.filter(
        (item) => item.unitIndex >= startPage && item.unitIndex <= endPage,
      ),
      totalUnitCount,
      language: detectDocumentLanguage(sampleChunks.join("\n")),
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await loadingTask.destroy();
  }
}
