export type StudioNoticeKind = "info" | "success" | "warning" | "error";

/** Auto-dismiss timeout (ms) for informational and success toasts. */
export const TOAST_INFO_DURATION_MS = 1100;

/** Auto-dismiss timeout (ms) for warning and error toasts. */
export const TOAST_ALERT_DURATION_MS = 2500;

/**
 * Computes the crisp auto-dismiss duration for floating Studio toasts:
 * - `"info"` / `"success"` -> `1100ms` (1.1s)
 * - `"warning"` / `"error"` -> `2500ms` (2.5s)
 */
export function getNoticeAutoDismissMs(kind: StudioNoticeKind): number {
  return kind === "error" || kind === "warning"
    ? TOAST_ALERT_DURATION_MS
    : TOAST_INFO_DURATION_MS;
}
