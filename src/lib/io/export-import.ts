import { z } from "zod";
import { formatCrossNodeCitations } from "@/lib/ai/cross-atlas";
import { INSTANT_DEMO_DOCUMENT_ID } from "@/lib/demo/instant-demo";
import {
  atlasDocumentSchema,
  atlasGraphRecordSchema,
  documentUnitSchema,
  type AtlasDocument,
  type AtlasFlowEdge,
  type AtlasFlowNode,
  type AtlasGraphRecord,
  type DocumentFormat,
  type DocumentUnit,
} from "@/types/atlas";

export const MINDATLAS_BACKUP_SCHEMA_VERSION = 1 as const;

/**
 * Safety cap on imported `.mindatlas.json` text size (15 MB — ample for 100
 * extracted text/span units + large graph without raw binary blobs).
 */
export const MAX_IMPORT_JSON_BYTES = 15 * 1024 * 1024;

export const mindAtlasBackupSchema = z.object({
  schemaVersion: z.literal(MINDATLAS_BACKUP_SCHEMA_VERSION),
  exportedAt: z
    .string()
    .min(1)
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "exportedAt phải là chuỗi thời gian ISO-8601 hợp lệ.",
    }),
  document: atlasDocumentSchema,
  units: z.array(documentUnitSchema),
  graph: atlasGraphRecordSchema,
});

export type MindAtlasBackupPayload = z.infer<typeof mindAtlasBackupSchema>;

export interface SerializeAtlasBackupParams {
  document: AtlasDocument;
  units: readonly DocumentUnit[];
  graph: AtlasGraphRecord;
  exportedAt?: string;
}

export interface PreparedImportBundle {
  schemaVersion: typeof MINDATLAS_BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  document: AtlasDocument;
  units: DocumentUnit[];
  graph: AtlasGraphRecord;
  originalDocumentId: string;
  remappedDocumentId: boolean;
}

export type ParseAtlasBackupResult =
  | { ok: true; data: PreparedImportBundle }
  | { ok: false; error: string };

export interface ParseAtlasBackupOptions {
  existingDocumentIds?: Iterable<string>;
  maxBytes?: number;
  now?: number;
}

function collectCollapsedIds(graph: AtlasGraphRecord): string[] {
  const ids = new Set<string>(graph.collapsedNodeIds ?? []);
  for (const node of graph.nodes) {
    if (node.data.collapsed) {
      ids.add(node.id);
    }
  }
  return Array.from(ids);
}

