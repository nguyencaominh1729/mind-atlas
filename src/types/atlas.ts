import type { Edge, Node } from "@xyflow/react";
import { z } from "zod";

/**
 * V1 soft document limits defined in docs/SPEC.md Section 14.
 */
export const V1_SOFT_LIMITS = {
  maxPdfPages: 100,
  maxPptxSlides: 80,
  maxFileBytes: 25 * 1024 * 1024,
} as const;

/**
 * Normalized bounding box in unit space [0, 1] relative to the top-left of
 * a PDF page viewport or PPTX slide canvas.
 */
export interface NormalizedRect {
  /** Left offset ratio: 0 <= x <= 1 */
  x: number;
  /** Top offset ratio: 0 <= y <= 1 */
  y: number;
  /** Width ratio: 0 <= w <= 1, clamped so x + w <= 1 */
  w: number;
  /** Height ratio: 0 <= h <= 1, clamped so y + h <= 1 */
  h: number;
}

export type SourceUnitKind = "pdf-page" | "pptx-slide";

export interface CharRange {
  start: number;
  end: number;
}

export type AnchorVerificationTier =
  | "exact"
  | "page"
  | "approximate"
  | "inferred"
  | "unverified";

export type NodeReviewStatus =
  | "unreviewed"
  | "verified"
  | "needs_edit"
  | "unsupported"
  | "duplicate";

export interface SourceAnchor {
  /** Unique anchor id (e.g. "anc_p14_01") */
  id: string;
  /** Optional reference to source AtlasDocument.id (optional for v1.0-v1.4 backward compatibility) */
  documentId?: string;
  /** Optional display title of the source AtlasDocument (populated in v2.0 Cross-Atlas) */
  documentTitle?: string;
  /** Whether the source unit is a PDF page or PPTX slide */
  unitKind: SourceUnitKind;
  /** 1-based page number (PDF) or 1-based slide index (PPTX) */
  unitIndex: number;
  /** One or more normalized 0..1 rectangles (multi-line spans use multiple rects) */
  rects: NormalizedRect[];
  /** Exact source substring used to verify/re-locate highlight */
  quote: string;
  /** Optional character span inside DocumentUnit.plainText */
  charRange?: CharRange;
  /** Matching confidence from text-to-bbox alignment (0..1) */
  confidence: number;
  /** Optional v2.2 citation verification tier computed from real anchor alignment */
  verificationTier?: AnchorVerificationTier;
  /** Optional v2.2 raw text-alignment match score (0..1) */
  matchScore?: number;
}

export type DocumentMimeType =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export type DocumentFormat = "pdf" | "pptx";

export interface TextSpanGeometry {
  /** Extracted text fragment */
  text: string;
  /** Character offset in DocumentUnit.plainText */
  start: number;
  end: number;
  /** Normalized 0..1 bounding box on this page/slide */
  rect: NormalizedRect;
}

export interface SlideMediaPlacement {
  /** Archive path inside the PPTX ZIP, e.g. "ppt/media/image1.png" */
  path: string;
  /** Normalized 0..1 bounding box on the slide */
  rect: NormalizedRect;
  /** Optional description or title from OOXML cNvPr */
  alt?: string;
}

export interface DocumentUnit {
  /** 1-based page or slide number */
  unitIndex: number;
  /** Native aspect ratio (width / height) for accurate reader staging */
  aspectRatio: number;
  /** Optional slide title or inferred PDF heading */
  heading?: string;
  /** Normalized reading-order plain text sent to AI chunker */
  plainText: string;
  /** Optional speaker notes (PPTX ppt/notesSlides/) */
  speakerNotes?: string;
  /** Granular span geometries retained locally for client-side SourceAnchor matching */
  spans: TextSpanGeometry[];
  /** Optional slide image placements (metadata only; bytes remain in documentBlobs) */
  media?: SlideMediaPlacement[];
  /** Whether this PDF unit was detected as a scanned image page without a usable text layer */
  isScanned?: boolean;
  /** Whether this PDF unit has already been processed via Gemini Vision OCR */
  ocrProcessed?: boolean;
}

export interface DocumentOutlineItem {
  title: string;
  unitIndex: number;
  level: number;
}

export type DocumentParseStatus = "parsing" | "ready" | "error";

export type WorkspaceKind = "single" | "cross";

