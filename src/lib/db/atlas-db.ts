import Dexie, { type Table } from "dexie";
import type {
  AtlasDocument,
  AtlasGraphRecord,
  DocumentUnit,
} from "@/types/atlas";

export interface DocumentBlobRecord {
  documentId: string;
  blob: Blob;
}

export interface StoredDocumentUnit extends DocumentUnit {
  documentId: string;
}

export const ATLAS_DB_NAME = "MindAtlasDB";

/**
 * Local-first IndexedDB storage layout locked in docs/SPEC.md Section 6.4.
 */
export class MindAtlasDatabase extends Dexie {
  documents!: Table<AtlasDocument, string>;
  documentBlobs!: Table<DocumentBlobRecord, string>;
  documentUnits!: Table<StoredDocumentUnit, [string, number]>;
  graphs!: Table<AtlasGraphRecord, string>;

  constructor() {
    super(ATLAS_DB_NAME);
    this.version(1).stores({
      documents: "id, contentHash, updatedAt",
      documentBlobs: "documentId",
      documentUnits: "[documentId+unitIndex], documentId",
      graphs: "documentId, updatedAt",
    });
  }
}

let dbInstance: MindAtlasDatabase | null = null;

/**
 * Lazily returns the browser IndexedDB singleton without eagerly opening
 * IndexedDB during SSR/Node module evaluation.
 */
export function getAtlasDb(): MindAtlasDatabase {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is only available in browser contexts.");
  }
  if (!dbInstance) {
    dbInstance = new MindAtlasDatabase();
  }
  return dbInstance;
}
