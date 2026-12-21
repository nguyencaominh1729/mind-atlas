import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const normalizedBBoxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

describe("MindAtlas toolchain bootstrap", () => {
  it("runs TypeScript unit tests with Zod v4 validation", () => {
    const valid = normalizedBBoxSchema.parse({ x: 0.1, y: 0.2, w: 0.5, h: 0.15 });
    expect(valid.x).toBe(0.1);
    expect(() =>
      normalizedBBoxSchema.parse({ x: -0.1, y: 0, w: 0.5, h: 0.5 }),
    ).toThrow();
  });

  it("has copied pdf.worker.min.mjs into public/", () => {
    const workerPath = resolve(process.cwd(), "public", "pdf.worker.min.mjs");
    expect(existsSync(workerPath)).toBe(true);
  });
});
