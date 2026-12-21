import {
  ANALYZE_HARD_LIMITS,
  type AnalyzeUnitInput,
} from "@/lib/ai/schemas";
import {
  V1_SOFT_LIMITS,
  type DocumentFormat,
  type DocumentOutlineItem,
  type DocumentUnit,
} from "@/types/atlas";

export interface DocumentChunk {
  chunkIndex: number;
  sectionTitle: string;
  unitRange: [number, number];
  units: AnalyzeUnitInput[];
  formattedPromptBlock: string;
  charCount: number;
}

export interface ChunkDocumentOptions {
  format: DocumentFormat;
  outline?: readonly DocumentOutlineItem[];
  /** Optional inclusive 1-based page/slide range selected by the user */
  unitRange?: [number, number];
  /** Target max characters per hierarchical chunk (default 24_000) */
  maxChunkChars?: number;
  /** Target max units per chunk when grouping without outline splits */
  maxUnitsPerChunk?: number;
  /** Hard character budget across all emitted units (defaults to ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest) */
  maxTotalChars?: number;
  /** Enforce V1 soft cap (100 PDF pages / 80 PPTX slides); defaults to true */
  respectSoftCap?: boolean;
}

export interface ChunkDocumentResult {
  chunks: DocumentChunk[];
  selectedUnits: AnalyzeUnitInput[];
  appliedUnitRange: [number, number] | null;
  totalChars: number;
  truncatedBySoftCap: boolean;
  truncatedByCharBudget: boolean;
}

/**
 * Formats the canonical unit provenance marker sent to the AI prompt.
 * PDF uses `[UNIT p.14]`; PPTX uses zero-padded `[UNIT sl.08]`.
 */
export function formatUnitTag(format: DocumentFormat, unitIndex: number): string {
  if (format === "pptx") {
    return `[UNIT sl.${String(unitIndex).padStart(2, "0")}]`;
  }
  return `[UNIT p.${unitIndex}]`;
}

function normalizeCompactText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).trimEnd();
}

function unitInputCharLength(unit: AnalyzeUnitInput): number {
  return (
    unit.text.length +
    (unit.speakerNotes?.length ?? 0) +
    (unit.heading?.length ?? 0)
  );
}

/**
 * Renders one unit into the compact `[UNIT ...]` prompt block used by the
 * synthesis model, preserving exact source phrasing for verbatim grounding.
 */
export function formatUnitForPrompt(
  format: DocumentFormat,
  unit: AnalyzeUnitInput,
): string {
  const tag = formatUnitTag(format, unit.unitIndex);
  const headingLine = unit.heading ? `${tag} ${unit.heading}` : tag;
  const parts: string[] = [headingLine];

  if (unit.text.length > 0) {
    parts.push(unit.text);
  }

  if (unit.speakerNotes && unit.speakerNotes.length > 0) {
    parts.push(`Speaker Notes: ${unit.speakerNotes}`);
  }

  return parts.join("\n");
}

interface SectionGroup {
  sectionTitle: string;
  units: AnalyzeUnitInput[];
}

