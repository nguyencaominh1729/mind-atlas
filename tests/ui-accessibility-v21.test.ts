import { describe, expect, it } from "vitest";
import {
  resolveEffectiveZoomTier,
  ZOOM_TIER_META,
  type ZoomTierMode,
} from "@/lib/layout/semantic-zoom";
import {
  applyThemeToDocument,
  buildThemeInitScript,
  DEFAULT_THEME,
  ONBOARDING_DISMISSED_STORAGE_KEY,
  persistTheme,
  readOnboardingDismissed,
  resolveInitialTheme,
  THEME_STORAGE_KEY,
  toggleTheme,
  writeOnboardingDismissed,
} from "@/lib/ui/theme";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

describe("v2.1 — Theme helpers (Warm Paper Light / Archival Dark)", () => {
  it("defaults to Warm Paper light theme when storage is empty or invalid", () => {
    expect(DEFAULT_THEME).toBe("light");
    expect(THEME_STORAGE_KEY).toBe("mindatlas:theme");

    const emptyStorage = createMemoryStorage();
    expect(resolveInitialTheme(emptyStorage)).toBe("light");

    const invalidStorage = createMemoryStorage({
      [THEME_STORAGE_KEY]: "neon-purple",
    });
    expect(resolveInitialTheme(invalidStorage)).toBe("light");
  });

  it("reads persisted dark and light themes and toggles cleanly between them", () => {
    const darkStorage = createMemoryStorage({
      [THEME_STORAGE_KEY]: "dark",
    });
    expect(resolveInitialTheme(darkStorage)).toBe("dark");

    const lightStorage = createMemoryStorage({
      [THEME_STORAGE_KEY]: "light",
    });
    expect(resolveInitialTheme(lightStorage)).toBe("light");

    expect(toggleTheme("light")).toBe("dark");
    expect(toggleTheme("dark")).toBe("light");

    expect(persistTheme("dark", lightStorage)).toBe(true);
    expect(lightStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(resolveInitialTheme(lightStorage)).toBe("dark");

    expect(persistTheme("light", lightStorage)).toBe(true);
    expect(lightStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("stays safe in SSR environments without window and when storage throws", () => {
    // Vitest runs in Node (typeof window === 'undefined')
    expect(typeof window).toBe("undefined");
    expect(resolveInitialTheme()).toBe("light");
    expect(persistTheme("dark")).toBe(false);
    expect(() => applyThemeToDocument("dark")).not.toThrow();

    const throwingStorage = {
      getItem(): string | null {
        throw new Error("SecurityError: storage blocked");
      },
      setItem(): void {
        throw new Error("QuotaExceededError");
      },
    };
    expect(resolveInitialTheme(throwingStorage)).toBe("light");
    expect(persistTheme("dark", throwingStorage)).toBe(false);
  });

  it("generates an inline anti-FOUC init script referencing mindatlas:theme and light fallback", () => {
    const script = buildThemeInitScript();
    expect(script).toContain(THEME_STORAGE_KEY);
    expect(script).toContain("dataset.theme");
    expect(script).toContain('"light"');
    expect(script).toContain('"dark"');
  });
});

describe("v2.1 — Semantic Zoom non-overlapping thresholds & manual mode lock", () => {
  it("resolves exact non-overlapping boundaries in auto mode (0.49 / 0.50 / 1.049 / 1.05)", () => {
    expect(resolveEffectiveZoomTier(0.49, "auto")).toBe("macro");
    expect(resolveEffectiveZoomTier(0.5, "auto")).toBe("meso");
    expect(resolveEffectiveZoomTier(1.049, "auto")).toBe("meso");
    expect(resolveEffectiveZoomTier(1.05, "auto")).toBe("micro");
  });

  it("preserves hysteresis deadbands when previous tier is provided in auto mode", () => {
    // Lower hysteresis deadband [0.48, 0.52)
    expect(resolveEffectiveZoomTier(0.51, "auto", "macro")).toBe("macro");
    expect(resolveEffectiveZoomTier(0.52, "auto", "macro")).toBe("meso");
    expect(resolveEffectiveZoomTier(0.48, "auto", "meso")).toBe("meso");
    expect(resolveEffectiveZoomTier(0.479, "auto", "meso")).toBe("macro");

    // Upper hysteresis deadband [1.02, 1.08)
    expect(resolveEffectiveZoomTier(1.07, "auto", "meso")).toBe("meso");
    expect(resolveEffectiveZoomTier(1.08, "auto", "meso")).toBe("micro");
    expect(resolveEffectiveZoomTier(1.02, "auto", "micro")).toBe("micro");
    expect(resolveEffectiveZoomTier(1.019, "auto", "micro")).toBe("meso");
  });

  it("locks the effective tier unconditionally when mode is macro, meso, or micro", () => {
    const modes: readonly Exclude<ZoomTierMode, "auto">[] = [
      "macro",
      "meso",
      "micro",
    ];
    const probeZooms = [0.2, 0.49, 0.5, 0.8, 1.049, 1.05, 1.8, Number.NaN];

    for (const lockedMode of modes) {
      for (const zoom of probeZooms) {
        expect(resolveEffectiveZoomTier(zoom, lockedMode)).toBe(lockedMode);
        expect(resolveEffectiveZoomTier(zoom, lockedMode, "macro")).toBe(
          lockedMode,
        );
        expect(resolveEffectiveZoomTier(zoom, lockedMode, "meso")).toBe(
          lockedMode,
        );
        expect(resolveEffectiveZoomTier(zoom, lockedMode, "micro")).toBe(
          lockedMode,
        );
      }
    }
  });

  it("exposes plain-language Vietnamese labels and non-overlapping threshold text in ZOOM_TIER_META", () => {
    expect(ZOOM_TIER_META.macro.label).toBe("Tổng quan");
    expect(ZOOM_TIER_META.meso.label).toBe("Tóm tắt");
    expect(ZOOM_TIER_META.micro.label).toBe("Chi tiết");

    expect(ZOOM_TIER_META.macro.rangeLabel).toBe("< 50%");
    expect(ZOOM_TIER_META.meso.rangeLabel).toBe("50% – dưới 105%");
    expect(ZOOM_TIER_META.micro.rangeLabel).toBe("≥ 105%");

    expect(ZOOM_TIER_META.macro.description).toContain("< 50%");
    expect(ZOOM_TIER_META.meso.description).toContain("50% – dưới 105%");
    expect(ZOOM_TIER_META.micro.description).toContain("≥ 105%");
  });
});

describe("v2.1 — Onboarding dismissed persistence helpers", () => {
  it("defaults to false in SSR or empty storage and round-trips dismissed state safely", () => {
    expect(ONBOARDING_DISMISSED_STORAGE_KEY).toBe(
      "mindatlas:onboarding-dismissed",
    );
    expect(readOnboardingDismissed()).toBe(false);
    expect(writeOnboardingDismissed(true)).toBe(false);

    const storage = createMemoryStorage();
    expect(readOnboardingDismissed(storage)).toBe(false);

    expect(writeOnboardingDismissed(true, storage)).toBe(true);
    expect(readOnboardingDismissed(storage)).toBe(true);
    expect(storage.getItem(ONBOARDING_DISMISSED_STORAGE_KEY)).toBe("1");

    expect(writeOnboardingDismissed(false, storage)).toBe(true);
    expect(readOnboardingDismissed(storage)).toBe(false);
    expect(storage.getItem(ONBOARDING_DISMISSED_STORAGE_KEY)).toBeNull();
  });

  it("handles legacy 'true' value and throwing storage safely", () => {
    const legacyStorage = createMemoryStorage({
      [ONBOARDING_DISMISSED_STORAGE_KEY]: "true",
    });
    expect(readOnboardingDismissed(legacyStorage)).toBe(true);

    const throwingStorage = {
      getItem(): string | null {
        throw new Error("Blocked");
      },
      setItem(): void {
        throw new Error("Blocked");
      },
      removeItem(): void {
        throw new Error("Blocked");
      },
    };
    expect(readOnboardingDismissed(throwingStorage)).toBe(false);
    expect(writeOnboardingDismissed(true, throwingStorage)).toBe(false);
  });
});
