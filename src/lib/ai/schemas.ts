import { z } from "zod";
import {
  atlasEdgeRelationSchema,
  atlasNodeKindSchema,
  documentFormatSchema,
  unitRangeSchema,
} from "@/types/atlas";

export const DEFAULT_GEMINI_MODEL_ID = "gemini-3.5-flash-lite";

const SAFE_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

/**
 * Resolves the Gemini model ID, defaulting to `gemini-3.5-flash-lite` with an
 * optional safe override via `x-gemini-model` header or `GEMINI_MODEL_ID` env.
 */
export function resolveGeminiModelId(
  headerValue?: string | null,
  envValue?: string | null,
): string {
  const fromHeader = headerValue?.trim();
  if (fromHeader && SAFE_MODEL_ID_PATTERN.test(fromHeader)) {
    return fromHeader;
  }

  const fromEnv = envValue?.trim();
  if (fromEnv && SAFE_MODEL_ID_PATTERN.test(fromEnv)) {
    return fromEnv;
  }

  return DEFAULT_GEMINI_MODEL_ID;
}

/**
 * Security-hardened model resolver for `/api/analyze`:
 * allows `x-gemini-model` override ONLY when the request supplies a user BYOK
 * key (`x-gemini-api-key`). Server fallback keys strictly ignore client model headers.
 */
export function resolveAuthorizedGeminiModelId(params: {
  isByok: boolean;
  headerModel?: string | null;
  envModel?: string | null;
}): string {
  return resolveGeminiModelId(
    params.isByok ? params.headerModel : null,
    params.envModel,
  );
}

/**
 * Hard server/client payload caps for POST /api/analyze (Vercel body safety +
 * abuse protection + fast Gemini 3.5 Flash-Lite synthesis latency).
 */
export const ANALYZE_HARD_LIMITS = {
  maxUnitsPerRequest: 100,
  maxTotalCharsPerRequest: 160_000,
  maxUnitTextChars: 12_000,
  maxSpeakerNotesChars: 4_000,
  maxOutlineItems: 200,
  maxNodesPerBatch: 80,
  maxEdgesPerBatch: 140,
} as const;

export const CROSS_ATLAS_MIN_SOURCES = 2;
export const CROSS_ATLAS_MAX_SOURCES = 4;

export const analyzeModeSchema = z.enum(["initial", "expand", "cross"]);
export type AnalyzeMode = z.infer<typeof analyzeModeSchema>;

export const atlasLanguageSchema = z.enum(["auto", "vi", "en"]);
export type AtlasLanguage = z.infer<typeof atlasLanguageSchema>;

export const analyzeUnitInputSchema = z.object({
  unitIndex: z.number().int().min(1).max(10_000),
  heading: z.string().trim().max(300).optional(),
  text: z.string().max(ANALYZE_HARD_LIMITS.maxUnitTextChars),
  speakerNotes: z
    .string()
    .max(ANALYZE_HARD_LIMITS.maxSpeakerNotesChars)
    .optional(),
});
export type AnalyzeUnitInput = z.infer<typeof analyzeUnitInputSchema>;

export const analyzeOutlineInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  unitIndex: z.number().int().min(1).max(10_000),
  level: z.number().int().min(0).max(8),
});
export type AnalyzeOutlineInput = z.infer<typeof analyzeOutlineInputSchema>;

export const analyzeFocusNodeSchema = z.object({
  nodeId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().max(1_200),
  unitRange: unitRangeSchema,
});
export type AnalyzeFocusNode = z.infer<typeof analyzeFocusNodeSchema>;

export const analyzeCrossSourceSchema = z.object({
  docKey: z
    .string()
    .trim()
    .regex(/^DOC_[1-4]$/, "docKey phải có định dạng từ DOC_1 đến DOC_4."),
  documentId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  format: documentFormatSchema,
  outline: z
    .array(analyzeOutlineInputSchema)
    .max(ANALYZE_HARD_LIMITS.maxOutlineItems)
    .default([]),
  units: z
    .array(analyzeUnitInputSchema)
    .min(1, "Mỗi tài liệu nguồn cần ít nhất 1 trang hoặc slide.")
    .max(
      ANALYZE_HARD_LIMITS.maxUnitsPerRequest,
      `Vượt quá giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxUnitsPerRequest} trang/slide mỗi yêu cầu.`,
    ),
});
export type AnalyzeCrossSourceInput = z.infer<typeof analyzeCrossSourceSchema>;

