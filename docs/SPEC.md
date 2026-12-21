# Spec: MindAtlas — V1

> **Status:** Locked V1 Specification (Ready for Stage 1 Implementation)  
> **Visual Design System:** [docs/DESIGN.md](./DESIGN.md) (*Editorial Knowledge Studio*)  
> **Deployment Target:** Vercel (Next.js App Router) + Local Windows/macOS/Linux development

---

## 1. Objective

**MindAtlas** is a browser-first knowledge studio that transforms long-form **PDF** and **PPTX** documents (lecture decks, research papers, technical specs, reports of 20–300+ pages) into an interactive **Infinite Knowledge Canvas** tightly synchronized with a live **Source Reader**.

### Why It Exists
Long documents are linear, forcing readers to lose global structural context while reading granular details—and lose source verification when summarizing with chat-style LLMs. MindAtlas solves both by:
1. Extracting structured text, page/slide geometry, and normalized bounding boxes **100% client-side** (zero raw file upload to serverless functions, zero SSR crashes, instant local privacy).
2. Streaming a typed knowledge graph (Chapters → Concepts → Verbatim Evidence → Open Questions) using Gemini structured outputs.
3. Rendering the graph on an infinite spatial canvas with **3-tier Semantic Zoom (Macro / Meso / Micro)** and **bidirectional Source Anchor linking** (every node links to exact normalized `0..1` bounding boxes on its source page or slide).

### Explicit Assumptions (Locked for V1)
1. **Local-First Persistence:** V1 stores documents (raw `Blob` + parsed units + generated atlas graphs) locally in the user's browser via **IndexedDB (`dexie`)**—no backend database or authentication in V1.
2. **Digital-Text PDFs & Standard OOXML `.pptx`:** V1 targets selectable-text PDFs and `.pptx` files (scanned image-only PDFs needing OCR are deferred to V2), with V1 soft limits of **100 PDF pages / 80 PPTX slides / 25 MB**.
3. **Desktop-First Studio Viewport & Instant Demo:** Optimized for `>= 1024px` split-pane study workflows; on initial load, MindAtlas opens an **Instant Demo** from pre-computed JSON (**0 AI API calls**, zero key required).
4. **BYOK-First AI Execution on Vercel Route Handlers:** Only compact extracted text chunks (never binary files) are sent via `POST /api/analyze`, keeping payloads strictly validated by Zod and well below Vercel's 4.5 MB body limit.

---

## 2. Capability Map

MindAtlas decomposes into four cleanly bounded modules with strictly acyclic dependencies:

| Module ID | Responsibility | Depends On |
| :--- | :--- | :--- |
| `atlas-core` | Canonical TypeScript types, Zod v4 schemas, `SourceAnchor` `0..1` geometry math, Zustand state slices, Dexie IndexedDB repository | — |
| `document-ingestion` | 100% client-side PDF (`pdfjs-dist`) & PPTX (`jszip` + OOXML) parsers, normalized bbox extraction, split Source Reader UI | `atlas-core` |
| `atlas-synthesis` | Hierarchical document chunking, `POST /api/analyze` (NDJSON streaming via `ai@7` + `@ai-sdk/google@4`), BYOK header auth, client NDJSON delta merger | `atlas-core` |
| `knowledge-canvas` | `@xyflow/react@13` infinite canvas, `elkjs` auto-layout engine, 3-tier Semantic Zoom (`useViewportStore`), bidirectional anchor jump & studio shell | `atlas-core`, `document-ingestion`, `atlas-synthesis` |

**Build Order:** `atlas-core` → (`document-ingestion` ∥ `atlas-synthesis`) → `knowledge-canvas`

---

## 3. Tech Stack & Verified API Contracts

All library APIs below were verified against **Context7 MCP** and the exact installed `.d.ts` declarations in `node_modules/`.

