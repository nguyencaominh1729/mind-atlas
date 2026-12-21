# MindAtlas — Design System (`Editorial Knowledge Studio`)

> **Status:** Locked V1 Visual Foundation  
> **Direction:** Editorial Knowledge Studio (Linear / Obsidian / Figma discipline)  
> **UI Intelligence Baseline:** Derived from `ui-ux-pro-max` (`Minimalism & Swiss Style` · `Dark Mode` · Dials: `Variance 3/10`, `Motion 3/10`, `Density 7/10`)

---

## 1. Design Philosophy & Visual Principles

MindAtlas turns dense, long-form PDF and PPTX documents into a spatial **Infinite Knowledge Canvas** synchronized with a live source reader. Because users spend long sessions reading, tracing citations, and organizing complex arguments, the interface behaves like a precision **drafting table** rather than a marketing landing page.

### Core Principles
1. **Stratified Dark Surfaces, Never Pure Black Glare:** Use stepped neutral charcoal-graphite layers (`#0B0B0D` → `#111114` → `#17171B` → `#1E1E24`) to communicate depth without heavy drop shadows.
2. **1px Structural Hairlines:** Separate panels, cards, toolbars, and metadata rows with crisp `1px solid` borders instead of fuzzy glows or thick dividers.
3. **Typography-First Editorial Hierarchy:** Pair crisp neo-grotesque UI sans (`Inter`) with purposeful monospace metadata (`JetBrains Mono`) for page numbers, slide indices, source coordinates, and shortcut caps, plus an optional variable editorial serif (`Newsreader`) for document titles and verbatim quotes.
4. **Intentional Warm Accent:** Reserve warm archival amber (`#E59A3C`) strictly for active focus, selected anchors, source highlight overlays, and primary actions—never decorative chrome.
5. **Bidirectional Spatial Grounding:** Every knowledge node visibly carries its provenance (`p. 14`, `sl. 08`) and visually links to the exact normalized region in the source document.

### Strict Anti-Patterns (Forbidden)
- **No purple/violet/magenta "AI template" gradients**, glowing orbs, or animated mesh backgrounds.
- **No neon text shadows** or high-saturation glow halos around dark cards.
- **No frosted-glass blur soup** (`backdrop-filter: blur(...)`) stacked over dense canvas nodes (hurts readability and GPU frame times during pan/zoom).
- **No emoji icons** in UI controls—use `lucide-react` (`strokeWidth={1.5}`) consistently.
- **No springy/bouncy animations** that delay reading or cause layout shift.

---

## 2. Color Token System

All tokens are defined as CSS custom properties in `src/app/globals.css` and mapped into Tailwind v4 `@theme inline`.

### 2.1 Surface Elevation Hierarchy

| Token | Hex / Value | Usage |
| :--- | :--- | :--- |
| `--surface-void` | `#0B0B0D` | Infinite canvas background (paired with `#1E1E24` 1px dot grid at 24px pitch) |
| `--surface-base` | `#111114` | Primary app chrome: top studio bar, left source reader shell, inspector rail |
| `--surface-elevated` | `#17171B` | Resting Atlas node cards, floating canvas HUD pills, PDF page stage frame |
| `--surface-overlay` | `#1E1E24` | Hovered/focused node cards, command palette (`⌘K`), menus, popovers |
| `--surface-subtle` | `#26262E` | Active tab fill, citation chips, `<kbd>` shortcut caps, hover states in lists |

### 2.2 Borders & Hairlines (1px Discipline)

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--border-hairline` | `#222228` (`rgba(255,255,255,0.07)`) | Pane dividers, resting canvas node borders, subtle internal card rules |
| `--border-default` | `#2F2F37` (`rgba(255,255,255,0.12)`) | Interactive inputs, buttons, hovered canvas nodes, resize divider idle |
| `--border-strong` | `#454550` (`rgba(255,255,255,0.22)`) | Active pane framing, keyboard-focused non-accent controls |
| `--border-accent` | `rgba(229, 154, 60, 0.55)` | Selected Atlas node, linked citation card, active resize handle |

### 2.3 Typography Ink Hierarchy

All primary/secondary/tertiary ink colors meet WCAG 2.2 AA contrast (`>= 4.5:1`) on `--surface-elevated` (`#17171B`) and `--surface-base` (`#111114`).

| Token | Hex | Contrast on `#17171B` | Usage |
| :--- | :--- | :--- | :--- |
| `--text-primary` | `#F2F1EE` | `15.4:1` (AAA) | Node titles, headings, primary controls, active labels |
| `--text-secondary` | `#B0AEA8` | `8.0:1` (AAA) | Node summaries, inspector descriptions, secondary buttons |
| `--text-tertiary` | `#8C8A84` | `5.1:1` (AA) | Mono page citations (`p. 14`), timestamps, metadata captions |
| `--text-disabled` | `#575652` | `2.4:1` (N/A) | Disabled controls, placeholder hints (never essential info) |
| `--text-on-accent` | `#111114` | `8.9:1` (AAA) on `#E59A3C` | Text/icons inside solid amber CTA buttons |