function generateImportedDocumentId(reservedIds: ReadonlySet<string>): string {
  const buildId = (): string => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `doc_import_${crypto.randomUUID()}`;
    }
    return `doc_import_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  };

  let candidate = buildId();
  while (reservedIds.has(candidate)) {
    candidate = buildId();
  }
  return candidate;
}

/**
 * Serializes a complete MindAtlas workspace into a versioned `.mindatlas.json`
 * backup string (without heavy binary blobs) validated strictly with Zod v4.
 */
export function serializeAtlasBackup(
  params: SerializeAtlasBackupParams,
): string {
  const collapsedNodeIds = collectCollapsedIds(params.graph);

  const payload: MindAtlasBackupPayload = {
    schemaVersion: MINDATLAS_BACKUP_SCHEMA_VERSION,
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    document: params.document,
    units: [...params.units],
    graph: {
      documentId: params.document.id,
      version: Math.max(1, Math.round(params.graph.version)),
      nodes: params.graph.nodes.map((node) => ({
        id: node.id,
        type: "atlas" as const,
        position: {
          x: Number.isFinite(node.position.x) ? node.position.x : 0,
          y: Number.isFinite(node.position.y) ? node.position.y : 0,
        },
        data: {
          ...node.data,
          collapsed: collapsedNodeIds.includes(node.id),
        },
      })),
      edges: params.graph.edges.map((edge) => ({
        id: edge.id,
        type: "semantic" as const,
        source: edge.source,
        target: edge.target,
        data: edge.data,
      })),
      viewport: {
        x: Number.isFinite(params.graph.viewport.x) ? params.graph.viewport.x : 0,
        y: Number.isFinite(params.graph.viewport.y) ? params.graph.viewport.y : 0,
        zoom:
          Number.isFinite(params.graph.viewport.zoom) && params.graph.viewport.zoom > 0
            ? params.graph.viewport.zoom
            : 0.85,
      },
      collapsedNodeIds,
      updatedAt: Number.isFinite(params.graph.updatedAt)
        ? params.graph.updatedAt
        : Date.now(),
    },
  };

  const validated = mindAtlasBackupSchema.parse(payload);
  return JSON.stringify(validated, null, 2);
}

/**
 * Validates and prepares an imported `.mindatlas.json` string for Dexie storage.
 * - Rejects oversized payloads, malformed JSON, or unsupported `schemaVersion`.
 * - Remaps `document.id` (and every node/anchor `documentId` reference) if it
 *   collides with an existing document ID or the built-in Instant Demo ID.
 */
export function parseAtlasBackupJson(
  rawText: string,
  options?: ParseAtlasBackupOptions,
): ParseAtlasBackupResult {
  const maxBytes = options?.maxBytes ?? MAX_IMPORT_JSON_BYTES;
  const byteSize = new TextEncoder().encode(rawText).byteLength;
  if (byteSize === 0) {
    return {
      ok: false,
      error: "Tệp .mindatlas.json đang rỗng.",
    };
  }
  if (byteSize > maxBytes) {
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      error: `Tệp nhập vượt quá giới hạn an toàn ${limitMb} MB cho bản sao lưu JSON.`,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: "Tệp JSON không hợp lệ hoặc bị hỏng cú pháp.",
    };
  }

  if (typeof parsedJson !== "object" || parsedJson === null || Array.isArray(parsedJson)) {
    return {
      ok: false,
      error: "Cấu trúc tệp .mindatlas.json không hợp lệ (cần đối tượng JSON gốc).",
    };
  }

  const rawRecord = parsedJson as Record<string, unknown>;
  if (rawRecord.schemaVersion !== MINDATLAS_BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Phiên bản schemaVersion không được hỗ trợ (nhận: ${String(
        rawRecord.schemaVersion,
      )}, yêu cầu: ${MINDATLAS_BACKUP_SCHEMA_VERSION}).`,
    };
  }

  const validated = mindAtlasBackupSchema.safeParse(parsedJson);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    const pathLabel =
      firstIssue && firstIssue.path.length > 0
        ? `${firstIssue.path.join(".")}: `
        : "";
    return {
      ok: false,
      error: `Dữ liệu .mindatlas.json không đạt chuẩn kiểm tra (${pathLabel}${
        firstIssue?.message ?? "sai kiểu dữ liệu"
      }).`,
    };
  }

  const backup = validated.data;
  const reservedIds = new Set<string>(options?.existingDocumentIds ?? []);
  reservedIds.add(INSTANT_DEMO_DOCUMENT_ID);

  const originalDocumentId = backup.document.id;
  const remappedDocumentId = reservedIds.has(originalDocumentId);
  const targetDocumentId = remappedDocumentId
    ? generateImportedDocumentId(reservedIds)
    : originalDocumentId;

  const now = options?.now ?? Date.now();
  const collapsedNodeIds = collectCollapsedIds(backup.graph);
  const collapsedSet = new Set(collapsedNodeIds);

  const normalizedDocument: AtlasDocument = {
    ...backup.document,
    id: targetDocumentId,
    unitCount: backup.units.length > 0 ? backup.units.length : backup.document.unitCount,
    parseStatus: "ready",
    updatedAt: now,
  };

  const isCrossWorkspace = backup.document.workspaceKind === "cross";
  const normalizedNodes: AtlasFlowNode[] = backup.graph.nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      documentId: targetDocumentId,
      collapsed: collapsedSet.has(node.id),
      anchors: node.data.anchors.map((anchor) => ({
        ...anchor,
        // Preserve per-source documentId/documentTitle for Cross-Atlas anchors;
        // remap single-document anchors to the imported workspace ID as in v1.x.
        documentId:
          isCrossWorkspace &&
          anchor.documentId &&
          anchor.documentId !== originalDocumentId
            ? anchor.documentId
            : targetDocumentId,
      })),
    },
  }));

  const normalizedGraph: AtlasGraphRecord = {
    ...backup.graph,
    documentId: targetDocumentId,
    nodes: normalizedNodes,
    collapsedNodeIds,
    updatedAt: now,
  };

  return {
    ok: true,
    data: {
      schemaVersion: backup.schemaVersion,
      exportedAt: backup.exportedAt,
      document: normalizedDocument,
      units: backup.units,
      graph: normalizedGraph,
      originalDocumentId,
      remappedDocumentId,
    },
  };
}

function escapeYamlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ").trim();
}

function formatMarkdownCitation(
  format: DocumentFormat,
  node: AtlasFlowNode,
): string {
  const crossCitations = formatCrossNodeCitations(node);
  if (crossCitations) {
    return crossCitations;
  }

  const unitIndices = Array.from(
    new Set(node.data.anchors.map((a) => a.unitIndex)),
  ).sort((a, b) => a - b);

  if (unitIndices.length > 0) {
    return unitIndices
      .map((idx) =>
        format === "pptx"
          ? `[sl. ${String(idx).padStart(2, "0")}]`
          : `[p. ${idx}]`,
      )
      .join(" ");
  }

  const [start, end] = node.data.unitRange;
  if (format === "pptx") {
    const a = String(start).padStart(2, "0");
    const b = String(end).padStart(2, "0");
    return start === end ? `[sl. ${a}]` : `[sl. ${a}–${b}]`;
  }
  return start === end ? `[p. ${start}]` : `[p. ${start}–${end}]`;
}

