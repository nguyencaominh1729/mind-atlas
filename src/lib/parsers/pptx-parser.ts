import JSZip from "jszip";
import {
  buildUnitPlainTextAndSpans,
  composeGroupTransform,
  detectDocumentLanguage,
  emuRectToNormalizedRect,
  IDENTITY_GROUP_TRANSFORM,
  normalizeRect,
  type GroupTransform,
  type PositionedTextFragment,
} from "@/lib/parsers/geometry";
import {
  findChild,
  findChildren,
  findDescendants,
  getAttr,
  parseXml,
  type XmlElement,
  type XmlParserFn,
} from "@/lib/parsers/xml-lite";
import type {
  DocumentOutlineItem,
  DocumentUnit,
  NormalizedRect,
  ParsedDocumentResult,
  ParserOptions,
  SlideMediaPlacement,
} from "@/types/atlas";

const DEFAULT_SLIDE_CX = 12_192_000; // 16:9 widescreen (13.333 in)
const DEFAULT_SLIDE_CY = 6_858_000; // 7.5 in

export interface PptxParserOptions extends ParserOptions {
  /** Optional injectable XML parser (defaults to pure-TS parseXml). */
  xmlParser?: XmlParserFn;
}

export interface PptxMetadata {
  slideCount: number;
  aspectRatio: number;
  slideCx: number;
  slideCy: number;
}

export interface PptxMediaSession {
  getUrl: (mediaPath: string) => Promise<string | null>;
  dispose: () => void;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("PPTX parsing was aborted", "AbortError");
  }
  const err = new Error("PPTX parsing was aborted");
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function parseIntOrZero(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Resolves an OOXML relationship Target relative to a base ZIP path
 * (e.g. base="ppt/slides/slide2.xml", target="../media/image1.png" -> "ppt/media/image1.png").
 */
function resolveZipPath(baseFile: string, target: string): string {
  const cleanedTarget = target.replace(/\\/g, "/");
  if (cleanedTarget.startsWith("/")) {
    return cleanedTarget.replace(/^\/+/, "");
  }

  const baseDirParts = baseFile.split("/").slice(0, -1);
  const targetParts = cleanedTarget.split("/");
  const stack = [...baseDirParts];

  for (const part of targetParts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  return stack.join("/");
}

function buildRelsPath(partPath: string): string {
  const slashIdx = partPath.lastIndexOf("/");
  if (slashIdx < 0) return `_rels/${partPath}.rels`;
  const dir = partPath.slice(0, slashIdx);
  const file = partPath.slice(slashIdx + 1);
  return `${dir}/_rels/${file}.rels`;
}

interface RelationshipEntry {
  id: string;
  type: string;
  target: string;
}

async function readRelsMap(
  zip: JSZip,
  partPath: string,
  xmlParser: XmlParserFn,
): Promise<Map<string, RelationshipEntry>> {
  const relsPath = buildRelsPath(partPath);
  const entry = zip.file(relsPath);
  const map = new Map<string, RelationshipEntry>();
  if (!entry) return map;

  const xml = await entry.async("string");
  const root = xmlParser(xml);
  if (!root) return map;

  for (const rel of findDescendants(root, "Relationship")) {
    const id = getAttr(rel, "Id");
    const target = getAttr(rel, "Target");
    const type = getAttr(rel, "Type") ?? "";
    if (id && target) {
      map.set(id, { id, type, target });
    }
  }
  return map;
}

interface PresentationDescriptor {
  slideCx: number;
  slideCy: number;
  aspectRatio: number;
  slidePaths: string[];
}

async function readPresentationDescriptor(
  zip: JSZip,
  xmlParser: XmlParserFn,
): Promise<PresentationDescriptor> {
  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) {
    throw new Error("Invalid PPTX archive: missing ppt/presentation.xml");
  }

  const presXml = await presFile.async("string");
  const presRoot = xmlParser(presXml);
  if (!presRoot) {
    throw new Error("Invalid PPTX archive: failed to parse ppt/presentation.xml");
  }

  const sldSz = findDescendants(presRoot, "sldSz")[0];
  const slideCx = parseIntOrZero(getAttr(sldSz, "cx")) || DEFAULT_SLIDE_CX;
  const slideCy = parseIntOrZero(getAttr(sldSz, "cy")) || DEFAULT_SLIDE_CY;
  const aspectRatio = slideCy > 0 ? slideCx / slideCy : 16 / 9;

  const rels = await readRelsMap(zip, "ppt/presentation.xml", xmlParser);
  const slidePaths: string[] = [];

  for (const sldId of findDescendants(presRoot, "sldId")) {
    const rId = getAttr(sldId, "r:id") ?? getAttr(sldId, "id");
    // Note: <p:sldId id="256" r:id="rId1"/> has numeric "id" and relationship "r:id".
    const relKey = sldId.attrs["r:id"] ?? (rId && rels.has(rId) ? rId : undefined);
    if (!relKey) continue;
    const rel = rels.get(relKey);
    if (!rel) continue;
    slidePaths.push(resolveZipPath("ppt/presentation.xml", rel.target));
  }

  // Fallback if sldIdLst is absent: collect ppt/slides/slideN.xml numerically
  if (slidePaths.length === 0) {
    const fallbackSlides = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
        const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
        return na - nb;
      });
    slidePaths.push(...fallbackSlides);
  }

  return { slideCx, slideCy, aspectRatio, slidePaths };
}