function groupUnitsByHierarchy(
  units: readonly AnalyzeUnitInput[],
  format: DocumentFormat,
  outline: readonly DocumentOutlineItem[] | undefined,
  maxUnitsPerChunk: number,
): SectionGroup[] {
  if (units.length === 0) return [];

  const minUnit = units[0].unitIndex;
  const maxUnit = units[units.length - 1].unitIndex;

  // Use primary outline boundaries (shallowest level present within selected range)
  const validOutline = (outline ?? [])
    .filter((item) => item.unitIndex >= minUnit && item.unitIndex <= maxUnit)
    .sort((a, b) => a.unitIndex - b.unitIndex);

  if (validOutline.length > 0) {
    const minLevel = validOutline.reduce(
      (acc, item) => Math.min(acc, item.level),
      validOutline[0].level,
    );
    const primaryBoundaries: DocumentOutlineItem[] = [];
    for (const item of validOutline) {
      if (item.level !== minLevel) continue;
      const prev = primaryBoundaries[primaryBoundaries.length - 1];
      if (prev && prev.unitIndex === item.unitIndex) continue;
      primaryBoundaries.push(item);
    }

    if (primaryBoundaries.length > 0) {
      const groups: SectionGroup[] = [];

      // Leading units before the first outline entry (e.g. cover / preface)
      const firstBoundary = primaryBoundaries[0].unitIndex;
      const prefaceUnits = units.filter((u) => u.unitIndex < firstBoundary);
      if (prefaceUnits.length > 0) {
        groups.push({
          sectionTitle: prefaceUnits[0].heading ?? "Mở đầu",
          units: prefaceUnits,
        });
      }

      for (let i = 0; i < primaryBoundaries.length; i++) {
        const startIdx = primaryBoundaries[i].unitIndex;
        const endExclusive =
          i + 1 < primaryBoundaries.length
            ? primaryBoundaries[i + 1].unitIndex
            : Number.POSITIVE_INFINITY;
        const slice = units.filter(
          (u) => u.unitIndex >= startIdx && u.unitIndex < endExclusive,
        );
        if (slice.length > 0) {
          groups.push({
            sectionTitle: primaryBoundaries[i].title,
            units: slice,
          });
        }
      }

      if (groups.length > 0) {
        return groups;
      }
    }
  }

  // Fallback when no outline exists: group contiguous slide/page windows
  const groups: SectionGroup[] = [];
  for (let i = 0; i < units.length; i += maxUnitsPerChunk) {
    const slice = units.slice(i, i + maxUnitsPerChunk);
    const startIdx = slice[0].unitIndex;
    const endIdx = slice[slice.length - 1].unitIndex;
    const labelPrefix = format === "pptx" ? "Slides" : "Pages";
    const sectionTitle =
      slice[0].heading ||
      (startIdx === endIdx
        ? `${labelPrefix} ${startIdx}`
        : `${labelPrefix} ${startIdx}–${endIdx}`);
    groups.push({ sectionTitle, units: slice });
  }
  return groups;
}

/**
 * Hierarchically packs extracted DocumentUnit[] into prompt-ready chunks while
 * respecting PDF outline / PPTX slide grouping, V1 soft caps (100 PDF pages /
 * 80 PPTX slides), optional user unitRange, and hard request character budgets.
 */
