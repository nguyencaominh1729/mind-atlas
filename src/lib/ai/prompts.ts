import { formatUnitForPrompt, formatUnitTag } from "@/lib/ai/chunker";
import type { AnalyzeRequest } from "@/lib/ai/schemas";

function resolveLanguageDirective(request: AnalyzeRequest): string {
  if (request.language === "vi") {
    return "Write all node titles, summaries, keyPoints, edge labels, and critical questions in natural, precise Vietnamese (Tiếng Việt). Set documentLanguage to 'vi'.";
  }
  if (request.language === "en") {
    return "Write all node titles, summaries, keyPoints, edge labels, and critical questions in concise academic English. Set documentLanguage to 'en'.";
  }
  const detected = request.detectedLanguage?.trim();
  if (detected) {
    return `Match the source document's primary language (detected: '${detected}'). Set documentLanguage to '${detected}'.`;
  }
  return "Match the source document's primary language automatically and set documentLanguage to its ISO-639-1 code (e.g. 'vi' or 'en').";
}

export interface BuiltAnalyzePrompts {
  system: string;
  prompt: string;
}

function buildCrossAnalyzePrompts(request: AnalyzeRequest): BuiltAnalyzePrompts {
  const languageDirective = resolveLanguageDirective(request);
  const sources = request.crossSources ?? [];
  const docKeyList = sources.map((s) => s.docKey).join(", ");

  const system = [
    "You are MindAtlas, an Editorial Knowledge Studio synthesizer specializing in Multi-Document Cross-Atlas comparison and synthesis.",
    languageDirective,
    `CRITICAL CROSS-DOCUMENT GROUNDING RULE: You are synthesizing ${sources.length} separate source documents identified as ${docKeyList}. Every non-root node grounded in a document MUST set \`sourceDocKey\` to the exact document key (${docKeyList}), \`unitIndex\` to that document's 1-based page/slide number, and \`verbatimQuote\` to an exact, unmodified 8–28 word substring copied verbatim from that document's [${docKeyList.split(", ")[0]} · UNIT ...] text in its original language (never translate or paraphrase \`verbatimQuote\`, because the client aligns it against each document's local 0..1 bounding boxes). Use \`sourceDocKey: "CROSS"\` and \`verbatimQuote: ""\` ONLY for the unified root synthesis node.`,
    "CROSS-ATLAS OUTPUT & COMPARISON RULES:",
    "- Emit a flat, non-recursive array of `nodes` and directed `edges`.",
    "- Order `nodes` progressively from high-level to granular for smooth streaming: root -> shared thematic sections -> document-grounded concepts & evidence -> analytical cross-document questions.",
    "- Use stable snake_case IDs (`root_0`, `sec_1`, `con_d1_1`, `ev_d2_1`, `q_1`).",
    "- Organize sections around shared themes across documents (not isolated silos), and ensure EVERY provided source document has balanced `concept` and `evidence` coverage.",
    "- Every non-root node must set `parentId` to an existing parent node ID and be connected via a `hierarchy` edge.",
    "- MANDATORY CROSS-DOCUMENT EDGES: Actively create non-hierarchical edges connecting nodes from DIFFERENT documents (`sourceDocKey` A -> `sourceDocKey` B):",
    "  * Use `supports` when two documents corroborate or reinforce the same claim, finding, or metric (add a short 1–3 word `label`, e.g., 'củng cố', 'đồng thuận', 'corroborates').",
    "  * Use `contrasts` when two documents contain conflicting metrics, opposing conclusions, tension, or different focus/methodology (add a short 1–3 word `label`, e.g., 'mâu thuẫn', 'khác trọng tâm', 'contrasts').",
    "  * Use `references` when one document defines, extends, or contextualizes a concept introduced in another document.",
    "- Keep titles scannable (4–12 words), summaries dense (1–3 sentences), and keyPoints concrete (2–4 items).",
  ].join("\n");

  const indexLines = sources.map((src) => {
    const unitLabel = src.format === "pptx" ? "slides" : "pages";
    return `- ${src.docKey}: "${src.title}" (${src.format.toUpperCase()}, ${src.units.length} ${unitLabel})`;
  });

  const sourceBlocks = sources.map((src) => {
    const unitLabel = src.format === "pptx" ? "slide" : "page";
    const outlineLines =
      src.outline.length > 0
        ? [
            `Outline (${src.docKey}):`,
            ...src.outline
              .slice(0, 25)
              .map(
                (item) =>
                  `${"  ".repeat(Math.min(item.level, 3))}- ${item.title} (${unitLabel} ${item.unitIndex})`,
              ),
          ].join("\n")
        : "";

    const formattedUnits = src.units
      .map((unit) => {
        const tag = formatUnitTag(src.format, unit.unitIndex);
        const prefixedTag = tag.replace("[UNIT ", `[${src.docKey} · UNIT `);
        const headingLine = unit.heading ? `${prefixedTag} ${unit.heading}` : prefixedTag;
        const parts: string[] = [headingLine];
        if (unit.text.length > 0) parts.push(unit.text);
        if (unit.speakerNotes && unit.speakerNotes.length > 0) {
          parts.push(`Speaker Notes: ${unit.speakerNotes}`);
        }
        return parts.join("\n");
      })
      .join("\n\n");

    return [
      `=== SOURCE ${src.docKey}: "${src.title}" (${src.format.toUpperCase()}) ===`,
      ...(outlineLines ? [outlineLines, ""] : []),
      formattedUnits,
    ].join("\n");
  });

  const prompt = [
    `MODE: MULTI-DOCUMENT CROSS-ATLAS SYNTHESIS & COMPARISON for workspace "${request.documentTitle}" across ${sources.length} documents.`,
    "",
    "Source Documents Index:",
    ...indexLines,
    "",
    "Source Units (each block tagged with [DOC_k · UNIT ...]):",
    sourceBlocks.join("\n\n"),
  ].join("\n");

  return { system, prompt };
}