function extractParagraphLines(txBody: XmlElement | undefined): string[] {
  if (!txBody) return [];
  const paragraphs = findChildren(txBody, "p");
  const lines: string[] = [];

  for (const p of paragraphs) {
    let buffer = "";
    for (const child of p.children) {
      if (child.localName === "r" || child.localName === "fld") {
        const t = findChild(child, "t");
        if (t && t.text.length > 0) {
          buffer += t.text;
        }
      } else if (child.localName === "br") {
        buffer += "\n";
      } else if (child.localName === "t") {
        buffer += child.text;
      }
    }
    const subLines = buffer
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line.length > 0);
    lines.push(...subLines);
  }

  return lines;
}

function readXfrmRect(
  xfrm: XmlElement | undefined,
  slideCx: number,
  slideCy: number,
  groupTransform: GroupTransform,
): NormalizedRect | null {
  if (!xfrm) return null;
  const off = findChild(xfrm, "off");
  const ext = findChild(xfrm, "ext");
  if (!off || !ext) return null;

  const offX = parseIntOrZero(getAttr(off, "x"));
  const offY = parseIntOrZero(getAttr(off, "y"));
  const extCx = parseIntOrZero(getAttr(ext, "cx"));
  const extCy = parseIntOrZero(getAttr(ext, "cy"));
  if (extCx <= 0 || extCy <= 0) return null;

  return emuRectToNormalizedRect(
    offX,
    offY,
    extCx,
    extCy,
    slideCx,
    slideCy,
    groupTransform,
  );
}

function distributeLinesInRect(
  lines: readonly string[],
  box: NormalizedRect,
): PositionedTextFragment[] {
  if (lines.length === 0) return [];
  if (lines.length === 1) {
    return [{ text: lines[0], rect: box }];
  }

  const slotHeight = box.h / lines.length;
  return lines.map((line, index) => ({
    text: line,
    rect: normalizeRect({
      x: box.x,
      y: box.y + index * slotHeight,
      w: box.w,
      h: Math.max(0.012, slotHeight * 0.92),
    }),
  }));
}

interface SlideExtractionContext {
  slidePath: string;
  slideCx: number;
  slideCy: number;
  rels: Map<string, RelationshipEntry>;
  fragments: PositionedTextFragment[];
  media: SlideMediaPlacement[];
  titleParts: string[];
}

