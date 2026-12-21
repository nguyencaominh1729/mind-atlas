import { z } from "zod";
import {
  atlasEdgeRelationSchema,
  atlasNodeKindSchema,
  documentFormatSchema,
  unitRangeSchema,
} from "@/types/atlas";

/**
 * Hard server/client payload caps for POST /api/analyze (Vercel body safety +
 * abuse protection + fast Gemini 2.5 Flash synthesis latency).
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

export const analyzeModeSchema = z.enum(["initial", "expand"]);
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

export const analyzeRequestSchema = z
  .object({
    documentId: z.string().trim().min(1).max(128),
    documentTitle: z.string().trim().min(1).max(300),
    format: documentFormatSchema,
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
      .min(1, "Cần ít nhất 1 trang hoặc slide để phân tích.")
      .max(
        ANALYZE_HARD_LIMITS.maxUnitsPerRequest,
        `Vượt quá giới hạn tối đa ${ANALYZE_HARD_LIMITS.maxUnitsPerRequest} trang/slide mỗi yêu cầu.`,
      ),
    focusNode: analyzeFocusNodeSchema.optional(),
  })
  .superRefine((data, ctx) => {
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
 * Strictly flat, non-recursive AI structured output schema compatible with
 * Gemini provider-enforced `structuredOutputs: true` (zero recursion, zero tuples).
 */
export const aiSynthesisNodeSchema = z.object({
  id: z
    .string()
    .min(1)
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
    .min(1)
    .describe("Concise scannable heading (4-12 words)"),
  summary: z
    .string()
    .min(1)
    .describe("Dense 1-3 sentence synthesis"),
  keyPoints: z
    .array(z.string())
    .describe("2-4 concise bullet takeaways"),
  unitIndex: z
    .number()
    .int()
    .min(1)
    .describe("Primary 1-based page or slide number grounding this node"),
  unitEndIndex: z
    .number()
    .int()
    .min(1)
    .describe("Inclusive ending 1-based page or slide number (>= unitIndex)"),
  verbatimQuote: z
    .string()
    .describe(
      "Exact 8-28 word substring copied verbatim from the cited [UNIT ...] source text for client-side 0..1 bounding box grounding",
    ),
  tags: z
    .array(z.string())
    .describe("1-3 concise lowercase metadata tags"),
});
export type AiSynthesisNode = z.infer<typeof aiSynthesisNodeSchema>;

export const aiSynthesisEdgeSchema = z.object({
  id: z.string().min(1).describe("Stable edge id, e.g. 'e_root_sec1'"),
  source: z.string().min(1).describe("Source node id"),
  target: z.string().min(1).describe("Target node id"),
  relation: atlasEdgeRelationSchema.describe(
    "Semantic edge relation: hierarchy | supports | contrasts | references",
  ),
  label: z
    .string()
    .nullable()
    .describe("Short 1-3 word relation label for non-hierarchical links, or null"),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("Confidence score between 0 and 1"),
});
export type AiSynthesisEdge = z.infer<typeof aiSynthesisEdgeSchema>;

export const atlasSynthesisBatchSchema = z.object({
  documentLanguage: z
    .string()
    .min(1)
    .describe("ISO-639-1 language tag of generated node prose, e.g. 'vi' or 'en'"),
  nodes: z
    .array(aiSynthesisNodeSchema)
    .max(ANALYZE_HARD_LIMITS.maxNodesPerBatch)
    .describe("Flat ordered list of knowledge nodes"),
  edges: z
    .array(aiSynthesisEdgeSchema)
    .max(ANALYZE_HARD_LIMITS.maxEdgesPerBatch)
    .describe("Flat list of directed semantic edges linking node IDs"),
});
export type AtlasSynthesisBatch = z.infer<typeof atlasSynthesisBatchSchema>;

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
  "RATE_LIMITED",
  "ABORTED",
  "INVALID_REQUEST",
  "MODEL_ERROR",
]);
export type AnalyzeErrorCode = z.infer<typeof analyzeErrorCodeSchema>;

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
});
export type NdjsonErrorEvent = z.infer<typeof ndjsonErrorEventSchema>;

export const ndjsonEventSchema = z.discriminatedUnion("type", [
  ndjsonPartialEventSchema,
  ndjsonCompleteEventSchema,
  ndjsonErrorEventSchema,
]);
export type NdjsonEvent = z.infer<typeof ndjsonEventSchema>;