### 2.4 Warm Accent & Semantic Status Tokens

| Role | Token | Hex / Value | Usage |
| :--- | :--- | :--- | :--- |
| **Primary Accent** | `--accent-amber` | `#E59A3C` | Primary CTA, selected node border/ring, active citation beam, focus ring |
| **Accent Hover** | `--accent-amber-hover` | `#F0AB52` | Hover state for primary CTA & active anchor chips |
| **Accent Tint** | `--accent-amber-soft` | `rgba(229, 154, 60, 0.14)` | Source PDF/PPTX highlight bounding box fill, active citation pill bg |
| **Secondary Warm** | `--accent-terracotta` | `#D97757` | Contradiction/tension edges, open questions, critical annotations |
| **Success** | `--status-success` | `#6FA884` | Verified anchor, saved IndexedDB indicator, parse complete |
| **Processing / AI** | `--status-streaming` | `#7C9BB8` | Muted steel-blue for active streaming progress (never purple/neon) |
| **Danger** | `--status-danger` | `#E0635A` | Parse failure, delete confirmation, invalid API key |

### 2.5 Semantic Node Kind & Edge Tokens

Nodes keep the same dark `#17171B` card surface; kind is differentiated via a crisp **2px top/left accent rule** and a small mono kind pill—never loud full-bleed colored boxes.

| Node Kind (`AtlasNodeKind`) | Indicator Color | Visual Signature |
| :--- | :--- | :--- |
| `root` (Document Root) | `#E59A3C` (Amber) | 2px left amber rule, `Newsreader` title, document metadata strip |
| `section` (Chapter / Deck Group) | `#C8C4BA` (Warm Stone) | 2px top stone rule, bold uppercase mono section index (`§ 02`) |
| `concept` (Core Claim / Idea) | `#D4B483` (Warm Sand) | 1px border + sand dot indicator, summary + bullet takeaways |
| `evidence` (Quote / Data / Figure) | `#7FA896` (Archival Sage) | Left inset quote rule (`2px solid #7FA896`), mandatory `SourceAnchor` chip |
| `question` (Synthesis / Critique) | `#D97757` (Terracotta) | Subtle dashed inner divider, prompts follow-up drilldown |

| Edge Relation (`AtlasEdgeRelation`) | Stroke Color | Stroke Style |
| :--- | :--- | :--- |
| `hierarchy` (Parent → Child) | `#383842` (Active: `#8C8A84`) | `1.25px` solid smoothstep/bezier |
| `supports` (Evidence → Claim) | `#7FA896` | `1.25px` solid, subtle arrowhead |
| `contrasts` (Tension / Exception) | `#D97757` | `1.25px` dashed (`4 4`) |
| `references` (Cross-section link) | `#E59A3C` (Idle: `0.45` opacity) | `1.25px` dotted (`2 3`), `1.75px` solid on hover |

---

## 3. Typography System

All fonts are self-hosted via `next/font/google` in `src/app/layout.tsx` with `subsets: ["latin", "vietnamese"]` and `display: "swap"` to eliminate layout shift (CLS = 0) and guarantee clean Vietnamese diacritic rendering.

### 3.1 Font Families

| CSS Variable | Family | Weights / Axes | Role |
| :--- | :--- | :--- | :--- |
| `--font-sans` | **Inter** (Variable) | `400, 500, 600, 700` | Primary UI chrome, node titles, summaries, forms, buttons |
| `--font-editorial` | **Newsreader** (Variable) | `400, 500, 600` (+ italic) | Document root titles, verbatim excerpt callouts, onboarding headline |
| `--font-mono` | **JetBrains Mono** (Variable) | `400, 500` | Page/slide citations (`p. 14`), normalized bbox badges, zoom `%`, shortcuts (`⌘K`), counts |

### 3.2 Type Scale & Diacritic Rules