| Package | Installed Version | Role |
| :--- | :--- | :--- |
| `next` / `react` | `16.5.3` / `19.3.1` | App Router (`src/`), Turbopack, Route Handlers, `next/font/google` |
| `tailwindcss` | `4.3.3` | Styling (`@tailwindcss/turbopack` + `@theme inline` tokens) |
| `pdfjs-dist` | `6.5.438` | Client-side PDF parsing, canvas rendering, `TextItem` geometry extraction |
| `jszip` | `3.10.2` | Client-side `.pptx` ZIP archive decompression for OOXML parsing |
| `@xyflow/react` | `13.1.0` | Infinite spatial graph canvas, custom nodes/edges, viewport store |
| `elkjs` | `0.12.2` | Deterministic hierarchical/layered graph layout |
| `zustand` | `5.1.0` | Reactive client studio state (active document, graph, selection, anchor pulse) |
| `dexie` | `4.4.7` | IndexedDB persistence for binary `Blob`s, parsed pages/slides, and atlas graphs |
| `zod` | `4.6.7` | Runtime validation for AI structured outputs, API payloads, and import/export |
| `ai` | `7.1.16` | Structured output streaming (`streamText` + `Output.object`) |
| `@ai-sdk/google` | `4.0.147` | Gemini model provider (`createGoogle`, `google`, `GoogleLanguageModelOptions`) |
| `react-resizable-panels` | `4.27.6` | Resizable split-pane studio shell (`Group`, `Panel`, `Separator`) |
| `framer-motion` | `15.0.3` | Subtle editorial transitions (`MotionConfig reducedMotion="user"`) |
| `lucide-react` | `1.94.0` | Crisp 1.5px stroke iconography |
| `vitest` | `5.1.2` | TypeScript unit & contract test runner |

### Critical Verified API Notes (Version-Specific Breaking Changes)

1. **`pdfjs-dist@6.5.438` (Client-Only + Render API):**
   - Load strictly via dynamic import in browser code (`const pdfjs = await import("pdfjs-dist")`).
   - Always configure `pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"` **before** calling `pdfjs.getDocument(...)`.
   - `page.render({ canvas, viewport })`: v6 accepts `canvas: HTMLCanvasElement` directly (`canvasContext` is deprecated fallback requiring `canvas: null`).
   - `page.getTextContent()` yields `TextItem` objects (`str`, `transform`, `width`, `height`, `hasEOL`) convertible into normalized `0..1` coordinates via `viewport.convertToViewportRectangle(...)` or `pdfjs.Util.transform(viewport.transform, item.transform)`.

2. **`@xyflow/react@13.1.0` (Split Store Hooks):**
   - Legacy `useStore` is removed in v13. Use dedicated store hooks: `useViewportStore`, `useNodesStore`, `useEdgesStore`, `useSelectionStore`, `useOptionsStore`, `useReactFlowStoreApi`, plus `useShallow` / `useEqualSelector`.
   - Semantic Zoom selector (avoids pan re-renders):
     ```ts
     const zoom = useViewportStore((s) => s.transform[2]);
     ```
   - Custom nodes type props as `NodeProps<AtlasFlowNode>` (where `type AtlasFlowNode = Node<AtlasNodeData, "atlas">`) and wrap interactive inner controls with `className="nodrag nokey"`.
   - Wrap canvas + HUD siblings in `<ReactFlowProvider>` and import `"@xyflow/react/dist/style.css"` in the client canvas entry module.

3. **`ai@7.1.16` (Locked NDJSON Streaming Protocol over `POST /api/analyze`):**
   - `streamObject()` and `result.toTextStreamResponse()` are **deprecated** in v7.
   - MindAtlas locks **`POST /api/analyze`** returning **`Content-Type: application/x-ndjson; charset=utf-8`** backed by `streamText` + `Output.object({ schema })` and iterating `result.partialOutputStream` (do **not** use `EventSource` SSE because the request requires `POST` body chunks plus the custom `x-gemini-api-key` header):
     ```ts
     import { Output, streamText } from "ai";

     const result = streamText({
       model, // createGoogle({ apiKey })("gemini-3.5-flash-lite")
       output: Output.object({ schema: atlasBatchSchema }),
       prompt,
     });
     // Encode throttled meaningful deltas from result.partialOutputStream as NDJSON lines,
     // then emit final validated `await result.output` event.
     ```
   - **Throttle & Meaningful-Delta Emission Rules:** Never forward raw per-token duplicates or identical cumulative snapshots. Emit a `"partial"` NDJSON line **only** when (a) node/edge count changed OR a node's substantive fields (`title`, `summary`, `verbatimExcerpt`) changed vs. the last emitted snapshot, **and** (b) at least `120ms` elapsed since the previous partial emit (always flushing immediately when node count increments and emitting a final `"complete"` event from `await result.output`, or `"error"` on failure).

