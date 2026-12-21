/**
 * Pure 3-tier Semantic Zoom level-of-detail (LOD) resolver with hysteresis
 * and explicit user lock modes.
 *
 * Non-overlapping thresholds locked by docs/DESIGN.md §5.1 and docs/SPEC.md §8:
 * - Tổng quan (Macro): < 50% (zoom < 0.50)
 * - Tóm tắt (Meso): 50% – dưới 105% (0.50 <= zoom < 1.05)
 * - Chi tiết (Micro): ≥ 105% (zoom >= 1.05)
 * - Hysteresis bands in auto mode: Macro <-> Meso at 0.48 / 0.52; Meso <-> Micro at 1.02 / 1.08
 */

export type ZoomTier = "macro" | "meso" | "micro";
export type ZoomTierMode = "auto" | ZoomTier;

export const ZOOM_THRESHOLDS = {
  macroMax: 0.5,
  microMin: 1.05,
  mesoToMacro: 0.48,
  macroToMeso: 0.52,
  microToMeso: 1.02,
  mesoToMicro: 1.08,
} as const;

/**
 * Deterministic zoom targets when switching tiers explicitly (e.g. Command Palette).
 * Chosen well outside both hysteresis deadbands so each level lands crisply.
 */
export const ZOOM_TIER_TARGET_ZOOM: Record<ZoomTier, number> = {
  macro: 0.38,
  meso: 0.8,
  micro: 1.25,
};

export interface ZoomTierMetadata {
  tier: ZoomTier;
  code: string;
  label: string;
  rangeLabel: string;
  description: string;
}

export const ZOOM_TIER_META: Record<ZoomTier, ZoomTierMetadata> = {
  macro: {
    tier: "macro",
    code: "TỔNG QUAN",
    label: "Tổng quan",
    rangeLabel: "< 50%",
    description: "Xem cấu trúc chương & nhánh chính (< 50%)",
  },
  meso: {
    tier: "meso",
    code: "TÓM TẮT",
    label: "Tóm tắt",
    rangeLabel: "50% – dưới 105%",
    description: "Đọc tóm tắt ngắn, thẻ ngữ nghĩa & nguồn trích dẫn (50% – dưới 105%)",
  },
  micro: {
    tier: "micro",
    code: "CHI TIẾT",
    label: "Chi tiết",
    rangeLabel: "≥ 105%",
    description: "Soi chi tiết luận điểm, trích dẫn nguyên văn & mở đoạn gốc (≥ 105%)",
  },
};

/**
 * Quantizes continuous React Flow zoom into one of three stable LOD tiers.
 * When `previous` is omitted (initial mount / explicit fitView jump), applies
 * the nominal 0.50 / 1.05 boundaries; otherwise applies hysteresis bands
 * (0.48/0.52 and 1.02/1.08) to prevent visual flicker around tier edges.
 */
export function resolveZoomTier(zoom: number, previous?: ZoomTier): ZoomTier {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    return previous ?? "meso";
  }

  if (previous === undefined) {
    if (zoom < ZOOM_THRESHOLDS.macroMax) return "macro";
    if (zoom >= ZOOM_THRESHOLDS.microMin) return "micro";
    return "meso";
  }

  if (previous === "macro") {
    if (zoom >= ZOOM_THRESHOLDS.mesoToMicro) return "micro";
    if (zoom >= ZOOM_THRESHOLDS.macroToMeso) return "meso";
    return "macro";
  }

  if (previous === "micro") {
    if (zoom < ZOOM_THRESHOLDS.mesoToMacro) return "macro";
    if (zoom < ZOOM_THRESHOLDS.microToMeso) return "meso";
    return "micro";
  }

  // previous === "meso"
  if (zoom < ZOOM_THRESHOLDS.mesoToMacro) return "macro";
  if (zoom >= ZOOM_THRESHOLDS.mesoToMicro) return "micro";
  return "meso";
}

/**
 * Resolves the active display tier honoring either `"auto"` (continuous zoom +
 * hysteresis) or an explicit user lock (`"macro" | "meso" | "micro"`).
 */
export function resolveEffectiveZoomTier(
  zoom: number,
  mode: ZoomTierMode,
  previous?: ZoomTier,
): ZoomTier {
  if (mode !== "auto") {
    return mode;
  }
  return resolveZoomTier(zoom, previous);
}
