import { z } from "zod";
import { atlasLanguageSchema } from "@/lib/ai/schemas";
import {
  buildUnitPlainTextAndSpans,
  clamp01,
  normalizeRect,
  sortPdfItemsReadingOrder,
  type PositionedTextFragment,
} from "@/lib/parsers/geometry";
import type { DocumentUnit } from "@/types/atlas";

/**
 * Vercel payload-safety & Gemini Vision OCR limits (4.5 MB route body budget).
 */
export const OCR_MAX_PAGES_PER_REQUEST = 3;
export const OCR_CLIENT_BATCH_SIZE = 2;
export const OCR_MAX_IMAGE_EDGE_PX = 1400;
export const OCR_JPEG_QUALITY = 0.78;
export const OCR_MAX_IMAGE_BASE64_CHARS = 1_600_000;
export const OCR_MAX_TOTAL_BASE64_CHARS = 3_600_000;

const BASE64_BODY_PATTERN = /^[A-Za-z0-9+/=\r\n]+$/;

export const ocrMimeTypeSchema = z.enum(["image/jpeg", "image/webp"]);
export type OcrMimeType = z.infer<typeof ocrMimeTypeSchema>;

export const ocrPageInputSchema = z.object({
  unitIndex: z.number().int().min(1).max(10_000),
  mimeType: ocrMimeTypeSchema,
  dataBase64: z
    .string()
    .trim()
    .min(16, "Dữ liệu ảnh base64 quá ngắn hoặc rỗng.")
    .max(
      OCR_MAX_IMAGE_BASE64_CHARS,
      "Ảnh trang vượt quá giới hạn dung lượng an toàn cho mỗi trang OCR.",
    )
    .refine((value) => BASE64_BODY_PATTERN.test(value), {
      message: "Dữ liệu ảnh base64 không hợp lệ.",
    }),
});
export type OcrPageInput = z.infer<typeof ocrPageInputSchema>;

export const ocrRequestSchema = z
  .object({
    pages: z
      .array(ocrPageInputSchema)
      .min(1, "Cần ít nhất 1 trang ảnh để nhận diện chữ (OCR).")
      .max(
        OCR_MAX_PAGES_PER_REQUEST,
        `Mỗi yêu cầu OCR chỉ hỗ trợ tối đa ${OCR_MAX_PAGES_PER_REQUEST} trang để đảm bảo an toàn payload.`,
      ),
    language: atlasLanguageSchema.default("auto"),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<number>();
    let totalBase64Chars = 0;

    for (let i = 0; i < data.pages.length; i += 1) {
      const page = data.pages[i];
      totalBase64Chars += page.dataBase64.length;

      if (seen.has(page.unitIndex)) {
        ctx.addIssue({
          code: "custom",
          path: ["pages", i, "unitIndex"],
          message: `Trang ${page.unitIndex} bị lặp trong cùng một yêu cầu OCR.`,
        });
      }
      seen.add(page.unitIndex);
    }

    if (totalBase64Chars > OCR_MAX_TOTAL_BASE64_CHARS) {
      ctx.addIssue({
        code: "custom",
        path: ["pages"],
        message:
          "Tổng dung lượng ảnh gửi lên vượt giới hạn an toàn payload (Vercel 4.5 MB). Hãy giảm số trang mỗi batch.",
      });
    }
  });
export type OcrRequest = z.infer<typeof ocrRequestSchema>;

/**
 * Gemini 3.5 Flash-Lite `structuredOutputs: true` compatible OCR output schema:
 * strictly flat, zero `$ref`, zero `prefixItems` tuples, zero `minLength`/`maxItems`.
 * `box_2d` follows Gemini Vision's native `[ymin, xmin, ymax, xmax]` in `0..1000`.
 */
export const ocrBlockSchema = z.object({
  text: z
    .string()
    .describe(
      "Exact recognized text line or paragraph in the original language and diacritics",
    ),
  box_2d: z
    .array(z.number())
    .describe(
      "2D bounding box [ymin, xmin, ymax, xmax] normalized to 0..1000 relative to the full page image",
    ),
});
export type OcrBlock = z.infer<typeof ocrBlockSchema>;

export const ocrPageResultSchema = z.object({
  blocks: z
    .array(ocrBlockSchema)
    .describe(
      "Ordered list of recognized text blocks on the scanned page with 0..1000 [ymin, xmin, ymax, xmax] boxes",
    ),
});
export type OcrPageResult = z.infer<typeof ocrPageResultSchema>;

export const ocrApiPageOutputSchema = z.object({
  unitIndex: z.number().int().min(1),
  blocks: z.array(ocrBlockSchema),
});
export type OcrApiPageOutput = z.infer<typeof ocrApiPageOutputSchema>;

export const ocrApiResponseSchema = z.object({
  pages: z.array(ocrApiPageOutputSchema),
});
export type OcrApiResponse = z.infer<typeof ocrApiResponseSchema>;

/**
 * Converts Gemini Vision OCR text blocks (`box_2d: [ymin, xmin, ymax, xmax]` in
 * `0..1000` space) into a canonical `DocumentUnit` with clamped `0..1` normalized
 * `TextSpanGeometry[]` (`x, y, w, h`), offset-accurate `plainText`, inferred
 * heading, and `ocrProcessed: true`.
 *
 * Invalid, inverted, zero-area, out-of-frame, or blank-text blocks are dropped.
 */
export function convertOcrBlocksToSourceUnit(
  baseUnit: DocumentUnit,
  blocks: readonly OcrBlock[],
): DocumentUnit {
  const fragments: PositionedTextFragment[] = [];

  for (const block of blocks) {
    if (!block || typeof block.text !== "string") continue;
    const cleanText = block.text.normalize("NFC").replace(/\s+/g, " ").trim();
    if (cleanText.length === 0) continue;

    const coords = block.box_2d;
    if (!Array.isArray(coords) || coords.length !== 4) continue;

    const [rawYmin, rawXmin, rawYmax, rawXmax] = coords;
    if (
      typeof rawYmin !== "number" ||
      typeof rawXmin !== "number" ||
      typeof rawYmax !== "number" ||
      typeof rawXmax !== "number" ||
      !Number.isFinite(rawYmin) ||
      !Number.isFinite(rawXmin) ||
      !Number.isFinite(rawYmax) ||
      !Number.isFinite(rawXmax)
    ) {
      continue;
    }

    // Reject inverted or zero-area boxes before clamping
    if (rawYmax <= rawYmin || rawXmax <= rawXmin) {
      continue;
    }

    const y1 = clamp01(rawYmin / 1000);
    const x1 = clamp01(rawXmin / 1000);
    const y2 = clamp01(rawYmax / 1000);
    const x2 = clamp01(rawXmax / 1000);

    // Reject boxes that fall completely outside [0, 1000] and collapse to zero area
    if (x2 <= x1 || y2 <= y1) {
      continue;
    }

    const rect = normalizeRect({
      x: x1,
      y: y1,
      w: x2 - x1,
      h: y2 - y1,
    });

    if (rect.w <= 0 || rect.h <= 0) {
      continue;
    }

    fragments.push({
      text: cleanText,
      rect,
    });
  }

  const ordered = sortPdfItemsReadingOrder(fragments);
  const { plainText, spans } = buildUnitPlainTextAndSpans(ordered);

  let heading = baseUnit.heading;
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

  return {
    ...baseUnit,
    heading,
    plainText,
    spans,
    isScanned: true,
    ocrProcessed: true,
  };
}