4. **`@ai-sdk/google@4.0.147` (Renamed Factory, BYOK & Provider Options):**
   - `createGoogleGenerativeAI` is a deprecated alias; canonical exports are **`createGoogle`** (used with client `x-gemini-api-key` BYOK header) and default **`google`** (optional server `GOOGLE_GENERATIVE_AI_API_KEY` fallback).
   - Default model ID: `gemini-3.5-flash-lite` (replaces `gemini-2.5-flash`, deprecated on 2026-12-01 and auto-routed to `gemini-3.5-flash-lite`). Use `thinkingConfig: { thinkingLevel: "minimal" }` without legacy `thinkingBudget` or custom sampling overrides.
   - Provider options use `GoogleLanguageModelOptions` inside `providerOptions.google` (`structuredOutputs`, `thinkingConfig`, `safetySettings`, `cachedContent`).
   - Keep Zod v4 output schemas flat (non-recursive arrays of nodes + edges) so Gemini provider-enforced `structuredOutputs: true` succeeds reliably without schema complexity limits.

5. **`react-resizable-panels@4.27.6` (v4 Exports):**
   - Uses `Group`, `Panel`, and `Separator` (NOT legacy `PanelGroup` / `PanelResizeHandle`).

6. **`elkjs@0.12.2` (Turbopack-Safe Bundled Import):**
   - Verified in `node_modules/elkjs/lib/`: both `elk.bundled.js` and `elk.bundled.d.ts` are shipped.
   - Always import **`import ELK from "elkjs/lib/elk.bundled.js"`** (never bare `"elkjs"`, which pulls `elk-worker` / Node `web-worker` paths that break Next.js 16 Turbopack bundling).

### Node.js Runtime Compatibility (Windows Local vs. Vercel)
- Verified `engines.node` across installed packages: `next@16.5.3` (`>=20.9.0`), `vitest@5.1.2` (`^22.12.0 || ^24.0.0 || >=26.0.0`), `pdfjs-dist@6.5.438` (`>=22.13.0 || >=24`), `ai@7.1.16` & `@ai-sdk/google@4.0.147` (`>=22`), `eslint@10.17.0` (`^20.19.0 || ^22.13.0 || >=24`).
- **Decision (`package.json`):** Do **not** hard-pin `engines.node` in `package.json`: pinning Vercel LTS `"22.x"` or `"24.x"` causes `EBADENGINE` conflicts on the current local **Node `v26.14.0`** environment, while pinning `"26.x"` would block teammates/CI on Node `24.x` LTS (and odd Node 23/25 releases are rejected by `vitest@5`).
- **Vercel Configuration:** Select **Node `24.x` (LTS)** or **Node `26.x`** (minimum `>=22.13.0`) in Vercel Project Settings → *General → Node.js Version*.

---

## 4. Commands

All commands work identically on Windows (PowerShell / cmd.exe) and Linux (Vercel CI):

```bash
# Install dependencies (auto-runs postinstall -> scripts/copy-pdf-worker.mjs)
npm install

# Run local development server (ensures public/pdf.worker.min.mjs is synced first)
npm run dev

# Production build (syncs PDF worker + TypeScript/Next.js build)
npm run build

# Start production server locally
npm run start

# Run ESLint
npm run lint

# Run Vitest unit & contract tests once
npm test

# Watch mode for TDD during development
npm run test:watch
```

---

## 5. Project Structure