export const analyzeRequestSchema = z
  .object({
    documentId: z.string().trim().min(1).max(128),
    documentTitle: z.string().trim().min(1).max(300),
    format: documentFormatSchema.default("pdf"),
    mode: analyzeModeSchema.default("initial"),
    language: atlasLanguageSchema.default("auto"),
    detectedLanguage: z.string().trim().min(1).max(24).optional(),
    unitRange: unitRangeSchema.optional(),
    outline: z
      .array(analyzeOutlineInputSchema)
      .max(ANALYZE_HARD_LIMITS.maxOutlineItems)
      .default([]),
    units: z
      .array(analyzeUnitInputSchema)
      .max(
        ANALYZE_HARD_LIMITS.maxUnitsPerRequest,
        `Vượt quá giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxUnitsPerRequest} trang/slide mỗi yêu cầu.`,
      )
      .default([]),
    crossSources: z.array(analyzeCrossSourceSchema).optional(),
    focusNode: analyzeFocusNodeSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "cross") {
      const sources = data.crossSources;
      if (
        !sources ||
        sources.length < CROSS_ATLAS_MIN_SOURCES ||
        sources.length > CROSS_ATLAS_MAX_SOURCES
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["crossSources"],
          message: `Chế độ Cross-Atlas yêu cầu từ ${CROSS_ATLAS_MIN_SOURCES} đến ${CROSS_ATLAS_MAX_SOURCES} tài liệu nguồn.`,
        });
        return;
      }

      const seenKeys = new Set<string>();
      const seenDocIds = new Set<string>();
      let totalUnits = 0;
      let totalChars = 0;

      for (const source of sources) {
        if (seenKeys.has(source.docKey)) {
          ctx.addIssue({
            code: "custom",
            path: ["crossSources"],
            message: `Trùng mã định danh tài liệu nguồn ${source.docKey}.`,
          });
        }
        seenKeys.add(source.docKey);

        if (seenDocIds.has(source.documentId)) {
          ctx.addIssue({
            code: "custom",
            path: ["crossSources"],
            message: `Tài liệu "${source.title}" bị chọn lặp lại trong danh sách đối chiếu.`,
          });
        }
        seenDocIds.add(source.documentId);

        totalUnits += source.units.length;
        for (const unit of source.units) {
          totalChars +=
            unit.text.length +
            (unit.speakerNotes?.length ?? 0) +
            (unit.heading?.length ?? 0);
        }
      }

      if (totalUnits > ANALYZE_HARD_LIMITS.maxUnitsPerRequest) {
        ctx.addIssue({
          code: "custom",
          path: ["crossSources"],
          message: `Tổng số trang/slide (${totalUnits}) vượt giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxUnitsPerRequest} mỗi yêu cầu Cross-Atlas.`,
        });
      }

      if (totalChars > ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest) {
        ctx.addIssue({
          code: "custom",
          path: ["crossSources"],
          message: `Tổng dung lượng văn bản (${totalChars} ký tự) vượt giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest} ký tự mỗi yêu cầu.`,
        });
      }
      return;
    }

    if (data.units.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["units"],
        message: "Cần ít nhất 1 trang hoặc slide để phân tích.",
      });
    }

    let totalChars = 0;
    for (const unit of data.units) {
      totalChars +=
        unit.text.length +
        (unit.speakerNotes?.length ?? 0) +
        (unit.heading?.length ?? 0);
    }

    if (totalChars > ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest) {
      ctx.addIssue({
        code: "custom",
        path: ["units"],
        message: `Tổng dung lượng văn bản (${totalChars} ký tự) vượt giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest} ký tự mỗi yêu cầu.`,
      });
    }

    if (data.mode === "expand" && !data.focusNode) {
      ctx.addIssue({
        code: "custom",
        path: ["focusNode"],
        message: "Chế độ expand yêu cầu thông tin focusNode.",
      });
    }
  });

export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

/**
 * Strictly flat, non-recursive AI structured output schema tuned for Gemini
 * 3.5 Flash-Lite `responseJsonSchema` (`structuredOutputs: true`):
 * - Zero `$ref` recursion, zero tuples (`prefixItems`).
 * - Omits `minLength` (unsupported in constrained decoding), `maxItems` (avoids
 *   grammar state explosion), and Zod v4 `.int()` (`maximum: 9007199254740991`).
 *   Strict bounds/rounding are enforced client-side in `graph-mapper.ts`.
 */
