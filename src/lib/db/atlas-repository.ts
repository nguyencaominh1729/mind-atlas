import { getAtlasDb, type StoredDocumentUnit } from "@/lib/db/atlas-db";
import {
  createInstantDemoBundle,
  INSTANT_DEMO_DOCUMENT_ID,
} from "@/lib/demo/instant-demo";
import {
  atlasDocumentSchema,
  atlasGraphRecordSchema,
  documentUnitSchema,
  V1_SOFT_LIMITS,
  type AtlasDocument,
  type AtlasGraphRecord,
  type DocumentFormat,
  type DocumentMimeType,
  type DocumentUnit,
} from "@/types/atlas";

const LAST_ACTIVE_DOC_STORAGE_KEY = "mindatlas:v1:last-active-document-id";

export interface SoftLimitEvaluation {
  exceeded: boolean;
  reasons: string[];
  defaultRange: [number, number];
}

export interface RestoredWorkspace {
  documents: AtlasDocument[];
  activeDocument: AtlasDocument | null;
  activeBlob: Blob | null;
  units: DocumentUnit[];
  graph: AtlasGraphRecord | null;
  crossSourceDocuments?: AtlasDocument[];
  activeReaderDocumentId?: string | null;
}

export interface SourceReaderBundle {
  document: AtlasDocument | null;
  blob: Blob | null;
  units: DocumentUnit[];
}

/**
 * Computes a deterministic lowercase hex SHA-256 digest of a raw document
 * binary for client-side deduplication.
 */
export async function computeContentHash(
  data: ArrayBuffer | Uint8Array,
): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const owned = new Uint8Array(bytes.byteLength);
  owned.set(bytes);

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is unavailable in this runtime.");
  }

  const digest = await subtle.digest("SHA-256", owned.buffer);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Detects whether a file is a supported V1 format (.pdf or .pptx).
 */
export function detectFileFormat(
  fileName: string,
  mimeType?: string,
): { format: DocumentFormat; mimeType: DocumentMimeType } | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") {
    return {
      format: "pdf",
      mimeType: "application/pdf",
    };
  }
  if (
    lower.endsWith(".pptx") ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    return {
      format: "pptx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
  }
  return null;
}

/**
 * Formats a byte size cleanly for UI metadata readouts.
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Checks a candidate PDF/PPTX file against V1 soft caps:
 * 100 PDF pages / 80 PPTX slides / 25 MB.
 */
export function evaluateSoftLimits(params: {
  format: DocumentFormat;
  byteSize: number;
  unitCount: number;
}): SoftLimitEvaluation {
  const maxUnits =
    params.format === "pdf"
      ? V1_SOFT_LIMITS.maxPdfPages
      : V1_SOFT_LIMITS.maxPptxSlides;
  const unitLabel = params.format === "pdf" ? "trang PDF" : "slide PPTX";
  const reasons: string[] = [];

  if (params.unitCount > maxUnits) {
    reasons.push(
      `Tài liệu có ${params.unitCount} ${unitLabel} (vượt ngưỡng khuyến nghị V1 là ${maxUnits} ${unitLabel}).`,
    );
  }

  if (params.byteSize > V1_SOFT_LIMITS.maxFileBytes) {
    reasons.push(
      `Dung lượng tệp là ${formatByteSize(params.byteSize)} (vượt ngưỡng khuyến nghị V1 là 25 MB).`,
    );
  }

  const clampedEnd = Math.max(1, Math.min(params.unitCount || 1, maxUnits));
  return {
    exceeded: reasons.length > 0,
    reasons,
    defaultRange: [1, clampedEnd],
  };
}

export function setLastActiveDocumentId(documentId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (documentId === null) {
      window.localStorage.removeItem(LAST_ACTIVE_DOC_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LAST_ACTIVE_DOC_STORAGE_KEY, documentId);
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function getLastActiveDocumentId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(LAST_ACTIVE_DOC_STORAGE_KEY);
  } catch {
    return null;
  }
}

function stripUnitStorageKey(stored: StoredDocumentUnit): DocumentUnit {
  const { documentId: _unused, ...unit } = stored;
  void _unused;
  return unit;
}

/**
 * Atomically persists a parsed document, its original binary Blob, and its
 * normalized DocumentUnit[] after Zod v4 validation.
 */
