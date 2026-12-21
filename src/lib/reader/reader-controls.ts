import { normalizeRect } from "@/lib/parsers/geometry";
import type { NormalizedRect } from "@/types/atlas";

export const READER_ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const;
export const READER_ZOOM_MIN = 0.5;
export const READER_ZOOM_MAX = 3.0;

const READER_ZOOM_STEPS = [
  0.5, 0.67, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3,
] as const;

export type ReaderZoomMode = "fit-width" | "fit-page" | "custom";
export type ReaderRotation = 0 | 90 | 180 | 270;

export interface ReaderSize {
  width: number;
  height: number;
}

export interface FitScaleOptions {
  paddingX?: number;
  paddingY?: number;
  minScale?: number;
}

/**
 * Safely normalizes any user-entered page/slide number into the valid
 * 1-based range `1..totalUnits`.
 */
export function clampPageNumber(
  input: number | string,
  totalUnits: number,
  fallbackPage = 1,
): number {
  const safeTotal =
    Number.isFinite(totalUnits) && totalUnits >= 1 ? Math.floor(totalUnits) : 1;
  const safeFallback = Number.isFinite(fallbackPage)
    ? Math.max(1, Math.min(safeTotal, Math.trunc(fallbackPage)))
    : 1;

  let parsed: number;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.length === 0) return safeFallback;
    parsed = Number(trimmed);
  } else {
    parsed = input;
  }

  if (!Number.isFinite(parsed)) {
    return safeFallback;
  }

  const intVal = Math.trunc(parsed);
  if (intVal < 1) return 1;
  if (intVal > safeTotal) return safeTotal;
  return intVal;
}

/**
 * Clamps a manual reader scale into `[0.5, 3.0]` with stable 3-decimal precision.
 */
export function clampReaderZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  const clamped = Math.min(READER_ZOOM_MAX, Math.max(READER_ZOOM_MIN, scale));
  return Math.round(clamped * 1000) / 1000;
}

/**
 * Steps reader zoom smoothly across browser-like stops within `0.5..3.0`.
 */
export function stepReaderZoom(
  currentScale: number,
  direction: "in" | "out",
): number {
  const safeCurrent = Number.isFinite(currentScale) ? currentScale : 1;
  const eps = 0.005;

  if (direction === "in") {
    for (const step of READER_ZOOM_STEPS) {
      if (step > safeCurrent + eps) {
        return step;
      }
    }
    return READER_ZOOM_MAX;
  }

  for (let i = READER_ZOOM_STEPS.length - 1; i >= 0; i--) {
    const step = READER_ZOOM_STEPS[i];
    if (step < safeCurrent - eps) {
      return step;
    }
  }
  return READER_ZOOM_MIN;
}

/**
 * Computes the zoom scale needed to fit a page by width (`fit-width`) or fit
 * the entire page within the reader viewport (`fit-page`).
 */
export function computeReaderFitScale(
  mode: ReaderZoomMode,
  containerSize: ReaderSize,
  pageBaseSize: ReaderSize,
  options?: FitScaleOptions,
): number {
  if (mode === "custom") return 1;

  const { width: containerW, height: containerH } = containerSize;
  const { width: pageW, height: pageH } = pageBaseSize;

  if (
    !Number.isFinite(containerW) ||
    containerW <= 0 ||
    !Number.isFinite(pageW) ||
    pageW <= 0 ||
    !Number.isFinite(pageH) ||
    pageH <= 0
  ) {
    return 1;
  }

  const paddingX = Math.max(0, options?.paddingX ?? 0);
  const paddingY = Math.max(0, options?.paddingY ?? 0);
  const minScale = Math.max(0.1, options?.minScale ?? 0.25);

  const availW = Math.max(1, containerW - paddingX);
  const widthScale = availW / pageW;

  let rawScale = widthScale;
  if (mode === "fit-page" && Number.isFinite(containerH) && containerH > 0) {
    const availH = Math.max(1, containerH - paddingY);
    const heightScale = availH / pageH;
    rawScale = Math.min(widthScale, heightScale);
  }

  const clamped = Math.min(READER_ZOOM_MAX, Math.max(minScale, rawScale));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Normalizes any rotation angle in degrees into `0 | 90 | 180 | 270`.
 */
export function normalizeRotation(deg: number): ReaderRotation {
  if (!Number.isFinite(deg)) return 0;
  const snapped = Math.round(deg / 90) * 90;
  const mod = ((snapped % 360) + 360) % 360;
  if (mod === 90) return 90;
  if (mod === 180) return 180;
  if (mod === 270) return 270;
  return 0;
}

/**
 * Projects a canonical `0°` normalized `[0, 1]` rect into the clockwise-rotated
 * viewport coordinate frame (`0° | 90° | 180° | 270°`), matching `pdf.js` page rotation.
 */
export function transformNormalizedRectForRotation(
  rect: NormalizedRect,
  rotation: number,
): NormalizedRect {
  const r = normalizeRect(rect);
  const deg = normalizeRotation(rotation);

  switch (deg) {
    case 90:
      return normalizeRect({
        x: 1 - r.y - r.h,
        y: r.x,
        w: r.h,
        h: r.w,
      });
    case 180:
      return normalizeRect({
        x: 1 - r.x - r.w,
        y: 1 - r.y - r.h,
        w: r.w,
        h: r.h,
      });
    case 270:
      return normalizeRect({
        x: r.y,
        y: 1 - r.x - r.w,
        w: r.h,
        h: r.w,
      });
    case 0:
    default:
      return r;
  }
}

/**
 * Maps a normalized `[0, 1]` rect captured on a rotated page back into the
 * document's canonical `0°` coordinate system.
 */
export function inverseTransformNormalizedRectFromRotation(
  rect: NormalizedRect,
  rotation: number,
): NormalizedRect {
  const deg = normalizeRotation(rotation);
  const inverseDeg = normalizeRotation(360 - deg);
  return transformNormalizedRectForRotation(rect, inverseDeg);
}