| Role | Font | Size / Line-Height | Weight | Tracking | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Document Display** | `Newsreader` | `24px / 1.30` | `500` | `-0.02em` | Root node & workspace empty state |
| **Section Heading** | `Inter` | `16px / 1.35` | `600` | `-0.015em` | Section node titles, modal headers |
| **Node Title (Meso/Micro)** | `Inter` | `14px / 1.40` | `600` | `-0.01em` | Max 2 lines in Meso; full wrap in Micro |
| **UI Label / Nav** | `Inter` | `13px / 1.40` | `500` | `0em` | Toolbar buttons, panel tabs, dropdown items |
| **Node Body / Summary** | `Inter` | `13px / 1.55` | `400` | `0em` | `1.55` leading protects Vietnamese stacked marks (`ệ`, `ữ`, `ậ`) |
| **Verbatim Quote (Micro)** | `Newsreader` | `13.5px / 1.60` | `400i` | `0em` | Rendered with 2px left sage/amber rule |
| **Citation / Mono Meta** | `JetBrains Mono` | `11px / 1.35` | `500` | `0.02em` | `font-variant-numeric: tabular-nums` always enabled |
| **Section Eyebrow / Badge** | `JetBrains Mono` | `10px / 1.25` | `500` | `0.08em` | Uppercase (`CONCEPT`, `SLIDE 08`, `P. 42`) |

---

## 4. Spacing, Density & Workspace Geometry

Tuned for `Density: 7/10` (high information clarity with generous internal breathing room inside reading surfaces), based on a **4px spatial grid**.

### 4.1 Spacing Tokens

| Token | Value | Primary Application |
| :--- | :--- | :--- |
| `--space-1` | `4px` | Icon-to-label micro gaps, chip inner vertical padding |
| `--space-2` | `8px` | Compact toolbar button gaps, metadata badge gaps, tight list rhythm |
| `--space-3` | `12px` | Node card internal padding (Meso), inspector section padding |
| `--space-4` | `16px` | Node card internal padding (Micro/Root), panel margins, modal body |
| `--space-6` | `24px` | Canvas background dot pitch, empty-state block spacing |
| `--space-8` | `32px` | ELK minimum horizontal/vertical sibling gap baseline |
| `--space-12` | `48px` | ELK cross-layer spacing between hierarchy levels |

### 4.2 Radius & Layout Geometry

- **Border Radius:** `4px` (`--radius-xs`: badges, `<kbd>`, anchor chips), `6px` (`--radius-sm`: buttons, inputs), `8px` (`--radius-md`: Atlas nodes, floating HUDs), `10px` (`--radius-lg`: command palette, dialogs).
- **Studio Shell (`100dvh`, `overflow-hidden`):**
  - **Top Studio Bar:** `44px` fixed height, `--surface-base`, `1px solid --border-hairline` bottom border. Contains: Document switcher/title, upload trigger, generation status indicator, layout re-run action, theme/inspector toggle.
  - **Resizable Split Panes (`react-resizable-panels`):**
    - **Left Pane — Source Reader (PDF / PPTX):** Default `38%` width (`min: 26%`, `max: 58%`), collapsible to `0%` via shortcut (`[`) for full-bleed canvas focus. Includes page/slide scrubber header (`36px`) and viewport with normalized `0..1` highlight overlays.
    - **Resize Handle:** `1px` visual hairline (`--border-hairline`) inside a `6px` interactive hit area; turns `--accent-amber` on hover/drag/keyboard focus.
    - **Right Pane — Infinite Knowledge Canvas (`@xyflow/react`):** Takes remaining width (`62%` default). Houses floating bottom-left **Zoom & LOD HUD** (`-`, `72% · MESO`, `+`, `Fit`) and top-right **Filter / MiniMap toggle**.

---

## 5. Semantic Zoom — 3-Tier Level of Detail (LOD)

To keep graphs with **50–300+ nodes** effortlessly scannable at any zoom level without DOM overload, MindAtlas implements deterministic **3-tier Semantic Zoom** driven by a memoized React Flow viewport selector (`useStore` quantized to `"macro" | "meso" | "micro"` so node components **only** re-render when crossing a tier boundary, never on every wheel frame).

### 5.1 Hysteresis Thresholds
- **Macro → Meso:** crosses upward at `zoom >= 0.52` | **Meso → Macro:** crosses downward at `zoom < 0.48`
- **Meso → Micro:** crosses upward at `zoom >= 1.08` | **Micro → Meso:** crosses downward at `zoom < 1.02`
*(Initial threshold defaults when jumping via `fitView`: `< 0.50` = Macro, `0.50–1.05` = Meso, `>= 1.05` = Micro.)*

### 5.2 Tier Specification Matrix

