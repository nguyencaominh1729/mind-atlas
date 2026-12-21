import type { DocumentUnit } from "@/types/atlas";

/**
 * Thresholds for detecting scanned PDF pages lacking a usable digital text layer.
 * A page is flagged as scanned when it has not yet been OCR-processed AND its
 * normalized text length is < 25 chars with fewer than 3 span fragments.
 */
export const SCANNED_PAGE_MAX_TEXT_CHARS = 25;
export const SCANNED_PAGE_MAX_SPANS = 3;

export interface ScanDetectionResult {
  /** 1-based PDF page indices (`unit.unitIndex`) needing OCR, sorted ascending */
  scannedIndices: number[];
  /** Total number of units inspected */
  totalPages: number;
  /** True when at least half of the document's pages are detected as scanned */
  isMostlyScanned: boolean;
}

/**
 * Normalizes page plain text into compact NFC form for scan detection so
 * whitespace-only text layers or stray line breaks do not inflate character count.
 */
export function normalizeTextForScanDetection(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/**
 * Returns true if a PDF DocumentUnit lacks a usable digital text layer and has
 * not yet been OCR-processed.
 */
export function isScannedUnit(unit: DocumentUnit): boolean {
  if (unit.ocrProcessed === true) {
    return false;
  }

  const normalized = normalizeTextForScanDetection(unit.plainText);
  return (
    normalized.length < SCANNED_PAGE_MAX_TEXT_CHARS &&
    unit.spans.length < SCANNED_PAGE_MAX_SPANS
  );
}

/**
 * Scans extracted PDF DocumentUnit[] purely on the client (0 API calls) to
 * identify scanned pages eligible for explicit user-triggered Gemini Vision OCR.
 */
export function detectScannedUnits(
  units: readonly DocumentUnit[],
): ScanDetectionResult {
  const totalPages = units.length;
  if (totalPages === 0) {
    return {
      scannedIndices: [],
      totalPages: 0,
      isMostlyScanned: false,
    };
  }

  const scannedIndices: number[] = [];
  for (const unit of units) {
    if (isScannedUnit(unit)) {
      scannedIndices.push(unit.unitIndex);
    }
  }

  scannedIndices.sort((a, b) => a - b);

  return {
    scannedIndices,
    totalPages,
    isMostlyScanned: scannedIndices.length > 0 && scannedIndices.length * 2 >= totalPages,
  };
}