```text
MindAtlas/
├── docs/
│   ├── DESIGN.md                        # Locked Visual Design System (Editorial Knowledge Studio)
│   └── SPEC.md                          # This architecture & implementation specification
├── public/
│   └── pdf.worker.min.mjs               # Auto-copied by scripts/copy-pdf-worker.mjs (gitignored)
├── scripts/
│   └── copy-pdf-worker.mjs              # Cross-platform worker copy (postinstall, dev, build)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   └── analyze/
│   │   │       └── route.ts             # POST /api/analyze -> NDJSON stream (ai@7 + @ai-sdk/google@4, BYOK header)
│   │   ├── globals.css                  # Editorial Knowledge Studio CSS tokens & Tailwind v4 @theme
│   │   ├── layout.tsx                   # Root layout (Inter, Newsreader, JetBrains Mono via next/font)
│   │   └── page.tsx                     # Server shell mounting dynamic SSR-safe Studio Workspace
│   ├── components/
│   │   ├── studio/                      # TopBar, SplitWorkspace (Group/Panel/Separator), CommandPalette
│   │   ├── reader/                      # Client-only PdfViewer, PptxSlideViewer, AnchorHighlightOverlay
│   │   └── canvas/                      # KnowledgeCanvas (@xyflow/react), AtlasNode (3-tier LOD), SemanticEdge, ZoomHud
│   ├── lib/
│   │   ├── ai/                          # Zod v4 output schemas, chunking/map-reduce planner, stream parser
│   │   ├── db/                          # Dexie IndexedDB schema & typed CRUD repository
│   │   ├── layout/                      # ELK layout runner & semantic zoom tier calculator (with hysteresis)
│   │   └── parsers/                     # Client-only PDF parser, PPTX OOXML parser, normalized 0..1 geometry utils
│   ├── store/
│   │   └── useAtlasStore.ts             # Zustand studio store (document, graph, LOD, active anchor, streaming status)
│   └── types/
│       └── atlas.ts                     # Canonical Data Model interfaces
├── tests/
│   ├── toolchain.test.ts                # Bootstrap Vitest + Zod v4 + worker existence verification
│   ├── geometry.test.ts                 # Stage 1: PDF/PPTX -> 0..1 normalized bbox math tests
│   ├── parsers.test.ts                  # Stage 1: PPTX OOXML & chunker unit tests
│   ├── schemas.test.ts                  # Stage 2: Zod v4 AI output & partial JSON recovery tests
│   └── layout.test.ts                   # Stage 3: ELK layout & 3-tier Semantic Zoom hysteresis tests
├── next.config.ts                       # COOP/COEP headers + Turbopack Tailwind config
├── vitest.config.mts                    # Vitest TypeScript + @/* alias config
└── package.json
```

---

## 6. Canonical Data Model

Every spatial citation uses **resolution-independent normalized `0..1` coordinates** with top-left origin (`x: 0` = left edge, `y: 0` = top edge, `x + w <= 1`, `y + h <= 1`). This guarantees that highlights remain pixel-accurate regardless of PDF canvas DPI/zoom scale, HiDPI `devicePixelRatio`, or PPTX viewport resizing.

### 6.1 Normalized Coordinate & `SourceAnchor`

```ts
/**
 * Normalized bounding box in unit space [0, 1] relative to the top-left of
 * a PDF page viewport or PPTX slide canvas.
 */
export interface NormalizedRect {
  /** Left offset ratio: 0 <= x <= 1 */
  x: number;
  /** Top offset ratio: 0 <= y <= 1 */
  y: number;
  /** Width ratio: 0 < w <= 1, clamped so x + w <= 1 */
  w: number;
  /** Height ratio: 0 < h <= 1, clamped so y + h <= 1 */
  h: number;
}

export type SourceUnitKind = "pdf-page" | "pptx-slide";

export interface SourceAnchor {
  /** Unique anchor id (e.g. "anc_p14_01") */
  id: string;
  /** References AtlasDocument.id */
  documentId: string;
  /** Whether the source unit is a PDF page or PPTX slide */
  unitKind: SourceUnitKind;
  /** 1-based page number (PDF) or 1-based slide index (PPTX) */
  unitIndex: number;
  /** One or more normalized 0..1 rectangles (multi-line spans use multiple rects) */
  rects: NormalizedRect[];
  /** Exact source substring used to verify/re-locate highlight */
  quote: string;
  /** Optional character span inside DocumentUnit.plainText */
  charRange?: { start: number; end: number };
  /** Matching confidence from text-to-bbox alignment (0..1) */
  confidence: number;
}
```

### 6.2 `AtlasDocument` & Extracted Units

```ts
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
}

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
  parseStatus: "parsing" | "ready" | "error";
  parseError?: string;
  createdAt: number;
  updatedAt: number;
  /** Lightweight document outline / table of contents extracted client-side */
  outline: Array<{
    title: string;
    unitIndex: number;
    level: number;
  }>;
}
```

### 6.3 `AtlasNodeData` & `AtlasEdgeData` (React Flow Compatible)

```ts
import type { Edge, Node } from "@xyflow/react";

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

export interface AtlasGraphRecord {
  documentId: string;
  version: number;
  nodes: AtlasFlowNode[];
  edges: AtlasFlowEdge[];
  viewport: { x: number; y: number; zoom: number };
  updatedAt: number;
}
```

### 6.4 IndexedDB (Dexie) Storage Layout

| Table | Primary Key & Indexes | Payload |
| :--- | :--- | :--- |
| `documents` | `id`, `contentHash`, `updatedAt` | `AtlasDocument` metadata |
| `documentBlobs` | `documentId` | `{ documentId, blob: Blob }` (original PDF/PPTX binary, never sent to server) |
| `documentUnits` | `[documentId+unitIndex]`, `documentId` | `DocumentUnit` with `plainText` & `spans` (`0..1` rects) |
| `graphs` | `documentId`, `updatedAt` | `AtlasGraphRecord` (nodes, edges, viewport) |