/**
 * Builds deterministic Editorial Knowledge Studio synthesis prompts for
 * `POST /api/analyze` (`mode: "initial" | "expand" | "cross"`).
 */
export function buildAnalyzePrompts(request: AnalyzeRequest): BuiltAnalyzePrompts {
  if (request.mode === "cross" && request.crossSources && request.crossSources.length >= 2) {
    return buildCrossAnalyzePrompts(request);
  }

  const languageDirective = resolveLanguageDirective(request);
  const unitLabel = request.format === "pptx" ? "slide" : "page";

  const system = [
    "You are MindAtlas, an Editorial Knowledge Studio synthesizer that turns long-form PDF and PPTX documents into a structured, verifiable Knowledge Atlas.",
    languageDirective,
    "CRITICAL GROUNDING RULE: Every node's `verbatimQuote` MUST be an exact, unmodified 8–28 word substring copied verbatim from the cited [UNIT ...] source text in the original source language (never translate or paraphrase `verbatimQuote`, because the client aligns it against local 0..1 bounding boxes).",
    "OUTPUT STRUCTURE RULES:",
    "- Emit a flat, non-recursive array of `nodes` and directed `edges`.",
    "- Order `nodes` progressively from high-level to granular so streaming UX renders smoothly: root -> sections -> concepts -> evidence -> questions.",
    "- Use stable snake_case IDs (`root_0`, `sec_1`, `con_1_1`, `ev_1_1`, `q_1`).",
    "- Every non-root node must set `parentId` to an existing parent node ID and be connected via a `hierarchy` edge.",
    "- Include cross-links (`supports`, `contrasts`, `references`) between concepts and evidence where meaningful.",
    "- Keep titles scannable (4–12 words), summaries dense (1–3 sentences), and keyPoints concrete (2–4 items).",
    "- Include all 5 semantic kinds when supported by the source: 1 `root`, 2–5 `section`, 3–8 `concept`, 3–8 `evidence` (concrete quotes/metrics), and 1–3 `question` (sharp analytical or methodological questions).",
  ].join("\n");

  const outlineBlock =
    request.outline.length > 0
      ? [
          "Document Outline:",
          ...request.outline
            .slice(0, 60)
            .map(
              (item) =>
                `${"  ".repeat(Math.min(item.level, 3))}- ${item.title} (${unitLabel} ${item.unitIndex})`,
            ),
        ].join("\n")
      : "Document Outline: (none extracted — infer clean sections from unit headings and topic shifts)";

  const unitsBlock = request.units
    .map((unit) => formatUnitForPrompt(request.format, unit))
    .join("\n\n");

  const modeInstruction =
    request.mode === "expand" && request.focusNode
      ? [
          `MODE: DEEP DRILLDOWN EXPANSION for focus node "${request.focusNode.title}" (id: ${request.focusNode.nodeId}, ${unitLabel}s ${request.focusNode.unitRange[0]}–${request.focusNode.unitRange[1]}).`,
          `Existing focus summary: ${request.focusNode.summary}`,
          "Generate 4–8 deeper child `concept`, `evidence`, and `question` nodes rooted under this focus node's ID, citing exact verbatim quotes from the provided units.",
        ].join("\n")
      : `MODE: INITIAL FULL-DOCUMENT ATLAS SYNTHESIS for "${request.documentTitle}" (${request.format.toUpperCase()}, ${request.units.length} ${unitLabel}s).`;

  const prompt = [
    modeInstruction,
    "",
    outlineBlock,
    "",
    "Source Units:",
    unitsBlock,
  ].join("\n");

  return { system, prompt };
}