function orderNodesHierarchically(
  nodes: readonly AtlasFlowNode[],
  edges: readonly AtlasFlowEdge[],
): Array<{ node: AtlasFlowNode; level: number }> {
  const nodeById = new Map<string, AtlasFlowNode>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, string[]>();
  const hasParent = new Set<string>();

  for (const edge of edges) {
    if (edge.data?.relation !== "hierarchy") continue;
    if (edge.source === edge.target) continue;
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    const list = childrenByParent.get(edge.source) ?? [];
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      childrenByParent.set(edge.source, list);
    }
    hasParent.add(edge.target);
  }

  const roots = nodes.filter(
    (node) => node.data.kind === "root" || !hasParent.has(node.id),
  );

  const ordered: Array<{ node: AtlasFlowNode; level: number }> = [];
  const visited = new Set<string>();

  const visit = (id: string, level: number) => {
    if (visited.has(id)) return;
    const node = nodeById.get(id);
    if (!node) return;
    visited.add(id);
    ordered.push({ node, level });
    const children = childrenByParent.get(id) ?? [];
    for (const childId of children) {
      visit(childId, Math.min(5, level + 1));
    }
  };

  for (const root of roots) {
    visit(root.id, root.data.kind === "root" ? 0 : Math.min(root.data.depth, 2));
  }

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      visit(node.id, Math.min(node.data.depth, 3));
    }
  }

  return ordered;
}

export interface ExportAtlasToMarkdownParams {
  document: AtlasDocument;
  graph: AtlasGraphRecord;
  exportedAt?: string;
}

/**
 * Exports a clean hierarchical Markdown outline preserving Vietnamese Unicode,
 * YAML frontmatter, bullet key points, verbatim blockquotes, and `[p. XX]` / `[sl. XX]` citations.
 */
export function exportAtlasToMarkdown(
  params: ExportAtlasToMarkdownParams,
): string {
  const { document, graph } = params;
  const exportedAt = params.exportedAt ?? new Date().toISOString();

  const frontmatter = [
    "---",
    `title: "${escapeYamlString(document.title)}"`,
    `format: "${document.format}"`,
    ...(document.workspaceKind === "cross"
      ? [`workspaceKind: "cross"`]
      : []),
    ...(document.sourceDocumentIds && document.sourceDocumentIds.length > 0
      ? [`sourceDocumentCount: ${document.sourceDocumentIds.length}`]
      : []),
    `nodes: ${graph.nodes.length}`,
    `exportedAt: "${exportedAt}"`,
    "---",
  ].join("\n");

  const ordered = orderNodesHierarchically(graph.nodes, graph.edges);
  const titleById = new Map(graph.nodes.map((n) => [n.id, n.data.title]));
  const semanticEdgesBySource = new Map<string, AtlasFlowEdge[]>();

  for (const edge of graph.edges) {
    const relation = edge.data?.relation ?? "hierarchy";
    if (relation === "hierarchy") continue;
    const list = semanticEdgesBySource.get(edge.source) ?? [];
    list.push(edge);
    semanticEdgesBySource.set(edge.source, list);
  }

  const sections: string[] = [frontmatter];

  for (const { node, level } of ordered) {
    const headingLevel = Math.max(1, Math.min(6, level + 1));
    const hashes = "#".repeat(headingLevel);
    const citation = formatMarkdownCitation(document.format, node);
    const lines: string[] = [`${hashes} ${node.data.title} ${citation}`];

    if (node.data.summary.trim().length > 0) {
      lines.push("", node.data.summary.trim());
    }

    if (node.data.keyPoints.length > 0) {
      lines.push("");
      for (const point of node.data.keyPoints) {
        if (point.trim().length > 0) {
          lines.push(`- ${point.trim()}`);
        }
      }
    }

    if (node.data.verbatimExcerpt && node.data.verbatimExcerpt.trim().length > 0) {
      lines.push("", `> “${node.data.verbatimExcerpt.trim()}” — ${citation}`);
    }

    const outgoingCrossLinks = semanticEdgesBySource.get(node.id) ?? [];
    if (outgoingCrossLinks.length > 0) {
      lines.push("");
      for (const edge of outgoingCrossLinks) {
        const relLabel = edge.data?.label?.trim() || (edge.data?.relation ?? "references").toUpperCase();
        const targetTitle = titleById.get(edge.target) ?? edge.target;
        lines.push(`- *${relLabel}* → ${targetTitle}`);
      }
    }

    sections.push(lines.join("\n"));
  }

  return `${sections.join("\n\n")}\n`;
}

export type ExportFileExtension =
  | ".mindatlas.json"
  | ".md"
  | ".svg"
  | ".png"
  | ".canvas"
  | ".csv";

/**
 * Generates a clean ASCII-safe export filename preserving readability.
 */
export function buildExportFileName(
  title: string,
  extension: ExportFileExtension,
): string {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  return `${slug || "mindatlas-workspace"}${extension}`;
}