---

## 7. 100% Client-Side PDF & PPTX Processing Strategy (Zero SSR Errors)

Running `pdfjs-dist` or `DOMParser` during Next.js SSR/prerendering causes fatal errors (`DOMMatrix is not defined`, `window is not defined`, canvas native binding failures on Vercel serverless). MindAtlas enforces a strict **Client-Only Ingestion Boundary**:

### 7.1 SSR Isolation Rules
1. **Dynamic Component Boundary:** `src/app/page.tsx` remains a lightweight Server Component that mounts the interactive studio via a client wrapper using `next/dynamic(() => import("@/components/studio/MindAtlasStudio"), { ssr: false })`—guaranteeing neither `pdfjs-dist`, `jszip`, `dexie`, nor `@xyflow/react` ever executes during Node SSR or static prerendering.
2. **Lazy Dynamic Library Import & Turbopack Safety:**
   - `src/lib/parsers/pdf-parser.ts` imports `pdfjs-dist` exclusively inside an async function guarded by `if (typeof window === "undefined") throw new Error("Client-only parser")`:
     ```ts
     const pdfjs = await import("pdfjs-dist");
     pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
     ```
   - `src/lib/layout/elk-layout.ts` imports `ELK` strictly from `"elkjs/lib/elk.bundled.js"` to avoid Turbopack `web-worker` resolution errors.
   - **Non-Blocking Parser Contract:** Both PDF and PPTX parsers MUST accept `{ signal?: AbortSignal; onProgress?: (p: { current: number; total: number; phase: string }) => void; unitRange?: [number, number] }`, check `signal?.aborted` between units, and yield to the event loop so UI never freezes.