export const aiSynthesisNodeSchema = z.object({
  id: z
    .string()
    .describe("Stable short snake_case ID, e.g. 'root_0', 'sec_1', 'con_1_1', 'ev_1_1', 'q_1'"),
  parentId: z
    .string()
    .nullable()
    .describe("Parent node id for hierarchy, or null for the root node"),
  kind: atlasNodeKindSchema.describe(
    "Semantic node kind: root | section | concept | evidence | question",
  ),
  title: z
    .string()
    .describe("Concise scannable heading (4-12 words)"),
  summary: z
    .string()
    .describe("Dense 1-3 sentence synthesis"),
  keyPoints: z
    .array(z.string())
    .describe("2-4 concise bullet takeaways"),
  unitIndex: z
    .number()
    .describe("Primary 1-based page or slide integer number grounding this node"),
  unitEndIndex: z
    .number()
    .describe("Inclusive ending 1-based page or slide integer number (>= unitIndex)"),
  verbatimQuote: z
    .string()
    .describe(
      "Exact 8-28 word substring copied verbatim from the cited [UNIT ...] source text for client-side 0..1 bounding box grounding",
    ),
  sourceDocKey: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Optional source document key ('DOC_1'..'DOC_4' or 'CROSS') populated in cross-document synthesis mode",
    ),
  tags: z
    .array(z.string())
    .describe("1-3 concise lowercase metadata tags"),
});
export type AiSynthesisNode = z.infer<typeof aiSynthesisNodeSchema>;

/**
 * Constrained Gemini structured-output node schema for `mode: "cross"` requiring
 * explicit `sourceDocKey` attribution on every node.
 */
export const crossAiSynthesisNodeSchema = z.object({
  id: z
    .string()
    .describe("Stable short snake_case ID, e.g. 'root_0', 'sec_1', 'con_1_1', 'ev_1_1', 'q_1'"),
  parentId: z
    .string()
    .nullable()
    .describe("Parent node id for hierarchy, or null for the root node"),
  kind: atlasNodeKindSchema.describe(
    "Semantic node kind: root | section | concept | evidence | question",
  ),
  title: z
    .string()
    .describe("Concise scannable heading (4-12 words)"),
  summary: z
    .string()
    .describe("Dense 1-3 sentence synthesis"),
  keyPoints: z
    .array(z.string())
    .describe("2-4 concise bullet takeaways"),
  sourceDocKey: z
    .string()
    .describe(
      "Source document key ('DOC_1'..'DOC_4') grounding this node, or 'CROSS' only for the unified root/theme node",
    ),
  unitIndex: z
    .number()
    .describe("Primary 1-based page or slide integer number within sourceDocKey"),
  unitEndIndex: z
    .number()
    .describe("Inclusive ending 1-based page or slide integer number (>= unitIndex)"),
  verbatimQuote: z
    .string()
    .describe(
      "Exact 8-28 word substring copied verbatim from the cited [DOC_k · UNIT ...] block in its original language (empty string allowed only for CROSS root node)",
    ),
  tags: z
    .array(z.string())
    .describe("1-3 concise lowercase metadata tags"),
});

export const aiSynthesisEdgeSchema = z.object({
  id: z.string().describe("Stable edge id, e.g. 'e_root_sec1'"),
  source: z.string().describe("Source node id"),
  target: z.string().describe("Target node id"),
  relation: atlasEdgeRelationSchema.describe(
    "Semantic edge relation: hierarchy | supports | contrasts | references",
  ),
  label: z
    .string()
    .nullable()
    .describe("Short 1-3 word relation label for non-hierarchical links, or null"),
  confidence: z
    .number()
    .describe("Confidence score between 0 and 1"),
});
export type AiSynthesisEdge = z.infer<typeof aiSynthesisEdgeSchema>;

export const atlasSynthesisBatchSchema = z.object({
  documentLanguage: z
    .string()
    .describe("ISO-639-1 language tag of generated node prose, e.g. 'vi' or 'en'"),
  nodes: z
    .array(aiSynthesisNodeSchema)
    .describe("Flat ordered list of knowledge nodes"),
  edges: z
    .array(aiSynthesisEdgeSchema)
    .describe("Flat list of directed semantic edges linking node IDs"),
});
export type AtlasSynthesisBatch = z.infer<typeof atlasSynthesisBatchSchema>;

