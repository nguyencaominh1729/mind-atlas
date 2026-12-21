# MindAtlas — Design System (`Editorial Knowledge Studio`)

> **Status:** Locked V2.1 Dual-Theme Accessible Visual Foundation  
> **Direction:** Editorial Knowledge Studio (Warm Paper Light default + Archival Charcoal Dark)  
> **UI Intelligence Baseline:** Derived from `ui-ux-pro-max` (`Minimalism & Swiss Style` · Dual-Theme Light/Dark · Dials: `Variance 3/10`, `Motion 3/10`, `Density 7/10`)

---

## 1. Design Philosophy & Visual Principles

MindAtlas turns dense, long-form PDF and PPTX documents into a spatial **Infinite Knowledge Canvas** synchronized with a live source reader. Because users spend long sessions reading, tracing citations, and organizing complex arguments, the interface behaves like a precision **drafting table** rather than a marketing landing page.

### Core Principles
1. **Dual-Theme Stratified Surfaces (Warm Paper Default + Archival Charcoal Dark):** Default to calm, glare-free Warm Paper (`#FAF8F4` → `#F3EFE7` → `#FFFFFF`) so long-form PDF/PPTX reading feels natural on first visit, with one-click toggle (`mindatlas:theme`) to Archival Charcoal Dark (`#121110` → `#161513` → `#1A1917` → `#22201D` → `#2B2926`).
2. **1px Structural Hairlines:** Separate panels, cards, toolbars, and metadata rows with crisp `1px solid` borders instead of fuzzy glows or thick dividers.
3. **Typography-First Editorial Hierarchy:** Pair crisp neo-grotesque UI sans (`Inter`, body `13–14px`) with purposeful monospace metadata (`JetBrains Mono`) for page numbers, slide indices, zoom `%`, and shortcut caps, plus variable editorial serif (`Newsreader`) for document titles and verbatim quotes.
4. **Intentional Warm Accent:** Reserve warm archival amber (`#B86E14` / `#94550C` ink on Light; `#E59A3C` on Dark) strictly for active focus, selected anchors, source highlight overlays, and primary actions—never decorative chrome.
5. **Bidirectional Spatial Grounding & Plain-Language Clarity:** Every knowledge card visibly carries its provenance (`p. 14`, `sl. 08`) to jump straight to the source excerpt (`Mở đoạn gốc`) and uses plain Vietnamese labels (`Bản đồ`, `Dàn ý`, `Tổng quan`, `Tóm tắt`, `Chi tiết`, `Đối chiếu nhiều file`, `Đào sâu nhánh`, `Tự động sắp xếp`).

### Strict Anti-Patterns (Forbidden)
- **No purple/violet/magenta "AI template" gradients**, glowing orbs, or animated mesh backgrounds.
- **No neon text shadows** or high-saturation glow halos around dark cards.
- **No frosted-glass blur soup** (`backdrop-filter: blur(...)`) stacked over dense canvas nodes (hurts readability and GPU frame times during pan/zoom).
- **No emoji icons** in UI controls—use `lucide-react` (`strokeWidth={1.5}`) consistently.
- **No springy/bouncy animations** that delay reading or cause layout shift.

---

## 2. Dual-Theme Color Token System (Light & Dark)

All tokens are defined as CSS custom properties in `src/app/globals.css` under `:root, [data-theme="light"]` (Warm Paper default) and `[data-theme="dark"]` (Archival Charcoal), mapped into Tailwind v4 `@theme inline`. Theme persistence (`mindatlas:theme`) and synchronous `<head>` anti-FOUC initialization live in `src/lib/ui/theme.ts` and `src/app/layout.tsx`.

### 2.1 Surface Elevation Hierarchy