3. **Self-Hosted Worker Asset (No CDN Dependency):** `scripts/copy-pdf-worker.mjs` copies `node_modules/pdfjs-dist/build/pdf.worker.min.mjs` into `public/pdf.worker.min.mjs` on `postinstall`, `dev`, and `build`. This guarantees exact version parity between main bundle and worker on both Windows and Vercel without external CDN fetches that would fail under COEP.
4. **Cross-Origin Isolation Headers (`next.config.ts`):**
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: credentialless`
   Enables `SharedArrayBuffer` / high-performance WebAssembly/worker execution while `credentialless` avoids breaking third-party font/image requests that lack `CORP` headers.

### 7.2 PDF Client Pipeline (`pdfjs-dist@6.5.438`)
1. Read uploaded `File` into `ArrayBuffer` and persist original `Blob` in Dexie `documentBlobs`.
2. Open document via `pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise`.
3. Extract PDF outline (`pdf.getOutline()`) to seed chapter boundaries when present.
4. Iterate pages `1..numPages` (yielding to the main thread between batches to prevent UI freeze):
   - Compute base viewport `const vp = page.getViewport({ scale: 1.0 })` → `aspectRatio = vp.width / vp.height`.
   - Call `page.getTextContent()`, filter `TextItem` entries, and map each item's PDF user-space transform (`[a, b, c, d, tx, ty]`) into viewport top-left pixels via `pdfjs.Util.transform(vp.transform, item.transform)` (accounting for font ascent/height).
   - Normalize to `0..1`: `x = clamp01(px / vp.width)`, `y = clamp01(py / vp.height)`, `w = clamp01(pw / vp.width)`, `h = clamp01(ph / vp.height)`.
   - Concatenate reading-order `plainText` while recording exact `charRange` per `TextSpanGeometry`.
5. **On-Demand Page Rendering:** Reader renders only visible + adjacent pages (`±1`) via `page.render({ canvas, viewport })` (respecting `devicePixelRatio`), canceling stale `RenderTask`s on rapid scroll/zoom.

### 7.3 PPTX Client Pipeline (`jszip@3.10.2` + Native `DOMParser`)
1. Open `.pptx` `ArrayBuffer` with `JSZip.loadAsync(buffer)` directly in the browser.
2. Parse `ppt/presentation.xml` + `ppt/_rels/presentation.xml.rels`:
   - Read `<p:sldSz cx="..." cy="..."/>` in EMUs (English Metric Units, e.g., `12192000 × 6858000` for 16:9 widescreen) to derive exact `aspectRatio = cx / cy`.
   - Resolve ordered `<p:sldId r:id="..."/>` targets to guarantee true slide order (`slide1.xml`, `slide2.xml`, …).
3. For each slide XML:
   - Parse with browser `new DOMParser().parseFromString(xml, "application/xml")`.
   - Extract text shapes (`<p:sp>`), tables (`<a:tbl>`), and group shapes (`<p:grpSp>`), resolving `<a:off x="..." y="..."/>` and `<a:ext cx="..." cy="..."/>` (including parent group transforms when nested).
   - Convert EMU shape coordinates directly to normalized `0..1` rects: `x = offX / slideCx`, `y = offY / slideCy`, `w = extCx / slideCx`, `h = extCy / slideCy`.
   - Identify slide title via `<p:ph type="title" | "ctrTitle"/>`.
   - Resolve linked speaker notes via `ppt/slides/_rels/slideN.xml.rels` → `ppt/notesSlides/notesSlideM.xml` into `DocumentUnit.speakerNotes`.
4. **Slide Preview Rendering:** Render lightweight crisp vector/DOM slide frames at exact `aspectRatio` with extracted positioned text blocks (and embedded slide media extracted as object URLs from `ppt/media/*`), overlaid with the identical `AnchorHighlightOverlay` used by the PDF viewer.

### 7.4 Grounding AI Citations to `0..1` Bounding Boxes
Instead of asking the LLM to hallucinate pixel/float coordinates:
1. Client sends compact `[UNIT p.14] ...` text chunks (plus `mode: "initial" | "expand"` and `language: "auto" | "vi" | "en"`) to `POST /api/analyze` with `x-gemini-api-key` header.
2. LLM returns structured nodes with `{ unitIndex, verbatimQuote }` inside the Zod schema.
3. Client-side **Anchor Aligner** (`src/lib/parsers/anchor-aligner.ts`) matches `verbatimQuote` against `DocumentUnit.spans` (exact normalized match → fuzzy token-window fallback), merges contiguous line rects into clean `NormalizedRect[]` (`0..1`), and computes `confidence`.

---

## 8. Code Style & Architectural Conventions

- **Strict TypeScript:** `strict: true`, zero `any` (use `unknown` + Zod narrowing).
- **Pure Domain Logic Separated from React:** Geometry normalization, OOXML parsing, chunking, Zod schema parsing, ELK layout transformation, and Semantic Zoom tier hysteresis live in pure `.ts` files under `src/lib/` so Vitest runs them directly in Node without browser mocks.
- **No Unbounded Re-renders on Canvas:** Every React Flow node is wrapped in `React.memo` and subscribes only to quantized LOD tier (`"macro" | "meso" | "micro"`) via `useViewportStore`.

```ts
// Example: pure, testable Semantic Zoom tier hysteresis (src/lib/layout/semantic-zoom.ts)
export type ZoomTier = "macro" | "meso" | "micro";

export function resolveZoomTier(zoom: number, previous?: ZoomTier): ZoomTier {
  if (previous === "macro") return zoom >= 0.52 ? (zoom >= 1.08 ? "micro" : "meso") : "macro";
  if (previous === "micro") return zoom < 1.02 ? (zoom < 0.48 ? "macro" : "meso") : "micro";
  if (zoom < 0.48) return "macro";
  if (zoom >= 1.08) return "micro";
  return "meso";
}
```

---

## 9. Testing Strategy

- **Runner:** `vitest@5.1.2` (`npm test` / `npm run test:watch`) running pure TypeScript under `node` environment with `@/*` path alias resolution.
- **Test Levels by Concern:**
  - **Unit / Contract Tests (`tests/*.test.ts`):** Normalized `0..1` coordinate clamping & PDF/PPTX transform math, PPTX XML fixture parsing (`JSZip` in-memory zip fixtures), hierarchical chunker window sizing, Zod v4 schema validation & partial JSON streaming recovery, ELK layout output determinism (no NaN/overlapping boxes), Semantic Zoom hysteresis edge cases.
  - **Build & Type Gate:** Every stage must pass `npm test`, `npm run lint`, and `npm run build` cleanly before advancing.

---

## 10. Boundaries

- **Always:**
  - Validate all API route request/response bodies with Zod v4.
  - Keep PDF/PPTX binary handling and parsing 100% client-side; never transmit raw binaries to Vercel API routes.
  - Maintain `docs/DESIGN.md` tokens (no purple AI gradients, 1px hairline discipline, WCAG AA contrast, `prefers-reduced-motion`).
  - Run `npm test` and `npm run build` before finishing any stage.
- **Ask First:**
  - Adding new npm dependencies beyond the locked stack in Section 3.
  - Changing IndexedDB (`dexie`) schema version / migration strategy once Stage 1 ships.
  - Changing the default Gemini model ID or adding server-side persistent storage / auth.
- **Never:**
  - Commit `.env*`, API keys, or secrets; never log or persist `x-gemini-api-key` on the server (BYOK key lives solely in browser `localStorage` and transient request headers; server `GOOGLE_GENERATIVE_AI_API_KEY` is an optional Zod-capped fallback only).
  - Import `pdfjs-dist` at module top-level in any file reachable during Next.js SSR, or import bare `"elkjs"` instead of `"elkjs/lib/elk.bundled.js"`.
  - Remove or weaken COOP/COEP headers or `scripts/copy-pdf-worker.mjs`.
  - Delete or skip failing Vitest tests to get a green build.

---

## 11. 4-Stage Implementation Plan (Kế hoạch 4 chặng triển khai)

### Chặng 1 — Foundation, Client Document Ingestion & Source Reader
- **Scope:** `atlas-core` + `document-ingestion`
- **Deliverables:**
  - Implement canonical types (`src/types/atlas.ts`), Zod v4 contracts, and Dexie IndexedDB repository (`src/lib/db/`).
  - Implement 100% client-side PDF parser (`pdfjs-dist@6.5.438`) and PPTX OOXML parser (`jszip@3.10.2`) producing `DocumentUnit[]` with normalized `0..1` `TextSpanGeometry[]` + `anchor-aligner.ts`.
  - Build SSR-safe split studio shell (`react-resizable-panels@4` `Group`/`Panel`/`Separator`), Drag-and-Drop document uploader, PDF Canvas viewer, PPTX slide viewer, and `AnchorHighlightOverlay` (`0..1` rects).
- **Exit Gate:** Upload real multi-page `.pdf` and `.pptx` locally, reload browser with data restored from IndexedDB, highlight arbitrary normalized `0..1` rect accurately on zoom/resize; Vitest geometry & PPTX parser tests + `npm run build` pass.

### Chặng 2 — AI Streaming Knowledge Synthesis Pipeline
- **Scope:** `atlas-synthesis`
- **Deliverables:**
  - Build hierarchical document chunker (respecting PDF outline / PPTX sections, V1 soft cap of 100 PDF pages / 80 PPTX slides / 25 MB, and optional user-selected page range).
  - Implement `POST /api/analyze` Route Handler returning NDJSON (`application/x-ndjson`) via `ai@7` (`streamText` + `Output.object` + throttled `partialOutputStream` delta emitter) and `@ai-sdk/google@4` (`createGoogle` with `x-gemini-api-key` BYOK header + optional Zod-capped server fallback, defaulting to `gemini-3.5-flash-lite`), plus pre-computed **Instant Demo** JSON loaded on startup (0 API calls).
  - Implement client-side NDJSON stream consumer (`fetch` + `AbortController`) that runs `anchor-aligner.ts` to attach `0..1` `SourceAnchor`s, streams nodes/edges live into Zustand + Dexie, and handles cancellation/retry cleanly.
- **Exit Gate:** Uploading a 30+ page PDF or 25+ slide PPTX streams structured `root`/`section`/`concept`/`evidence`/`question` nodes with verified `unitIndex` citations; Zod schema & partial-stream unit tests + `npm run build` pass.

### Chặng 3 — Infinite Knowledge Canvas, ELK Layout & 3-Tier Semantic Zoom
- **Scope:** `knowledge-canvas`
- **Deliverables:**
  - Build `@xyflow/react@13` `KnowledgeCanvas` inside `<ReactFlowProvider>` with custom `AtlasNode` and `SemanticEdge` matching `docs/DESIGN.md` tokens.
  - Implement `elkjs` layered auto-layout engine (`src/lib/layout/elk-layout.ts`) preserving manually pinned nodes (`pinnedPosition`) and settling smoothly as streamed nodes arrive.
  - Implement 3-tier Semantic Zoom (**Macro** `< 0.50`, **Meso** `0.50–1.05`, **Micro** `>= 1.05`) using `useViewportStore` with hysteresis + floating Zoom/LOD HUD.
  - Wire full bidirectional sync: clicking a node's `SourceAnchor` chip scrolls Source Reader & pulses the amber `0..1` bbox; clicking an anchor in the Source Reader pans/centers the linked canvas node.
- **Exit Gate:** 100+ node graph pans/zooms smoothly across all 3 LOD tiers without frame jank; bidirectional Canvas ↔ Reader linking verified; Vitest layout & hysteresis tests + `npm run build` pass.

### Chặng 4 — Deep Drilldown, Studio UX Polish & Vercel Hardening
- **Scope:** Cross-cutting polish & deployment readiness
- **Deliverables:**
  - Implement on-demand node drilldown via `POST /api/analyze` (`mode: "expand"`, "Expand deeper from source pages") and subtree collapse/expand.
  - Add Command Palette (`⌘K`) for instant search across nodes, quotes, and page numbers, plus full keyboard navigation (`[`, `0`, `+`/`-`, `Escape`, Arrow nav).
  - Add workspace export/import (`.mindatlas.json` backup + structured Markdown outline with page citations).
  - Audit WCAG 2.2 AA contrast, focus-visible rings, `prefers-reduced-motion`, Vercel production headers (`COOP`/`COEP`), and streaming timeouts (`maxDuration`).
- **Exit Gate:** Full end-to-end walkthrough on production build (`npm run build && npm run start`), all Vitest suites green, ESLint clean, zero hydration/SSR/console errors.

---

## 12. Success Criteria (V1 Definition of Done)

- [ ] **Zero-Upload Privacy & SSR Stability:** A 50-page PDF and a 30-slide PPTX parse 100% client-side with zero SSR errors and zero raw file uploads to server routes.
- [ ] **Anchor Precision:** Clicking any `evidence` or `concept` citation chip jumps to the exact page/slide and highlights the source text within normalized `0..1` bounds across zoom levels `50%–200%`.
- [ ] **Streaming Responsiveness:** First knowledge nodes appear on the canvas within `< 3s` of starting generation via `ai@7` structured streaming.
- [ ] **Canvas Scale & LOD:** A 100-node atlas transitions cleanly across Macro / Meso / Micro tiers via `useViewportStore` without re-rendering nodes during panning.
- [ ] **Local Persistence:** Refreshing the browser restores the active document, parsed units, and graph layout from IndexedDB in `< 500ms`.
- [ ] **Verification Gate:** `npm test`, `npm run lint`, and `npm run build` exit `0` on Windows and Vercel Linux.

---

## 13. Out of Scope (Deferred to V2)

- **OCR for Scanned PDFs:** Running Tesseract.js / Vision OCR on image-only PDFs (deferred to keep V1 bundle and parse latency lean).
- **Cloud Sync & Multi-User Auth:** User accounts, Postgres/Supabase sync, and real-time CRDT multiplayer editing.
- **Additional Input Formats:** `.docx`, `.epub`, Notion exports, and web/YouTube URL ingestion.
- **Full Visual PPTX Rendering Engine:** Pixel-perfect PowerPoint animations, SmartArt, and custom embedded fonts (V1 renders clean structural slide cards + extracted images + exact `0..1` highlight overlays).
- **Mobile-Native Touch Editing:** Full touch-first graph editing on phones `< 768px`.

---

## 14. Locked Product & Runtime Decisions (Resolved Before Stage 1)

1. **Gemini Model, BYOK & Instant Demo:**
   - Default model: **`gemini-3.5-flash-lite`** (`thinkingLevel: "minimal"`; replaces deprecated `gemini-2.5-flash`).
   - **BYOK is mandatory for public deployment:** users enter their own Gemini API key (stored in browser `localStorage`, sent per-request via `x-gemini-api-key` header; server must **never** log or persist it). Server `GOOGLE_GENERATIVE_AI_API_KEY` is only an optional fallback strictly bounded by Zod payload size limits.
   - **Instant Demo on first load:** MindAtlas opens directly into a pre-computed JSON demo atlas (**0 AI API calls**) so every visitor can immediately test Semantic Zoom and bidirectional Source Anchors without configuring a key.
2. **Generated Node Language:** Default **`Auto`** (matches source document language), with an explicit UI selector **`Auto / Tiếng Việt / English`**.
3. **V1 Soft Document Limits & Non-Blocking Parsers:** Soft cap of **100 PDF pages / 80 PPTX slides / max 25 MB**; exceeding the limit triggers a soft warning and/or lets the user select a page/slide range. Both PDF and PPTX parsers must support `AbortSignal` and `onProgress` callbacks to keep the UI responsive.
