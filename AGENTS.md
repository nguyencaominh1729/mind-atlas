<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## MindAtlas Project Rules

- **Architecture & Data Model (`docs/SPEC.md`):** Follow the locked V1 spec — 100% client-side PDF/PPTX ingestion (`AbortSignal` + `onProgress`, soft cap `100 PDF pages / 80 PPTX slides / 25 MB`), normalized `0..1` `SourceAnchor` coords, Instant Demo default (0 API calls), BYOK mandatory (`localStorage` -> `x-gemini-api-key`, never logged/persisted on server), and `POST /api/analyze` NDJSON (`application/x-ndjson`) streaming with throttled delta emission.
- **Visual Design System (`docs/DESIGN.md`):** Single source of truth for all UI tokens (`Editorial Knowledge Studio`, dark stratified surfaces, 1px hairlines, warm amber `#E59A3C`, zero purple AI gradients) and 3-tier Semantic Zoom thresholds (**Macro** `< 0.50`, **Meso** `0.50–1.05`, **Micro** `>= 1.05`; hysteresis `0.48/0.52` and `1.02/1.08`).
- **Verified Stage-0 API Breaking Changes (do not use legacy forms):**
  1. `pdfjs-dist@6.5.438`: Dynamic client-only `import("pdfjs-dist")` only; set `GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"` before `getDocument`; pass `{ canvas, viewport }` to `page.render(...)`.
  2. `@xyflow/react@13.1.0`: Legacy `useStore` removed — use `useViewportStore((s) => ...)` / `useNodesStore` / `useEdgesStore` / `useSelectionStore`; type nodes with `NodeProps<AtlasFlowNode>`.
  3. `ai@7.1.16`: `streamObject` & `result.toTextStreamResponse()` deprecated — use `streamText` + `Output.object({ schema })` and stream throttled deltas from `result.partialOutputStream` over `POST /api/analyze` NDJSON.
  4. `@ai-sdk/google@4.0.147`: `createGoogleGenerativeAI` deprecated — use `createGoogle({ apiKey })` (default `gemini-3.5-flash-lite`, `thinkingConfig: { thinkingLevel: "minimal" }`; `gemini-2.5-flash` deprecated 2026-12-01) and `GoogleLanguageModelOptions` in `providerOptions.google`.
  5. `react-resizable-panels@4.27.6`: Exports renamed to `Group`, `Panel`, `Separator` (not `PanelGroup` / `PanelResizeHandle`).
- **Turbopack Safety:** Import ELK strictly via `import ELK from "elkjs/lib/elk.bundled.js"` (bundled build + `.d.ts` verified; avoids `web-worker` resolution errors).