export function chunkDocumentUnits(
  rawUnits: readonly DocumentUnit[],
  options: ChunkDocumentOptions,
): ChunkDocumentResult {
  const softCap =
    options.format === "pdf"
      ? V1_SOFT_LIMITS.maxPdfPages
      : V1_SOFT_LIMITS.maxPptxSlides;
  const respectSoftCap = options.respectSoftCap ?? true;
  const maxChunkChars = Math.max(1_000, options.maxChunkChars ?? 24_000);
  const maxUnitsPerChunk = Math.max(
    1,
    options.maxUnitsPerChunk ?? (options.format === "pptx" ? 10 : 12),
  );
  const maxTotalChars = Math.max(
    1_000,
    Math.min(
      options.maxTotalChars ?? ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest,
      ANALYZE_HARD_LIMITS.maxTotalCharsPerRequest,
    ),
  );

  // 1) Sort & deduplicate by unitIndex
  const byIndex = new Map<number, DocumentUnit>();
  for (const unit of rawUnits) {
    if (!byIndex.has(unit.unitIndex)) {
      byIndex.set(unit.unitIndex, unit);
    }
  }
  let ordered = Array.from(byIndex.values()).sort(
    (a, b) => a.unitIndex - b.unitIndex,
  );

  // 2) Filter by user-selected inclusive unitRange when provided
  if (options.unitRange) {
    const [rangeStart, rangeEnd] = options.unitRange;
    ordered = ordered.filter(
      (unit) => unit.unitIndex >= rangeStart && unit.unitIndex <= rangeEnd,
    );
  }

  // 3) Enforce V1 soft cap & hard request unit cap
  const unitLimit = respectSoftCap
    ? Math.min(softCap, ANALYZE_HARD_LIMITS.maxUnitsPerRequest)
    : ANALYZE_HARD_LIMITS.maxUnitsPerRequest;

  let truncatedBySoftCap = false;
  if (ordered.length > unitLimit) {
    ordered = ordered.slice(0, unitLimit);
    truncatedBySoftCap = true;
  }

  // 4) Compact units and apply total character budget cleanly on unit boundaries
  const selectedUnits: AnalyzeUnitInput[] = [];
  let totalChars = 0;
  let truncatedByCharBudget = false;

  for (const unit of ordered) {
    const heading = unit.heading
      ? normalizeCompactText(unit.heading, 300)
      : undefined;
    const text = normalizeCompactText(
      unit.plainText,
      ANALYZE_HARD_LIMITS.maxUnitTextChars,
    );
    const speakerNotes = unit.speakerNotes
      ? normalizeCompactText(
          unit.speakerNotes,
          ANALYZE_HARD_LIMITS.maxSpeakerNotesChars,
        )
      : undefined;

    const compact: AnalyzeUnitInput = {
      unitIndex: unit.unitIndex,
      ...(heading ? { heading } : {}),
      text,
      ...(speakerNotes ? { speakerNotes } : {}),
    };

    const nextLen = unitInputCharLength(compact);

    if (totalChars + nextLen > maxTotalChars) {
      truncatedByCharBudget = true;
      // If even the very first unit exceeds the total budget, slice its text cleanly
      if (selectedUnits.length === 0) {
        const remaining = Math.max(
          200,
          maxTotalChars - (heading?.length ?? 0) - (speakerNotes?.length ?? 0),
        );
        const trimmedFirst: AnalyzeUnitInput = {
          ...compact,
          text: compact.text.slice(0, remaining).trimEnd(),
        };
        selectedUnits.push(trimmedFirst);
        totalChars += unitInputCharLength(trimmedFirst);
      }
      break;
    }

    selectedUnits.push(compact);
    totalChars += nextLen;
  }

  if (selectedUnits.length === 0) {
    return {
      chunks: [],
      selectedUnits: [],
      appliedUnitRange: null,
      totalChars: 0,
      truncatedBySoftCap,
      truncatedByCharBudget,
    };
  }

  // 5) Group hierarchically and sub-split any oversized section by maxChunkChars / maxUnitsPerChunk
  const sectionGroups = groupUnitsByHierarchy(
    selectedUnits,
    options.format,
    options.outline,
    maxUnitsPerChunk,
  );

  const chunks: DocumentChunk[] = [];

  for (const group of sectionGroups) {
    const subBatches: AnalyzeUnitInput[][] = [];
    let currentBatch: AnalyzeUnitInput[] = [];
    let currentChars = 0;

    for (const unit of group.units) {
      const formattedLen = formatUnitForPrompt(options.format, unit).length;
      const wouldExceedChars =
        currentBatch.length > 0 && currentChars + formattedLen + 2 > maxChunkChars;
      const wouldExceedUnits = currentBatch.length >= maxUnitsPerChunk;

      if (wouldExceedChars || wouldExceedUnits) {
        subBatches.push(currentBatch);
        currentBatch = [unit];
        currentChars = formattedLen;
      } else {
        currentBatch.push(unit);
        currentChars += formattedLen + (currentBatch.length > 1 ? 2 : 0);
      }
    }

    if (currentBatch.length > 0) {
      subBatches.push(currentBatch);
    }

    subBatches.forEach((batch, subIdx) => {
      const formattedPromptBlock = batch
        .map((u) => formatUnitForPrompt(options.format, u))
        .join("\n\n");
      const sectionTitle =
        subBatches.length > 1
          ? `${group.sectionTitle} (${subIdx + 1}/${subBatches.length})`
          : group.sectionTitle;

      chunks.push({
        chunkIndex: chunks.length,
        sectionTitle,
        unitRange: [batch[0].unitIndex, batch[batch.length - 1].unitIndex],
        units: batch,
        formattedPromptBlock,
        charCount: formattedPromptBlock.length,
      });
    });
  }

  const appliedUnitRange: [number, number] = [
    selectedUnits[0].unitIndex,
    selectedUnits[selectedUnits.length - 1].unitIndex,
  ];

  return {
    chunks,
    selectedUnits,
    appliedUnitRange,
    totalChars,
    truncatedBySoftCap,
    truncatedByCharBudget,
  };
}