export interface AtlasDocument {
  id: string;
  title: string;
  fileName: string;
  format: DocumentFormat;
  mimeType: DocumentMimeType;
  byteSize: number;
  /** SHA-256 hex digest of raw file for deduplication */
  contentHash: string;
  unitCount: number;
  /** Detected primary language tag (e.g. "vi", "en") */
  language: string;
  parseStatus: DocumentParseStatus;
  parseError?: string;
  createdAt: number;
  updatedAt: number;
  /** Lightweight document outline / table of contents extracted client-side */
  outline: DocumentOutlineItem[];
  /** Optional v1.4 flag indicating whether the source PDF contains scanned pages */
  isScanned?: boolean;
  /** Optional v1.4 flag indicating whether detected scanned pages have completed OCR */
  ocrProcessed?: boolean;
  /** Optional v2.0 workspace kind ("single" default vs "cross" multi-document comparison) */
  workspaceKind?: WorkspaceKind;
  /** Optional v2.0 ordered IDs of linked source AtlasDocuments (never duplicates binary blobs) */
  sourceDocumentIds?: string[];
}

export type AtlasNodeKind =
  | "root"
  | "section"
  | "concept"
  | "evidence"
  | "question";

export type AtlasNodeStatus = "streaming" | "ready" | "expanding" | "error";

export interface AtlasNodeData extends Record<string, unknown> {
  /** Stable semantic id matching graph node id */
  nodeId: string;
  documentId: string;
  kind: AtlasNodeKind;
  /** Concise scannable heading shown at Macro/Meso/Micro */
  title: string;
  /** 1–3 sentence synthesis shown at Meso/Micro */
  summary: string;
  /** Structured bullet takeaways shown at Micro */
  keyPoints: string[];
  /** Optional verbatim quote shown in Newsreader italic at Micro */
  verbatimExcerpt?: string;
  /** Hierarchical depth (0 = root, 1 = section, 2 = concept, 3+ = evidence/drilldown) */
  depth: number;
  /** Inclusive source page/slide span (e.g. [1, 12]) */
  unitRange: [number, number];
  /** Grounded provenance links with normalized 0..1 rectangles */
  anchors: SourceAnchor[];
  /** Compact metadata tags */
  tags: string[];
  /** Collapse state for subtree folding */
  collapsed: boolean;
  /** Number of hidden descendants (displayed in Macro badge) */
  descendantCount: number;
  /** Streaming/expansion lifecycle state */
  status: AtlasNodeStatus;
  /** Whether the user manually repositioned this node (preserved during partial re-layout) */
  pinnedPosition?: boolean;
  /** Optional v2.2 user review & verification status */
  reviewStatus?: NodeReviewStatus;
}

export type AtlasEdgeRelation =
  | "hierarchy"
  | "supports"
  | "contrasts"
  | "references";

export interface AtlasEdgeData extends Record<string, unknown> {
  relation: AtlasEdgeRelation;
  /** Short 1–3 word label shown on hover (Meso) or near focused subgraph (Micro) */
  label?: string;
  /** Confidence score (0..1) for AI-inferred non-hierarchical links */
  confidence?: number;
}

export type AtlasFlowNode = Node<AtlasNodeData, "atlas">;
export type AtlasFlowEdge = Edge<AtlasEdgeData, "semantic">;

export interface AtlasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface AtlasGraphRecord {
  documentId: string;
  version: number;
  nodes: AtlasFlowNode[];
  edges: AtlasFlowEdge[];
  viewport: AtlasViewport;
  /** IDs of nodes whose hierarchy subtrees are collapsed (optional for Stage 1–3 Dexie backward compatibility) */
  collapsedNodeIds?: string[];
  updatedAt: number;
}

export interface ParseProgress {
  current: number;
  total: number;
  phase: string;
}

export interface ParserOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ParseProgress) => void;
  /** Inclusive 1-based page/slide range */
  unitRange?: [number, number];
}

export interface ParsedDocumentResult {
  units: DocumentUnit[];
  outline: DocumentOutlineItem[];
  totalUnitCount: number;
  language: string;
}

/* -------------------------------------------------------------------------- */
/* Zod v4 Runtime Schemas                                                     */
/* -------------------------------------------------------------------------- */

const BOUND_EPSILON = 1e-6;

export const normalizedRectSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    w: z.number().finite().min(0).max(1),
    h: z.number().finite().min(0).max(1),
  })
  .refine((r) => r.x + r.w <= 1 + BOUND_EPSILON, {
    message: "NormalizedRect requires x + w <= 1",
  })
  .refine((r) => r.y + r.h <= 1 + BOUND_EPSILON, {
    message: "NormalizedRect requires y + h <= 1",
  });

export const sourceUnitKindSchema = z.enum(["pdf-page", "pptx-slide"]);

export const charRangeSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
  })
  .refine((range) => range.end >= range.start, {
    message: "charRange.end must be >= charRange.start",
  });

export const anchorVerificationTierSchema = z.enum([
  "exact",
  "page",
  "approximate",
  "inferred",
  "unverified",
]);

export const nodeReviewStatusSchema = z.enum([
  "unreviewed",
  "verified",
  "needs_edit",
  "unsupported",
  "duplicate",
]);