function walkShapeTree(
  container: XmlElement,
  groupTransform: GroupTransform,
  ctx: SlideExtractionContext,
): void {
  for (const child of container.children) {
    switch (child.localName) {
      case "sp": {
        const nvSpPr = findChild(child, "nvSpPr");
        const nvPr = findChild(nvSpPr, "nvPr");
        const ph = findChild(nvPr, "ph");
        const phType = getAttr(ph, "type");

        // Skip slide-number footer placeholders to reduce noise
        if (phType === "sldNum") break;

        const txBody = findChild(child, "txBody");
        const lines = extractParagraphLines(txBody);
        if (lines.length === 0) break;

        const isTitle = phType === "title" || phType === "ctrTitle";
        if (isTitle) {
          ctx.titleParts.push(...lines);
        }

        const spPr = findChild(child, "spPr");
        const xfrm = findChild(spPr, "xfrm");
        const box =
          readXfrmRect(xfrm, ctx.slideCx, ctx.slideCy, groupTransform) ??
          normalizeRect(
            isTitle
              ? { x: 0.06, y: 0.05, w: 0.88, h: 0.14 }
              : { x: 0.06, y: 0.22, w: 0.88, h: 0.68 },
          );

        ctx.fragments.push(...distributeLinesInRect(lines, box));
        break;
      }

      case "grpSp": {
        const grpSpPr = findChild(child, "grpSpPr");
        const xfrm = findChild(grpSpPr, "xfrm");
        let nextTransform = groupTransform;

        if (xfrm) {
          const off = findChild(xfrm, "off");
          const ext = findChild(xfrm, "ext");
          const chOff = findChild(xfrm, "chOff");
          const chExt = findChild(xfrm, "chExt");
          if (off && ext) {
            nextTransform = composeGroupTransform(groupTransform, {
              offX: parseIntOrZero(getAttr(off, "x")),
              offY: parseIntOrZero(getAttr(off, "y")),
              extCx: parseIntOrZero(getAttr(ext, "cx")),
              extCy: parseIntOrZero(getAttr(ext, "cy")),
              chOffX: parseIntOrZero(getAttr(chOff, "x")),
              chOffY: parseIntOrZero(getAttr(chOff, "y")),
              chExtCx:
                parseIntOrZero(getAttr(chExt, "cx")) ||
                parseIntOrZero(getAttr(ext, "cx")),
              chExtCy:
                parseIntOrZero(getAttr(chExt, "cy")) ||
                parseIntOrZero(getAttr(ext, "cy")),
            });
          }
        }

        walkShapeTree(child, nextTransform, ctx);
        break;
      }

      case "graphicFrame": {
        const xfrm = findChild(child, "xfrm");
        const frameRect =
          readXfrmRect(xfrm, ctx.slideCx, ctx.slideCy, groupTransform) ??
          normalizeRect({ x: 0.08, y: 0.22, w: 0.84, h: 0.6 });

        const tables = findDescendants(child, "tbl");
        for (const tbl of tables) {
          const rows = findChildren(tbl, "tr");
          if (rows.length === 0) continue;
          const rowHeight = frameRect.h / rows.length;

          rows.forEach((row, rowIdx) => {
            const cells = findChildren(row, "tc");
            if (cells.length === 0) return;
            const cellWidth = frameRect.w / cells.length;

            cells.forEach((cell, colIdx) => {
              const txBody = findChild(cell, "txBody");
              const lines = extractParagraphLines(txBody);
              if (lines.length === 0) return;

              const cellRect = normalizeRect({
                x: frameRect.x + colIdx * cellWidth,
                y: frameRect.y + rowIdx * rowHeight,
                w: cellWidth,
                h: rowHeight,
              });
              ctx.fragments.push(...distributeLinesInRect(lines, cellRect));
            });
          });
        }
        break;
      }

      case "pic": {
        const blipFill = findChild(child, "blipFill");
        const blip = findDescendants(blipFill, "blip")[0];
        const rEmbed = blip?.attrs["r:embed"] ?? getAttr(blip, "embed");
        if (!rEmbed) break;

        const rel = ctx.rels.get(rEmbed);
        if (!rel) break;

        const mediaPath = resolveZipPath(ctx.slidePath, rel.target);
        const spPr = findChild(child, "spPr");
        const xfrm = findChild(spPr, "xfrm");
        const rect =
          readXfrmRect(xfrm, ctx.slideCx, ctx.slideCy, groupTransform) ??
          normalizeRect({ x: 0.1, y: 0.2, w: 0.8, h: 0.6 });

        const nvPicPr = findChild(child, "nvPicPr");
        const cNvPr = findChild(nvPicPr, "cNvPr");
        const alt =
          getAttr(cNvPr, "descr") || getAttr(cNvPr, "title") || getAttr(cNvPr, "name");

        ctx.media.push({
          path: mediaPath,
          rect,
          alt: alt && alt.trim().length > 0 ? alt.trim() : undefined,
        });
        break;
      }

      case "AlternateContent": {
        const choice = findChild(child, "Choice");
        const fallback = findChild(child, "Fallback");
        if (choice) {
          walkShapeTree(choice, groupTransform, ctx);
        } else if (fallback) {
          walkShapeTree(fallback, groupTransform, ctx);
        }
        break;
      }

      default:
        break;
    }
  }
}