| Token | Light (Warm Paper — Default) | Dark (Archival Charcoal) | Usage |
| :--- | :--- | :--- | :--- |
| `--surface-void` | `#FAF8F4` | `#121110` | Infinite canvas background (paired with 24px `--canvas-dot` grid) |
| `--surface-base` | `#F3EFE7` | `#161513` | Primary app chrome: top studio bar, left source reader shell, header rails |
| `--surface-elevated` | `#FFFFFF` | `#1A1917` | Resting Atlas node cards, floating canvas HUD pills, PDF/Slide page stages |
| `--surface-overlay` | `#FFFDF9` | `#22201D` | Hovered/focused node cards, command palette (`⌘K`), dialogs, menus |
| `--surface-subtle` | `#EAE4D9` | `#2B2926` | Active pills, citation chips, `<kbd>` shortcut caps, hover states in lists |
| `--canvas-dot` | `#DDD5C7` | `#262421` | 1px canvas drafting dot grid at 24px pitch |

### 2.2 Borders & Hairlines (1px Discipline)

| Token | Light (Warm Paper) | Dark (Archival Charcoal) | Usage |
| :--- | :--- | :--- | :--- |
| `--border-hairline` | `#E2DBD0` | `#2B2926` | Pane dividers, resting canvas node borders, subtle internal card rules |
| `--border-default` | `#CFC6B7` | `#3A3732` | Interactive inputs, buttons, hovered canvas nodes, controls |
| `--border-strong` | `#A69C8C` | `#524E47` | Active pane framing, hovered interactive controls |
| `--border-accent` | `#E6C28B` | `rgba(229, 154, 60, 0.55)` | Selected Atlas node, linked citation card, active resize handle |

### 2.3 Typography Ink Hierarchy (WCAG 2.2 AA Verified)

All primary/secondary/tertiary ink colors meet WCAG 2.2 AA contrast (`>= 4.5:1`) on elevated card surfaces in both Light (`#FFFFFF` / `#FAF8F4`) and Dark (`#1A1917` / `#121110`).

| Token | Light Hex (Contrast on `#FFF`) | Dark Hex (Contrast on `#1A1917`) | Usage |
| :--- | :--- | :--- | :--- |
| `--text-primary` | `#1C1A17` (`17.4:1` AAA) | `#EDEAE2` (`14.6:1` AAA) | Node titles, headings, primary controls, active labels |
| `--text-secondary` | `#5A544B` (`7.5:1` AAA) | `#B5B0A6` (`8.1:1` AAA) | Node summaries, inspector descriptions, secondary buttons |
| `--text-tertiary` | `#787166` (`4.8:1` AA) | `#8F8A80` (`5.1:1` AA) | Mono page citations (`p. 14`), timestamps, metadata captions |
| `--text-disabled` | `#9C9488` (N/A) | `#5C5852` (N/A) | Disabled controls, placeholder hints (never essential info) |
| `--text-on-accent` | `#FFFFFF` (`5.3:1` on hover) | `#121110` (`8.1:1` AAA) | Text/icons inside solid amber CTA buttons |

### 2.4 Warm Accent & Semantic Status Tokens

| Role | Token | Light (Warm Paper) | Dark (Archival Charcoal) | Usage |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Accent** | `--accent-amber` | `#B86E14` | `#E59A3C` | Primary CTA, selected node rule, active anchor border, focus ring |
| **Accent Hover** | `--accent-amber-hover` | `#9E5B0E` | `#F0AB52` | Hover state for primary CTA buttons |
| **Accent Tint** | `--accent-amber-soft` | `#FDF3E3` | `rgba(229, 154, 60, 0.14)` | Source highlight fill, active citation pill & banner surface |
| **Accent Ink** | `--accent-amber-text` | `#94550C` (`5.5:1` AA) | `#E59A3C` (`7.5:1` AAA) | High-contrast small label/chip text on `--accent-amber-soft` |
| **Secondary Warm** | `--accent-terracotta` | `#B34B30` (`5.3:1` AA) | `#D97757` (`5.6:1` AA) | Contrasting edges, open questions, critical annotations |
| **Success** | `--status-success` | `#2B6D4B` (`6.2:1` AA) | `#6FA884` (`6.4:1` AA) | Verified anchor, saved state, parse complete |
| **Processing / AI** | `--status-streaming` | `#356389` (`6.4:1` AA) | `#7C9BB8` (`6.1:1` AA) | Muted steel-blue for active streaming progress |
| **Danger** | `--status-danger` | `#B83B33` (`5.7:1` AA) | `#E0635A` (`5.1:1` AA) | Parse failure, delete confirmation, invalid API key |