export const sourceAnchorSchema = z.object({
  id: z.string().min(1),
  documentId: z.string().min(1).optional(),
  documentTitle: z.string().min(1).optional(),
  unitKind: sourceUnitKindSchema,
  unitIndex: z.number().int().min(1),
  rects: z.array(normalizedRectSchema),
  quote: z.string(),
  charRange: charRangeSchema.optional(),
  confidence: z.number().finite().min(0).max(1),
  verificationTier: anchorVerificationTierSchema.optional(),
  matchScore: z.number().finite().min(0).max(1).optional(),
});

export const documentMimeTypeSchema = z.enum([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export const documentFormatSchema = z.enum(["pdf", "pptx"]);

export const textSpanGeometrySchema = z
  .object({
    text: z.string(),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    rect: normalizedRectSchema,
  })
  .refine((span) => span.end >= span.start, {
    message: "TextSpanGeometry end must be >= start",
  });

export const slideMediaPlacementSchema = z.object({
  path: z.string().min(1),
  rect: normalizedRectSchema,
  alt: z.string().optional(),
});

export const documentUnitSchema = z.object({
  unitIndex: z.number().int().min(1),
  aspectRatio: z.number().finite().positive(),
  heading: z.string().optional(),
  plainText: z.string(),
  speakerNotes: z.string().optional(),
  spans: z.array(textSpanGeometrySchema),
  media: z.array(slideMediaPlacementSchema).optional(),
  isScanned: z.boolean().optional(),
  ocrProcessed: z.boolean().optional(),
});

export const documentOutlineItemSchema = z.object({
  title: z.string().min(1),
  unitIndex: z.number().int().min(1),
  level: z.number().int().min(0),
});

export const documentParseStatusSchema = z.enum(["parsing", "ready", "error"]);

export const workspaceKindSchema = z.enum(["single", "cross"]);

export const atlasDocumentSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  fileName: z.string().min(1),
  format: documentFormatSchema,
  mimeType: documentMimeTypeSchema,
  byteSize: z.number().int().min(0),
  contentHash: z.string().min(1),
  unitCount: z.number().int().min(0),
  language: z.string().min(1),
  parseStatus: documentParseStatusSchema,
  parseError: z.string().optional(),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  outline: z.array(documentOutlineItemSchema),
  isScanned: z.boolean().optional(),
  ocrProcessed: z.boolean().optional(),
  workspaceKind: workspaceKindSchema.optional(),
  sourceDocumentIds: z.array(z.string().min(1)).optional(),
});

export const atlasNodeKindSchema = z.enum([
  "root",
  "section",
  "concept",
  "evidence",
  "question",
]);

export const atlasNodeStatusSchema = z.enum([
  "streaming",
  "ready",
  "expanding",
  "error",
]);

export const unitRangeSchema = z
  .tuple([z.number().int().min(1), z.number().int().min(1)])
  .refine(([start, end]) => end >= start, {
    message: "unitRange end must be >= start",
  });

export const atlasNodeDataSchema = z.object({
  nodeId: z.string().min(1),
  documentId: z.string().min(1),
  kind: atlasNodeKindSchema,
  title: z.string().min(1),
  summary: z.string(),
  keyPoints: z.array(z.string()),
  verbatimExcerpt: z.string().optional(),
  depth: z.number().int().min(0),
  unitRange: unitRangeSchema,
  anchors: z.array(sourceAnchorSchema),
  tags: z.array(z.string()),
  collapsed: z.boolean().default(false),
  descendantCount: z.number().int().min(0).default(0),
  status: atlasNodeStatusSchema,
  pinnedPosition: z.boolean().optional(),
  reviewStatus: nodeReviewStatusSchema.optional(),
});

export const atlasEdgeRelationSchema = z.enum([
  "hierarchy",
  "supports",
  "contrasts",
  "references",
]);

export const atlasEdgeDataSchema = z.object({
  relation: atlasEdgeRelationSchema,
  label: z.string().optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
});

export const atlasFlowNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("atlas"),
  position: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  data: atlasNodeDataSchema,
});

export const atlasFlowEdgeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("semantic"),
  source: z.string().min(1),
  target: z.string().min(1),
  data: atlasEdgeDataSchema.optional(),
});

export const atlasViewportSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  zoom: z.number().finite().positive(),
});

export const atlasGraphRecordSchema = z.object({
  documentId: z.string().min(1),
  version: z.number().int().min(1),
  nodes: z.array(atlasFlowNodeSchema),
  edges: z.array(atlasFlowEdgeSchema),
  viewport: atlasViewportSchema,
  collapsedNodeIds: z.array(z.string().min(1)).optional(),
  updatedAt: z.number().finite(),
});