| Dimension | Tier 1: **Macro** (`zoom < 0.50`) — *Atlas Overview* | Tier 2: **Meso** (`0.50 – 1.05`) — *Studio Reading (Default)* | Tier 3: **Micro** (`zoom >= 1.05`) — *Deep Evidence* |
| :--- | :--- | :--- | :--- |
| **User Intent** | See document macro-structure, chapter clusters, and major branches at a glance. | Read claims, compare relationships, reorganize or expand branches. | Inspect verbatim quotes, verify exact citations, run AI drilldown. |
| **Root & Section Nodes** | High-contrast enlarged title (`18px` bold, 2-line clamp), bold left/top accent rule, mono descendant count badge (`14`). | Header with `§` index + page range (`p. 1–12`), `16px` title, 2-line chapter synthesis, collapse/expand button. | Full synthesis paragraph, key theme tags, quick action bar (`Expand subtree`, `Jump to start page`). |
| **Concept & Evidence Nodes** | Compact structural pill/card: kind indicator dot + title only (`14px` semibold, 1–2 lines). **Summaries, quotes, tags, and action buttons unmounted.** | Standard card (`280px` width): kind eyebrow + mono citation chip (`p. 14`), `14px` title, 2–3 line summary (`line-clamp-3`), anchor count footer. | Expanded inspection card (`320px` visual budget or internal scroll cap `max-h-[260px]`): full summary, bullet takeaways, `Newsreader` italic verbatim excerpt, clickable `SourceAnchor` chips, inline actions (`Verify in PDF`, `Ask / Expand`). |
| **Edges** | Hierarchy edges visible (`1.5px`, `#454550`); semantic cross-links dimmed (`opacity: 0.2`) with labels hidden. | Hierarchy + semantic edges visible (`1.25px`); edge labels shown on hover or selection. | Full semantic edge styling + concise mono relation labels (`SUPPORTS`, `CONTRASTS`) visible near focused subgraph. |
| **Canvas Grid & HUD** | Coarse visual orientation; MiniMap encouraged; HUD badge displays `MACRO`. | Subtle 24px dot grid (`#1E1E24`); HUD displays `MESO`. | Dot grid crisp; active node gets `1px --border-accent` + subtle focus halo; HUD displays `MICRO`. |
| **Performance Guard** | Zero nested scrollbars, minimal DOM nodes per card (`<= 5` elements), CSS `contain: layout style`. | Fixed nominal card footprints synced with ELK layout engine to prevent jitter. | Heavy rich actions & full excerpt render only in Micro (or in side Inspector when selected). |

---

## 6. Motion & Interaction Rules

Grounded in `Motion: 3/10` (**Subtle & Crisp**): motion communicates spatial cause-and-effect (streaming arrival, layout settle, citation jump) and never blocks pointer/keyboard input.

### 6.1 Timing & Easing Tokens

| Token | Duration | Easing | Usage |
| :--- | :--- | :--- | :--- |
| `--motion-instant` | `100ms` | `ease-out` | Button active states, chip hover, focus ring appearance |
| `--motion-fast` | `160ms` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Hover border elevation, tooltip reveal, LOD text opacity crossfade |
| `--motion-normal` | `220ms` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Inspector drawer slide, command palette mount/unmount |
| `--motion-layout` | `320ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | React Flow `fitView` / focus-node pan, ELK re-layout node settle |
| `--motion-anchor-pulse` | `900ms` | `ease-out` (1 iteration) | Source Reader bounding-box highlight pulse after clicking a canvas citation |

### 6.2 Core Interaction Choreographies
1. **AI Streaming Node Arrival (`framer-motion`):** Newly streamed nodes mount with `initial={{ opacity: 0, y: 6 }}` → `animate={{ opacity: 1, y: 0 }}` (`180ms`). While a node's text is actively streaming, its border displays a calm steel-blue/amber hairline (`--status-streaming`) with a gentle `1.8s` opacity pulse (`0.45 ↔ 0.95`)—no sliding rainbow skeletons.
2. **Bidirectional Anchor Jump (Canvas ↔ Source Reader):**
   - Clicking a `SourceAnchor` chip (`p. 14`) scrolls the left PDF/PPTX reader cleanly to page 14, draws the normalized `[x, y, w, h]` rectangle in `--accent-amber-soft` with a `1px solid --accent-amber` border, and plays one `900ms` pulse.
   - Clicking an highlighted excerpt in the Source Reader centers the linked node on the React Flow canvas (`fitView` / `setCenter`, `320ms`) and applies selected amber border state.
3. **LOD Transition Continuity:** Crossing between Macro, Meso, and Micro fades secondary card slots over `140ms` (`opacity` only—no height bounce that destabilizes surrounding coordinates).

### 6.3 Accessibility & Reduced Motion Contract
- Wrap the studio root in Framer Motion's `<MotionConfig reducedMotion="user">` and provide `@media (prefers-reduced-motion: reduce)` CSS overrides that collapse durations to `0.01ms` and remove translate/pulse keyframes while preserving instant state visibility.
- Every interactive control (buttons, node cards, anchor chips, resize handle, page controls) must expose a clear `:focus-visible` ring: `2px solid var(--accent-amber)` with `2px` offset (`--surface-base`).
- Full keyboard parity for canvas studio workflows: `⌘/Ctrl + K` (search nodes/citations), `[` (toggle source reader), `0` (fit atlas), `+`/`-` (step zoom), `Escape` (clear selection / close overlay), Arrow keys (navigate sibling/parent nodes when a node is focused).