export async function saveDocumentBundle(
  doc: AtlasDocument,
  blob: Blob,
  units: DocumentUnit[],
): Promise<void> {
  const validDoc = atlasDocumentSchema.parse(doc);
  const validUnits: StoredDocumentUnit[] = units.map((unit) => ({
    ...documentUnitSchema.parse(unit),
    documentId: validDoc.id,
  }));

  const db = getAtlasDb();
  await db.transaction(
    "rw",
    [db.documents, db.documentBlobs, db.documentUnits],
    async () => {
      await db.documents.put(validDoc);
      await db.documentBlobs.put({ documentId: validDoc.id, blob });
      await db.documentUnits.where("documentId").equals(validDoc.id).delete();
      if (validUnits.length > 0) {
        await db.documentUnits.bulkPut(validUnits);
      }
    },
  );
}

export async function listDocuments(): Promise<AtlasDocument[]> {
  const db = getAtlasDb();
  const rows = await db.documents.orderBy("updatedAt").reverse().toArray();
  return rows;
}

export async function getDocument(
  documentId: string,
): Promise<AtlasDocument | undefined> {
  const db = getAtlasDb();
  return db.documents.get(documentId);
}

export async function findDocumentByContentHash(
  contentHash: string,
): Promise<AtlasDocument | undefined> {
  const db = getAtlasDb();
  return db.documents.where("contentHash").equals(contentHash).first();
}

export async function getDocumentBlob(
  documentId: string,
): Promise<Blob | undefined> {
  const db = getAtlasDb();
  const record = await db.documentBlobs.get(documentId);
  return record?.blob;
}

export async function getDocumentUnits(
  documentId: string,
): Promise<DocumentUnit[]> {
  const db = getAtlasDb();
  const rows = await db.documentUnits
    .where("documentId")
    .equals(documentId)
    .toArray();
  rows.sort((a, b) => a.unitIndex - b.unitIndex);
  return rows.map(stripUnitStorageKey);
}

export async function getGraph(
  documentId: string,
): Promise<AtlasGraphRecord | undefined> {
  const db = getAtlasDb();
  return db.graphs.get(documentId);
}

export async function saveGraph(graph: AtlasGraphRecord): Promise<void> {
  const valid = atlasGraphRecordSchema.parse(graph);
  const db = getAtlasDb();
  await db.graphs.put(valid);
}

/**
 * Persists a v2.0 Cross-Atlas workspace document (`workspaceKind: "cross"`)
 * storing only lightweight metadata & `sourceDocumentIds` references without
 * duplicating any heavy binary PDF/PPTX blobs or parsed units.
 */
export async function saveCrossAtlasDocument(
  doc: AtlasDocument,
  graph?: AtlasGraphRecord,
): Promise<void> {
  const validDoc = atlasDocumentSchema.parse(doc);
  const validGraph = graph ? atlasGraphRecordSchema.parse(graph) : undefined;
  const db = getAtlasDb();

  if (validGraph) {
    await db.transaction("rw", [db.documents, db.graphs], async () => {
      await db.documents.put(validDoc);
      await db.graphs.put(validGraph);
    });
  } else {
    await db.documents.put(validDoc);
  }
}

/**
 * Loads a single source document's metadata, binary Blob (if any), and parsed
 * units for the Source Reader — seamlessly supporting both IndexedDB documents
 * and the built-in Instant Demo bundle.
 */
export async function loadSourceReaderBundle(
  documentId: string,
): Promise<SourceReaderBundle> {
  if (documentId === INSTANT_DEMO_DOCUMENT_ID) {
    const demo = createInstantDemoBundle();
    return {
      document: demo.document,
      blob: null,
      units: demo.units,
    };
  }

  const [document, blob, units] = await Promise.all([
    getDocument(documentId),
    getDocumentBlob(documentId),
    getDocumentUnits(documentId),
  ]);

  return {
    document: document ?? null,
    blob: blob ?? null,
    units,
  };
}

/**
 * Resolves ordered source `AtlasDocument` metadata records referenced by a
 * Cross-Atlas workspace (`sourceDocumentIds`), skipping missing/deleted IDs.
 */
export async function resolveCrossSourceDocuments(
  sourceDocumentIds: readonly string[],
): Promise<AtlasDocument[]> {
  const resolved: AtlasDocument[] = [];
  const seen = new Set<string>();

  for (const id of sourceDocumentIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (id === INSTANT_DEMO_DOCUMENT_ID) {
      resolved.push(createInstantDemoBundle().document);
      continue;
    }
    const found = await getDocument(id);
    if (found && found.workspaceKind !== "cross") {
      resolved.push(found);
    }
  }

  return resolved;
}

