import { atlasLanguageSchema, type AtlasLanguage } from "@/lib/ai/schemas";

const GEMINI_BYOK_STORAGE_KEY = "mindatlas:v1:gemini-api-key";
const ATLAS_LANGUAGE_STORAGE_KEY = "mindatlas:v1:atlas-language";

/**
 * Reads the user's BYOK Gemini API key exclusively from browser `localStorage`.
 * Never stored in IndexedDB (Dexie), cookies, or URL query parameters.
 */
export function getStoredGeminiApiKey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(GEMINI_BYOK_STORAGE_KEY);
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function setStoredGeminiApiKey(apiKey: string): void {
  if (typeof window === "undefined") return;
  const trimmed = apiKey.trim();
  try {
    if (!trimmed) {
      window.localStorage.removeItem(GEMINI_BYOK_STORAGE_KEY);
    } else {
      window.localStorage.setItem(GEMINI_BYOK_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

export function clearStoredGeminiApiKey(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(GEMINI_BYOK_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Validates that a user-entered Gemini API key is structurally plausible without
 * assuming a single prefix (supports both current `AQ.` keys and legacy `AIza` keys).
 */
export function isValidGeminiApiKeyFormat(apiKey: string): boolean {
  const trimmed = apiKey.trim();
  return trimmed.length >= 10 && !/\s/.test(trimmed);
}

/**
 * Formats an API key for safe display in settings UI, supporting both current
 * `AQ.` keys (`AQ.Ab••••x9Qz`) and legacy `AIza` keys (`AIza••••x9Qz`).
 */
export function maskApiKey(apiKey: string | null): string | null {
  if (!apiKey) return null;
  const trimmed = apiKey.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= 8) return "••••••••";
  const prefixLen = trimmed.startsWith("AQ.") && trimmed.length > 10 ? 5 : 4;
  return `${trimmed.slice(0, prefixLen)}••••${trimmed.slice(-4)}`;
}

export function getStoredAtlasLanguage(): AtlasLanguage {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = window.localStorage.getItem(ATLAS_LANGUAGE_STORAGE_KEY);
    const parsed = atlasLanguageSchema.safeParse(raw);
    return parsed.success ? parsed.data : "auto";
  } catch {
    return "auto";
  }
}

export function setStoredAtlasLanguage(language: AtlasLanguage): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ATLAS_LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Ignore storage errors
  }
}
