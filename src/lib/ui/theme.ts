/**
 * Pure SSR-safe theme & onboarding persistence helpers for MindAtlas v2.1.
 *
 * - Default theme: "light" (Warm Paper) so long-form PDF/PPTX reading feels natural
 *   and glare-free on first visit.
 * - Dark theme: "dark" (Archival Charcoal).
 * - Persists user choice under `mindatlas:theme` and onboarding dismissal under
 *   `mindatlas:onboarding-dismissed`.
 */

export type StudioTheme = "light" | "dark";

export const DEFAULT_THEME: StudioTheme = "light";
export const THEME_STORAGE_KEY = "mindatlas:theme";
export const ONBOARDING_DISMISSED_STORAGE_KEY = "mindatlas:onboarding-dismissed";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;
type ReadWriteStorage = Pick<Storage, "setItem" | "removeItem">;

export function isStudioTheme(value: unknown): value is StudioTheme {
  return value === "light" || value === "dark";
}

function getBrowserLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function resolveInitialTheme(
  storage?: ReadableStorage | null,
): StudioTheme {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return DEFAULT_THEME;

  try {
    const raw = target.getItem(THEME_STORAGE_KEY);
    return isStudioTheme(raw) ? raw : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function toggleTheme(current: StudioTheme): StudioTheme {
  return current === "dark" ? "light" : "dark";
}

export function persistTheme(
  theme: StudioTheme,
  storage?: WritableStorage | null,
): boolean {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return false;

  try {
    target.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function applyThemeToDocument(
  theme: StudioTheme,
  root?: HTMLElement | null,
): void {
  const target =
    root !== undefined
      ? root
      : typeof document !== "undefined"
        ? document.documentElement
        : null;
  if (!target) return;

  target.dataset.theme = theme;
  target.classList.toggle("dark", theme === "dark");
  target.style.colorScheme = theme;

  if (typeof document !== "undefined") {
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="color-scheme"]',
    );
    if (meta) {
      meta.content = theme;
    }
  }
}

/**
 * Tiny synchronous inline script embedded in `<head>` to apply the persisted
 * theme before first paint (eliminates light/dark flash on reload).
 */
export function buildThemeInitScript(): string {
  return `(()=>{try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var m=t==="dark"||t==="light"?t:${JSON.stringify(DEFAULT_THEME)};var r=document.documentElement;r.dataset.theme=m;r.classList.toggle("dark",m==="dark");r.style.colorScheme=m;var meta=document.querySelector('meta[name="color-scheme"]');if(meta)meta.setAttribute("content",m);}catch{var d=document.documentElement;d.dataset.theme=${JSON.stringify(DEFAULT_THEME)};d.classList.remove("dark");d.style.colorScheme=${JSON.stringify(DEFAULT_THEME)};}})();`;
}

export function readOnboardingDismissed(
  storage?: ReadableStorage | null,
): boolean {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return false;

  try {
    const raw = target.getItem(ONBOARDING_DISMISSED_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function writeOnboardingDismissed(
  dismissed: boolean,
  storage?: ReadWriteStorage | null,
): boolean {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return false;

  try {
    if (dismissed) {
      target.setItem(ONBOARDING_DISMISSED_STORAGE_KEY, "1");
    } else {
      target.removeItem(ONBOARDING_DISMISSED_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}