### 2.5 Semantic Node Kind & Edge Tokens

Nodes keep the unified card surface (`--surface-elevated`); kind is differentiated via a crisp **2px top/left accent rule** and a small mono kind pill—never loud full-bleed colored boxes.

| Node Kind (`AtlasNodeKind`) | Token | Light Hex | Dark Hex | Visual Signature |
| :--- | :--- | :--- | :--- | :--- |
| `root` (`TÀI LIỆU`) | `--accent-amber` | `#B86E14` | `#E59A3C` | 2px left amber rule, `Newsreader` title |
| `section` (`PHẦN`) | `--accent-stone` | `#5F584D` | `#C8C4BA` | 2px top stone rule, mono section index (`§ 02`) |
| `concept` (`KHÁI NIỆM`) | `--accent-sand` | `#8F6626` | `#D4B483` | 1px border + warm sand dot indicator |
| `evidence` (`BẰNG CHỨNG`) | `--accent-sage` | `#2E6E56` | `#7FA896` | Left inset quote rule (`2px solid`), clickable source chip |
| `question` (`CÂU HỎI`) | `--accent-terracotta` | `#B34B30` | `#D97757` | Subtle dashed inner divider, follow-up drilldown prompt |

| Edge Relation (`AtlasEdgeRelation`) | Token | Light Stroke | Dark Stroke | Stroke Style |
| :--- | :--- | :--- | :--- | :--- |
| `hierarchy` (`PHÂN CẤP`) | `--edge-hierarchy` | `#B8B0A3` (Active: `#5A544B`) | `#3E3B36` (Active: `#A39D92`) | `1.3px` solid smoothstep |
| `supports` (`CỦNG CỐ`) | `--edge-supports` | `#2E6E56` | `#7FA896` | `1.35px` solid, subtle arrowhead |
| `contrasts` (`ĐỐI LẬP`) | `--edge-contrasts` | `#B34B30` | `#D97757` | `1.35px` dashed (`4 4`) |
| `references` (`LIÊN QUAN`) | `--edge-references` | `#B86E14` | `#E59A3C` | `1.35px` dotted (`2 3`), solid on hover |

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

### 5.1 Non-Overlapping Thresholds, Hysteresis & Manual Lock
- **Non-overlapping ranges (`zoomTierMode === "auto"`):**
  - **Tổng quan (Macro):** `< 50%` (`zoom < 0.50`)
  - **Tóm tắt (Meso):** `50% – dưới 105%` (`0.50 <= zoom < 1.05`)
  - **Chi tiết (Micro):** `≥ 105%` (`zoom >= 1.05`)
- **Hysteresis deadbands (auto mode):** Macro ↔ Meso at `0.48 / 0.52`; Meso ↔ Micro at `1.02 / 1.08`.
- **Manual Display Lock (`zoomTierMode: "auto" | "macro" | "meso" | "micro"`):** Users can lock any single tier directly from `ZoomHud` so continuous zooming never changes card density unexpectedly, or click `Tự động` to resume automatic transitions.

### 5.2 Tier Specification Matrix

| Dimension | Tier 1: **Tổng quan / Macro** (`< 50%`) | Tier 2: **Tóm tắt / Meso** (`50% – dưới 105%`) | Tier 3: **Chi tiết / Micro** (`≥ 105%`) |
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