export const crossAtlasSynthesisBatchSchema = z.object({
  documentLanguage: z
    .string()
    .describe("ISO-639-1 language tag of generated node prose, e.g. 'vi' or 'en'"),
  nodes: z
    .array(crossAiSynthesisNodeSchema)
    .describe("Flat ordered list of cross-document knowledge nodes attributed by sourceDocKey"),
  edges: z
    .array(aiSynthesisEdgeSchema)
    .describe("Flat list of directed hierarchy and cross-document supports/contrasts/references edges"),
});

/**
 * Partial structured output schema for streaming deltas before final validation.
 */
export const partialAiSynthesisNodeSchema = z.object({
  id: z.string().optional(),
  parentId: z.string().nullable().optional(),
  kind: atlasNodeKindSchema.optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  keyPoints: z.array(z.string().optional()).optional(),
  unitIndex: z.number().optional(),
  unitEndIndex: z.number().optional(),
  verbatimQuote: z.string().optional(),
  verbatimExcerpt: z.string().optional(),
  sourceDocKey: z.string().nullable().optional(),
  tags: z.array(z.string().optional()).optional(),
});
export type PartialAiSynthesisNode = z.infer<typeof partialAiSynthesisNodeSchema>;

export const partialAiSynthesisEdgeSchema = z.object({
  id: z.string().optional(),
  source: z.string().optional(),
  target: z.string().optional(),
  relation: atlasEdgeRelationSchema.optional(),
  label: z.string().nullable().optional(),
  confidence: z.number().optional(),
});
export type PartialAiSynthesisEdge = z.infer<typeof partialAiSynthesisEdgeSchema>;

export const partialAtlasSynthesisBatchSchema = z.object({
  documentLanguage: z.string().optional(),
  nodes: z.array(partialAiSynthesisNodeSchema.optional()).optional(),
  edges: z.array(partialAiSynthesisEdgeSchema.optional()).optional(),
});
export type PartialAtlasSynthesisBatch = z.infer<
  typeof partialAtlasSynthesisBatchSchema
>;

export const analyzeErrorCodeSchema = z.enum([
  "MISSING_API_KEY",
  "INVALID_API_KEY",
  "MODEL_NOT_FOUND",
  "RATE_LIMITED",
  "FREE_QUOTA_EXCEEDED",
  "ABORTED",
  "INVALID_REQUEST",
  "MODEL_ERROR",
]);
export type AnalyzeErrorCode = z.infer<typeof analyzeErrorCodeSchema>;

export const freeTrialQuotaSchema = z.object({
  freeTrialEnabled: z.boolean(),
  remainingGenerate: z.number().int().min(0),
  limitGenerate: z.number().int().min(0),
  remainingExpand: z.number().int().min(0),
  limitExpand: z.number().int().min(0),
  remainingOcrPages: z.number().int().min(0).default(10),
  limitOcrPages: z.number().int().min(0).default(10),
  maxFreeUnits: z.number().int().min(1),
  resetAt: z.string().min(1),
});
export type FreeTrialQuota = z.infer<typeof freeTrialQuotaSchema>;

export const ndjsonPartialEventSchema = z.object({
  type: z.literal("partial"),
  seq: z.number().int().min(1),
  elapsedMs: z.number().min(0),
  data: partialAtlasSynthesisBatchSchema,
});
export type NdjsonPartialEvent = z.infer<typeof ndjsonPartialEventSchema>;

export const ndjsonCompleteEventSchema = z.object({
  type: z.literal("complete"),
  elapsedMs: z.number().min(0),
  data: atlasSynthesisBatchSchema,
});
export type NdjsonCompleteEvent = z.infer<typeof ndjsonCompleteEventSchema>;

export const ndjsonErrorEventSchema = z.object({
  type: z.literal("error"),
  code: analyzeErrorCodeSchema,
  message: z.string().min(1),
  status: z.number().int().min(400).max(599).optional(),
  resetAt: z.string().optional(),
});
export type NdjsonErrorEvent = z.infer<typeof ndjsonErrorEventSchema>;

export const ndjsonEventSchema = z.discriminatedUnion("type", [
  ndjsonPartialEventSchema,
  ndjsonCompleteEventSchema,
  ndjsonErrorEventSchema,
]);
export type NdjsonEvent = z.infer<typeof ndjsonEventSchema>;