async function extractSpeakerNotes(
  zip: JSZip,
  slidePath: string,
  rels: Map<string, RelationshipEntry>,
  xmlParser: XmlParserFn,
): Promise<string | undefined> {
  let notesTarget: string | null = null;
  for (const rel of rels.values()) {
    if (rel.type.toLowerCase().includes("notesslide")) {
      notesTarget = rel.target;
      break;
    }
  }
  if (!notesTarget) return undefined;

  const notesPath = resolveZipPath(slidePath, notesTarget);
  const notesFile = zip.file(notesPath);
  if (!notesFile) return undefined;

  const xml = await notesFile.async("string");
  const root = xmlParser(xml);
  if (!root) return undefined;

  const noteLines: string[] = [];
  for (const sp of findDescendants(root, "sp")) {
    const nvSpPr = findChild(sp, "nvSpPr");
    const nvPr = findChild(nvSpPr, "nvPr");
    const ph = findChild(nvPr, "ph");
    const phType = getAttr(ph, "type");
    if (phType === "sldNum" || phType === "sldImg" || phType === "hdr" || phType === "ftr") {
      continue;
    }
    const txBody = findChild(sp, "txBody");
    noteLines.push(...extractParagraphLines(txBody));
  }

  const joined = noteLines.join("\n").trim();
  return joined.length > 0 ? joined : undefined;
}

/**
 * Quickly inspects a PPTX binary to obtain slide count and aspect ratio for
 * V1 soft-limit checks before running full slide extraction.
 */
export async function inspectPptxMetadata(
  data: ArrayBuffer | Uint8Array,
  xmlParser: XmlParserFn = parseXml,
): Promise<PptxMetadata> {
  const zip = await JSZip.loadAsync(data);
  const descriptor = await readPresentationDescriptor(zip, xmlParser);
  return {
    slideCount: descriptor.slidePaths.length,
    aspectRatio: descriptor.aspectRatio,
    slideCx: descriptor.slideCx,
    slideCy: descriptor.slideCy,
  };
}

/**
 * Parses a .pptx file 100% client-side (also runnable in Node/Vitest) into
 * DocumentUnit[] with normalized 0..1 span geometries, embedded media refs,
 * speaker notes, and slide outline.
 */
