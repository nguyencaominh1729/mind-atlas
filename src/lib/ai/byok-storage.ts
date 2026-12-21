import { atlasLanguageSchema, type AtlasLanguage } from "@/lib/ai/schemas";

export const GEMINI_BYOK_STORAGE_KEY = "mindatlas:v1:gemini-api-key";
export const GEMINI_BYOK_MODE_KEY = "mindatlas:v2:gemini-api-key-storage-mode";
const ATLAS_LANGUAGE_STORAGE_KEY = "mindatlas:v1:atlas-language";

export type ByokStorageMode = "local" | "session";

export interface ByokStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ByokStoragePair {
  localStorage?: ByokStorageAdapter | null;
  sessionStorage?: ByokStorageAdapter | null;
}

function resolveStorages(storages?: ByokStoragePair): {
  local: ByokStorageAdapter | null;
  session: ByokStorageAdapter | null;
} {
  if (storages) {
    return {
      local: storages.localStorage ?? null,
      session: storages.sessionStorage ?? null,
    };
  }
  if (typeof window === "undefined") {
    return { local: null, session: null };
  }
  let local: ByokStorageAdapter | null = null;
  let session: ByokStorageAdapter | null = null;
  try {
    local = window.localStorage;
  } catch {
    local = null;
  }
  try {
    session = window.sessionStorage;
  } catch {
    session = null;
  }
  return { local, session };
}

function safeGet(storage: ByokStorageAdapter | null, key: string): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function safeSet(
  storage: ByokStorageAdapter | null,
  key: string,
  value: string,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

function safeRemove(storage: ByokStorageAdapter | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function isByokStorageMode(value: string | null): value is ByokStorageMode {
  return value === "local" || value === "session";
}

/**
 * Returns the active BYOK storage mode (`"local"` = `localStorage`, `"session"`
 * = `sessionStorage`). Automatically honors legacy keys already present in
 * `localStorage` and prioritizes an active key in `sessionStorage`.
 */
export function getStoredGeminiApiKeyMode(
  storages?: ByokStoragePair,
): ByokStorageMode {
  const { local, session } = resolveStorages(storages);

  if (safeGet(session, GEMINI_BYOK_STORAGE_KEY)) {
    return "session";
  }
  if (safeGet(local, GEMINI_BYOK_STORAGE_KEY)) {
    return "local";
  }

  const sessionPref = safeGet(session, GEMINI_BYOK_MODE_KEY);
  if (isByokStorageMode(sessionPref)) return sessionPref;

  const localPref = safeGet(local, GEMINI_BYOK_MODE_KEY);
  if (isByokStorageMode(localPref)) return localPref;

  return "local";
}

/**
 * Reads the user's BYOK Gemini API key from browser `sessionStorage` or
 * `localStorage` (backward-compatible with legacy v1.0–v2.1 `localStorage` keys).
 * Never stored in IndexedDB (Dexie), cookies, exports, or URL query parameters.
 */
export function getStoredGeminiApiKey(
  storages?: ByokStoragePair,
): string | null {
  const { local, session } = resolveStorages(storages);
  return (
    safeGet(session, GEMINI_BYOK_STORAGE_KEY) ??
    safeGet(local, GEMINI_BYOK_STORAGE_KEY)
  );
}

/**
 * Persists the BYOK Gemini API key in the chosen storage (`"local"` or `"session"`)
 * while removing any stale copy from the opposite storage.
 */
export function setStoredGeminiApiKey(
  apiKey: string,
  mode?: ByokStorageMode,
  storages?: ByokStoragePair,
): void {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    clearStoredGeminiApiKey(storages);
    return;
  }

  const { local, session } = resolveStorages(storages);
  const targetMode = mode ?? getStoredGeminiApiKeyMode(storages);

  if (targetMode === "session") {
    safeSet(session, GEMINI_BYOK_STORAGE_KEY, trimmed);
    safeRemove(local, GEMINI_BYOK_STORAGE_KEY);
  } else {
    safeSet(local, GEMINI_BYOK_STORAGE_KEY, trimmed);
    safeRemove(session, GEMINI_BYOK_STORAGE_KEY);
  }

  safeSet(local, GEMINI_BYOK_MODE_KEY, targetMode);
  safeSet(session, GEMINI_BYOK_MODE_KEY, targetMode);
}

/**
 * Switches storage preference between `localStorage` and `sessionStorage`,
 * immediately migrating any existing key so no duplicate secret remains behind.
 */
export function setStoredGeminiApiKeyMode(
  mode: ByokStorageMode,
  storages?: ByokStoragePair,
): { mode: ByokStorageMode; migrated: boolean; hasKey: boolean } {
  const { local, session } = resolveStorages(storages);
  const existingKey = getStoredGeminiApiKey(storages);

  safeSet(local, GEMINI_BYOK_MODE_KEY, mode);
  safeSet(session, GEMINI_BYOK_MODE_KEY, mode);

  if (existingKey) {
    if (mode === "session") {
      safeSet(session, GEMINI_BYOK_STORAGE_KEY, existingKey);
      safeRemove(local, GEMINI_BYOK_STORAGE_KEY);
    } else {
      safeSet(local, GEMINI_BYOK_STORAGE_KEY, existingKey);
      safeRemove(session, GEMINI_BYOK_STORAGE_KEY);
    }
    return { mode, migrated: true, hasKey: true };
  }

  return { mode, migrated: false, hasKey: false };
}

/**
 * Immediately wipes the stored Gemini API key from BOTH `localStorage` and
 * `sessionStorage`.
 */
export function clearStoredGeminiApiKey(storages?: ByokStoragePair): void {
  const { local, session } = resolveStorages(storages);
  safeRemove(local, GEMINI_BYOK_STORAGE_KEY);
  safeRemove(session, GEMINI_BYOK_STORAGE_KEY);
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