/**
 * Atomically persists an imported `.mindatlas.json` workspace (metadata, text/span
 * units, and full graph with positions/pins/viewport/collapsedNodeIds) without
 * requiring the original binary PDF/PPTX blob.
 */
export async function saveImportedWorkspace(
  doc: AtlasDocument,
  units: DocumentUnit[],
  graph: AtlasGraphRecord,
): Promise<void> {
  const validDoc = atlasDocumentSchema.parse(doc);
  const validUnits: StoredDocumentUnit[] = units.map((unit) => ({
    ...documentUnitSchema.parse(unit),
    documentId: validDoc.id,
  }));
  const validGraph = atlasGraphRecordSchema.parse({
    ...graph,
    documentId: validDoc.id,
  });

  const db = getAtlasDb();
  await db.transaction(
    "rw",
    [db.documents, db.documentUnits, db.graphs],
    async () => {
      await db.documents.put(validDoc);
      await db.documentUnits.where("documentId").equals(validDoc.id).delete();
      if (validUnits.length > 0) {
        await db.documentUnits.bulkPut(validUnits);
      }
      await db.graphs.put(validGraph);
    },
  );
}

export async function touchDocument(documentId: string): Promise<void> {
  const db = getAtlasDb();
  await db.documents.update(documentId, { updatedAt: Date.now() });
}

/**
 * Atomically merges updated DocumentUnit rows (e.g. post-OCR text/spans) into
 * Dexie IndexedDB and updates document metadata so page reload (F5) never
 * requires re-running OCR on the same document.
 */
export async function updateDocumentUnits(
  documentId: string,
  units: readonly DocumentUnit[],
  docPatch?: Partial<
    Pick<AtlasDocument, "language" | "isScanned" | "ocrProcessed" | "title">
  >,
): Promise<void> {
  const validUnits: StoredDocumentUnit[] = units.map((unit) => ({
    ...documentUnitSchema.parse(unit),
    documentId,
  }));

  const db = getAtlasDb();
  await db.transaction("rw", [db.documents, db.documentUnits], async () => {
    if (validUnits.length > 0) {
      await db.documentUnits.bulkPut(validUnits);
    }
    await db.documents.update(documentId, {
      ...(docPatch ?? {}),
      updatedAt: Date.now(),
    });
  });
}

export async function deleteDocument(documentId: string): Promise<void> {
  const db = getAtlasDb();
  await db.transaction(
    "rw",
    [db.documents, db.documentBlobs, db.documentUnits, db.graphs],
    async () => {
      await db.documents.delete(documentId);
      await db.documentBlobs.delete(documentId);
      await db.documentUnits.where("documentId").equals(documentId).delete();
      await db.graphs.delete(documentId);
    },
  );
}

/**
 * Restores the most recently active workspace from IndexedDB on page reload (F5).
 */
export async function loadMostRecentWorkspace(): Promise<RestoredWorkspace> {
  const documents = await listDocuments();
  if (documents.length === 0) {
    return {
      documents: [],
      activeDocument: null,
      activeBlob: null,
      units: [],
      graph: null,
    };
  }

  const lastId = getLastActiveDocumentId();
  const activeDocument =
    (lastId ? documents.find((doc) => doc.id === lastId) : undefined) ??
    documents[0];

  if (
    activeDocument.workspaceKind === "cross" &&
    activeDocument.sourceDocumentIds &&
    activeDocument.sourceDocumentIds.length > 0
  ) {
    const [crossSourceDocuments, graph] = await Promise.all([
      resolveCrossSourceDocuments(activeDocument.sourceDocumentIds),
      getGraph(activeDocument.id),
    ]);
    const initialSourceId = crossSourceDocuments[0]?.id ?? null;
    const readerBundle = initialSourceId
      ? await loadSourceReaderBundle(initialSourceId)
      : { document: null, blob: null, units: [] };

    return {
      documents,
      activeDocument,
      activeBlob: readerBundle.blob,
      units: readerBundle.units,
      graph: graph ?? null,
      crossSourceDocuments,
      activeReaderDocumentId: initialSourceId,
    };
  }

  const [activeBlob, units, graph] = await Promise.all([
    getDocumentBlob(activeDocument.id),
    getDocumentUnits(activeDocument.id),
    getGraph(activeDocument.id),
  ]);

  return {
    documents,
    activeDocument,
    activeBlob: activeBlob ?? null,
    units,
    graph: graph ?? null,
    crossSourceDocuments: [],
    activeReaderDocumentId: null,
  };
}