export async function parsePptxDocument(
  data: ArrayBuffer | Uint8Array,
  options?: PptxParserOptions,
): Promise<ParsedDocumentResult> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const xmlParser = options?.xmlParser ?? parseXml;

  throwIfAborted(signal);
  onProgress?.({ current: 0, total: 1, phase: "Opening PPTX archive" });

  const zip = await JSZip.loadAsync(data);
  throwIfAborted(signal);

  const descriptor = await readPresentationDescriptor(zip, xmlParser);
  const totalUnitCount = descriptor.slidePaths.length;

  if (totalUnitCount === 0) {
    return {
      units: [],
      outline: [],
      totalUnitCount: 0,
      language: "en",
    };
  }

  const startSlide = options?.unitRange
    ? Math.max(1, Math.min(totalUnitCount, options.unitRange[0]))
    : 1;
  const endSlide = options?.unitRange
    ? Math.max(startSlide, Math.min(totalUnitCount, options.unitRange[1]))
    : totalUnitCount;

  const targetCount = endSlide - startSlide + 1;
  const units: DocumentUnit[] = [];
  const outline: DocumentOutlineItem[] = [];
  const sampleChunks: string[] = [];

  for (let slideNum = startSlide; slideNum <= endSlide; slideNum++) {
    throwIfAborted(signal);

    const slidePath = descriptor.slidePaths[slideNum - 1];
    const slideFile = zip.file(slidePath);
    const processed = slideNum - startSlide + 1;

    if (!slideFile) {
      onProgress?.({
        current: processed,
        total: targetCount,
        phase: `Slide ${slideNum} missing in archive`,
      });
      continue;
    }

    const [slideXml, rels] = await Promise.all([
      slideFile.async("string"),
      readRelsMap(zip, slidePath, xmlParser),
    ]);

    throwIfAborted(signal);

    const slideRoot = xmlParser(slideXml);
    const cSld = findChild(slideRoot, "cSld");
    const spTree = findChild(cSld, "spTree");

    const ctx: SlideExtractionContext = {
      slidePath,
      slideCx: descriptor.slideCx,
      slideCy: descriptor.slideCy,
      rels,
      fragments: [],
      media: [],
      titleParts: [],
    };

    if (spTree) {
      walkShapeTree(spTree, IDENTITY_GROUP_TRANSFORM, ctx);
    }

    // Order fragments cleanly top-to-bottom then left-to-right for natural slide reading
    ctx.fragments.sort((a, b) => {
      if (Math.abs(a.rect.y - b.rect.y) > 0.025) return a.rect.y - b.rect.y;
      return a.rect.x - b.rect.x;
    });

    const { plainText, spans } = buildUnitPlainTextAndSpans(ctx.fragments);
    const speakerNotes = await extractSpeakerNotes(zip, slidePath, rels, xmlParser);
    const heading =
      ctx.titleParts.join(" ").trim() ||
      (ctx.fragments[0]?.text.slice(0, 96).trim() || undefined);

    if (heading) {
      outline.push({
        title: heading,
        unitIndex: slideNum,
        level: 0,
      });
    }

    if (sampleChunks.length < 10 && plainText.length > 0) {
      sampleChunks.push(plainText.slice(0, 600));
    }

    units.push({
      unitIndex: slideNum,
      aspectRatio: descriptor.aspectRatio,
      heading,
      plainText,
      speakerNotes,
      spans,
      media: ctx.media.length > 0 ? ctx.media : undefined,
    });

    onProgress?.({
      current: processed,
      total: targetCount,
      phase: `Parsed slide ${slideNum} of ${endSlide}`,
    });

    // Yield periodically to keep browser UI responsive on large decks
    if (processed % 3 === 0) {
      await yieldToEventLoop();
    }
  }

  throwIfAborted(signal);

  return {
    units,
    outline,
    totalUnitCount,
    language: detectDocumentLanguage(sampleChunks.join("\n")),
  };
}

function guessImageMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "application/octet-stream";
}

/**
 * Browser-safe helper that extracts embedded ppt/media/* blobs lazily into
 * cached Object URLs and guarantees clean URL.revokeObjectURL cleanup on dispose().
 */
export function createPptxMediaSession(blob: Blob): PptxMediaSession {
  let zipPromise: Promise<JSZip> | null = null;
  const cache = new Map<string, string>();
  let disposed = false;

  const ensureZip = (): Promise<JSZip> => {
    if (!zipPromise) {
      zipPromise = blob.arrayBuffer().then((buf) => JSZip.loadAsync(buf));
    }
    return zipPromise;
  };

  return {
    async getUrl(mediaPath: string): Promise<string | null> {
      if (disposed || typeof URL === "undefined") return null;
      const existing = cache.get(mediaPath);
      if (existing) return existing;

      const zip = await ensureZip();
      if (disposed) return null;

      const file = zip.file(mediaPath);
      if (!file) return null;

      const bytes = await file.async("uint8array");
      if (disposed) return null;

      const safeBuffer = new Uint8Array(bytes.byteLength);
      safeBuffer.set(bytes);
      const imageBlob = new Blob([safeBuffer], {
        type: guessImageMimeType(mediaPath),
      });
      const objectUrl = URL.createObjectURL(imageBlob);
      cache.set(mediaPath, objectUrl);
      return objectUrl;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (typeof URL !== "undefined") {
        for (const url of cache.values()) {
          URL.revokeObjectURL(url);
        }
      }
      cache.clear();
      zipPromise = null;
    },
  };
}
