import { formatUnitForPrompt } from "@/lib/ai/chunker";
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

/**
 * Builds deterministic Editorial Knowledge Studio synthesis prompts for
 * `POST /api/analyze` (`mode: "initial" | "expand"`).
 */
export function buildAnalyzePrompts(request: AnalyzeRequest): BuiltAnalyzePrompts {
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
