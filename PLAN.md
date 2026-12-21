# pdfDoco — Product & Architecture Plan

A 100% client-side, privacy-first browser PDF tool in the `InYourOwnBrowser` family (alongside GitDoco and TimeDoco). Everything runs locally in the user's browser—no uploads, no accounts, no cloud dependencies.

## Guiding Principles

- **UX & simplicity first:** High-value features without option bloat, modal wizards, or cluttered permanent toolbars.
- **Sensible defaults & progressive disclosure:** Common workflows work in 1–2 clicks; secondary options appear only when relevant (e.g., on selection or hover).
- **Non-destructive & safe:** Edits operate on lightweight metadata/references until export. Instant `Undo / Redo` instead of nagging confirmation dialogs.
- **Local & fast:** Leverage WebAssembly and Web Workers where helpful (`@llamaindex/liteparse-wasm`, `pdfjs-dist`, `@cantoo/pdf-lib`, `onnxruntime-web`) while watching bundle size, memory, and first-load downloads.
- **Permissive licensing end-to-end:** Code, fonts, and ML weights are strictly MIT / Apache-2.0 / BSD / ISC / OFL-1.1 compatible (see [License & Attribution Compliance Matrix](#license--attribution-compliance-matrix)).

---

## Interface & Design System (`InYourOwnBrowser` Family)

`pdfDoco` should look and feel unmistakably related to **GitDoco** and **TimeDoco**: calm, fast, utilitarian, editorial paper-and-ink clarity with zero SaaS clutter or visual noise.

### Visual Language (Matching GitDoco & TimeDoco)
- **Typography (100% local / self-hosted — zero Google Fonts calls):**
  - **`IBM Plex Sans`** (`@fontsource/ibm-plex-sans`) for UI, labels, and reading.
  - **`IBM Plex Mono`** (`@fontsource/ibm-plex-mono`, with `font-variant-numeric: tabular-nums`) for page numbers, pixel/DPI dimensions, crop insets, file sizes, change counts, and keyboard shortcuts.
- **Color Tokens & Light/Dark Mode:**
  - Respects `prefers-color-scheme` automatically with a clean manual Light/Dark theme toggle (`data-theme` / `class`).
  - Shared signature amber/gold brand accent: `#9A6E22` (light) / `#D9A54A` (dark, matching TimeDoco `signal` & GitDoco `--brand-accent`).
  - Calm neutral surfaces & hairline borders (matching GitDoco):
    - Light: page `#F2F4F7`, sheet `#FFFFFF`, ink `#16202B`, soft ink `#5A6877`, line `#D5DBE2`.
    - Dark: page `#0F141A`, sheet `#171E26`, ink `#E8ECF1`, soft ink `#9AA7B4`, line `#2A343F`.
  - Interactive accent: subtle cobalt (`#2A4BD7` light / `#7C95FF` dark) for active states, selection rings, and primary actions.
  - Consistent semantic status tones across every feature (matching GitDoco `--fits` / `--near` / `--over` and TimeDoco `verdigris` / `signal` / `rust`):
    - **Green / Verdigris:** Safe crop, added diff text, verified zero-leak redaction, OCR complete.
    - **Amber / Signal:** Header/footer crop notice, fuzzy search match, scanned-pages warning.
    - **Red / Rust:** Clipped body text/image, removed diff text, destructive/delete hover cue.
- **Geometry & Polish:**
  - Crisp, restrained radii: `4px` on controls, `8px` on panels/cards/popovers.
  - Hairline `1px` borders preferred over heavy drop shadows; flat, airy spacing.
  - Explicit stacking order (following TimeDoco's convention: floating contextual bar < modals/Quick Peek < anchored popovers/menus/tooltips < toasts) so Magic Copy popovers and tooltips never clip behind overlays.
  - Respects `prefers-reduced-motion`, uses `scrollbar-gutter: stable`, and keeps touch/mobile ergonomics clean.

### Simple Information Architecture (9 Features, 1 Calm Workspace)
Rather than 9 tabs or a crowded ribbon toolbar, **every feature lives inside 3 quiet surfaces sharing the exact same loaded documents** (zero re-uploading between tools):

1. **Organize** *(default home view)*
   - **Empty state:** One calm drop zone (*"Drop PDFs or images here"*) plus a single quiet privacy line (*"Everything stays in your browser. No uploads, no accounts, works offline."*). No marketing wall inside the app.
   - **Loaded state:** Unified visual page canvas with named split dividers (Feature 1), one inline search bar (Feature 2), a floating selection bar that *only* appears when pages are selected, and quiet contextual badges on document headers that *only* show when relevant (e.g., `Make searchable` / `Clean scan` on scanned PDFs, plus `Flipbook` export).
2. **Compare** *(single top-level view toggle)*
   - Dedicated side-by-side 2-PDF viewer with Text/Visual diff, smart scroll lock, zoom link toggle, and floating change stepper (Feature 3).
3. **Quick Peek / Page Studio** *(opens via `Space`, thumbnail zoom icon, or clicking a tool on a page)*
   - Clean single-page focus view with a tiny mode switcher so users work with **one tool at a time**:
     `Preview` · `Magic Copy` *(Text / Table / Equation / Image)* · `Smart Crop` · `Redact` · `Clean Scan`
   - **Flipbook Builder** opens as a focused preview-and-export view for any document group using the exact exported player.

### Keyboard-First Ergonomics (Consistent with GitDoco)
- **`/` or `Ctrl/Cmd+K`:** Jump to cross-document Search.
- **`Space`:** Open/close Quick Peek on the active page.
- **`M`:** Activate Magic Copy (draw a box or click an embedded image).
- **`Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`:** Undo / Redo across edits, crops, cleanups, and redaction boxes.
- **`Esc`:** Close popover / exit active tool / clear selection.
- **Arrow keys:** Step pages in Quick Peek, changes in Compare, and spreads in Flipbook.

### Privacy & Offline Posture
- **Zero external tracking, fonts, or API calls inside the app** (mirroring TimeDoco's strict client-side app boundary). Only explicitly opted-in, lazily downloaded ML model weights trigger outbound fetches—cached locally afterward.
- **PWA / offline-ready:** Works fully offline after first visit (and any lazily downloaded OCR/table/equation model caches locally in IndexedDB/Cache API).
- **Honest UI copy:** Clearly labels real limitations inline rather than hiding them (e.g., `CropBox` ≠ redaction; Google Docs doesn't accept pasted MathML equations; `Easy Redact` verifies zero leaks after export).
- **Quiet "Licenses & Models" link** in the About/Privacy modal: shows third-party attributions (`THIRD_PARTY_NOTICES.md`) plus cached ML model sizes with one-click clear.

---

## Core Technical Architecture & Cross-Feature Data Model

### Frontend & Testing Stack
- **Framework & Build:** **React 19 + TypeScript + Vite + Tailwind CSS** (matching `TimeDoco`, well-suited for stateful canvas tools like Organizer, Table editor, Crop, Redact, and Compare).
- **Fonts:** Self-hosted `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` (zero CDN calls).
- **Testing:** **Vitest** (unit tests for coordinate math, diff mapping, table escaping, state reducers) + **Playwright** (E2E browser checks across Organize, Search, Compare, Flipbook, Crop, Redact, Magic Copy).
- **Hosting & Repo License:** **MIT License**, deployed as a static site on **Cloudflare Pages** or **GitHub Pages**.

### 3-Engine PDF Core
Each engine has a single, clear responsibility so we never duplicate work or hit missing WASM APIs:

| Engine | License | Loading | Responsibility |
| --- | --- | --- | --- |
| **`pdfjs-dist`** | Apache-2.0 | Main bundle + worker | Fast interactive Canvas rendering (virtualized thumbnails, crisp zoom, transparent-background vector snapshots in 6d), PDF outline/bookmark reading, and internal link `dest` → page index resolution (Features 1 & 4 — `crates/liteparse-wasm/src/lib.rs` does not expose `outline` or internal link destinations). |
| **`@llamaindex/liteparse-wasm`** | Apache-2.0 | Lazy Web Worker (~8.45 MB gzipped) after initial paint | Semantic & spatial parsing: `isComplex()`, `text_items` + `emitWordBoxes`, layout `blocks` (`table`, `merged_table`, `heading`, etc.), `tex_math` (born-digital TeX equations), lossless `extractImages`, `extractContentBounds`, `extractVectorGraphics`, `keepHeadersFooters`, `extractAnnotations` (`uri`), `extractFormFields`, and `doc_meta`. |
| **`@cantoo/pdf-lib`** + **`@cantoo/fontkit`** | MIT | Main / lazy export chunk | Maintained fork of upstream `pdf-lib@1.17.1` (unmaintained since 2021 and lacks decryption). Handles merging, splitting, page copying, `CropBox`, rotation, image embedding, AES-256/AES-128/RC4 decryption, `fflate` compression built-in, and Unicode font subsetting for invisible OCR layers (`3 Tr`). |

### Unified Lazy ML Runtime (`onnxruntime-web`)
All optional ML features share **one lazy-loaded `onnxruntime-web` (MIT) Web Worker** and **one IndexedDB/Cache API model store** with SHA-256 integrity verification and a "Manage / clear cached models" UI:

| Feature(s) | Model / Package | License | Download Size | Notes |
| --- | --- | --- | --- | --- |
| **6a (Region OCR) & 8 (Searchable PDF)** | `ppu-paddle-ocr` (MIT) + **`PP-OCRv6_tiny`** | Apache-2.0 | **~6.15 MB** (`det.ort` 1.80 + `rec.ort` 4.32 + `dict.txt` 0.03) | 50+ languages in one unified model. Plugs directly into LiteParse WASM's `ocrEngine` callback. Optional `PP-OCRv5` Apache-2.0 script packs for scripts outside v6 (Arabic, Cyrillic, Korean, Devanagari, etc.). |
| **6b Tier 2 (Deeper Table Structure)** | PaddleOCR **`SLANet_plus.onnx`** | Apache-2.0 | **~7.40 MB** | Opt-in wireless/borderless table structure recognition via the shared `onnxruntime-web` worker. |
| **6c Tier 2 (Equation OCR)** | **`pix2text-mfr-int8`** | MIT | **~39.34 MB** (`enc` 22.79 + `dec` 8.86 + `dec_past` 7.65 + `tok` 0.04) | Pre-quantized TrOCR-based math recognizer (preserves Breezedeus + Microsoft TrOCR MIT notices). |

- **COOP/COEP hosting posture:** Single-threaded WASM SIMD works on **every** static host (including GitHub Pages with no custom headers). Multi-threaded WASM activates automatically when `self.crossOriginIsolated === true` (e.g., Cloudflare Pages / Netlify `_headers` setting `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`). WebGPU acceleration is used automatically when available with silent fallback to WASM.
- **Model mirroring:** Mirror pinned model binaries (plus each upstream `LICENSE` file and SHA-256 manifest) under an `InYourOwnBrowser`-controlled Hugging Face repo or Cloudflare R2 bucket so third-party repo reorganizations never break downloads.

### Unified Non-Destructive State Model
Every feature reads and writes one canonical in-memory document state:

```ts
// src/state/types.ts

export type Rotation = 0 | 90 | 180 | 270;

/** Top-left origin, normalized to [0..1] against the *current* visible page box. */
export interface NormRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropInsetsPt {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CleanScanSpec {
  preset: "auto" | "bw" | "color";
  deskew: boolean;
  /** Detected deskew angle in degrees, cached after analysis. */
  angleDeg?: number;
  /** Bumped whenever preset/deskew changes so downstream caches invalidate cleanly. */
  revision: number;
}

export interface OcrLine {
  text: string;
  bbox: NormRect;
  confidence: number;
}

export interface OutlineNode {
  title: string;
  /** 0-based source page index, or null if unresolved. */
  sourcePageIndex: number | null;
  children: OutlineNode[];
}

export interface SourceFile {
  id: string;
  name: string;
  kind: "pdf" | "image";
  bytes: Uint8Array;
  /** Kept strictly in RAM — never persisted to IndexedDB/localStorage. */
  password?: string;
  pageCount: number;
  complexity?: Array<{ pageNum: number; needsOcr: boolean; reasons: string[] }>;
  /** Keyed by 0-based sourcePageIndex. Populated lazily by LiteParse worker. */
  liteParsePages: Map<number, unknown>;
  /** Read via pdfjs-dist getOutline() (LiteParse WASM does not emit outline). */
  outline: OutlineNode[];
}

export interface PageRef {
  id: string;
  sourceId: string;
  sourcePageIndex: number;
  rotation: Rotation;
  crop?: CropInsetsPt;
  cleanScan?: CleanScanSpec;
  redactions: NormRect[];
  ocrOverlay?: OcrLine[];
  /** Set true when cleanScan changes after OCR so the UI prompts re-OCR. */
  ocrStale?: boolean;
}

export interface DocGroup {
  id: string;
  name: string;
  colorToken: string;
  pages: PageRef[];
}
```

### Canonical Coordinate Contract
PDFs use a **bottom-left origin** in points (`MediaBox = [x0, y0, x1, y1]`, where `x0`/`y0` may be non-zero) plus intrinsic `/Rotate` (`0 | 90 | 180 | 270`). Browser overlays (Canvas, `pdfjs-dist` viewport, LiteParse `text_items` / `blocks` / `extractImages`) use **top-left viewport coordinates**. All overlays store `NormRect` (`[0..1]` top-left on the rotated visible page) and convert through one shared pure utility:

```ts
// src/pdf/coords.ts

export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Converts top-left viewport crop insets (in PDF points) into a PDF CropBox
 * inside the page's potentially non-zero-origin MediaBox, accounting for total
 * clockwise page rotation (0 | 90 | 180 | 270).
 */
export function viewportCropToPdfBox(
  mediaBox: PdfBox,
  insets: { top: number; right: number; bottom: number; left: number },
  totalRotation: 0 | 90 | 180 | 270
): PdfBox {
  // Map visual (top, right, bottom, left) insets back to unrotated PDF edges
  let pdfTop = insets.top;
  let pdfRight = insets.right;
  let pdfBottom = insets.bottom;
  let pdfLeft = insets.left;

  if (totalRotation === 90) {
    [pdfTop, pdfRight, pdfBottom, pdfLeft] = [insets.left, insets.top, insets.right, insets.bottom];
  } else if (totalRotation === 180) {
    [pdfTop, pdfRight, pdfBottom, pdfLeft] = [insets.bottom, insets.left, insets.top, insets.right];
  } else if (totalRotation === 270) {
    [pdfTop, pdfRight, pdfBottom, pdfLeft] = [insets.right, insets.bottom, insets.left, insets.top];
  }

  const x = mediaBox.x + pdfLeft;
  const y = mediaBox.y + pdfBottom;
  const width = Math.max(1, mediaBox.width - pdfLeft - pdfRight);
  const height = Math.max(1, mediaBox.height - pdfBottom - pdfTop);
  return { x, y, width, height };
}

export function normRectToViewport(rect: { x: number; y: number; width: number; height: number }, w: number, h: number) {
  return {
    x: rect.x * w,
    y: rect.y * h,
    width: rect.width * w,
    height: rect.height * h,
  };
}
```

### Deterministic Cross-Feature Transform & Export Order
When multiple features touch the same page, export always applies transforms in this exact order so coordinates stay consistent and security guarantees never break:

1. **Clean Scan (Feature 9):** Runs **first** on raw scanned raster because deskewing shifts pixels. Updating Clean Scan sets any existing `ocrOverlay` on that page to `ocrStale = true` and prompts to re-OCR. Smart Crop, Magic Copy, and Redact all view and measure the cleaned page.
2. **Smart Crop (Feature 5):** Sets the visible `CropBox` (lossless on unredacted pages).
3. **Rotate (Feature 1):** Sets visual page orientation (`0 | 90 | 180 | 270`).
4. **Invisible OCR Layer (Feature 8):** Embeds `3 Tr` text aligned to the current page box — **skipped on any page with `redactions.length > 0`**.
5. **Easy Redact (Feature 7):** Runs **last** on any page with `redactions.length > 0`: renders the cleaned + cropped + rotated page at **300 DPI** onto an opaque white canvas, burns solid `#000000` rectangles directly into pixels, embeds a fresh image with **zero** underlying text, vectors, links, annotations, form fields, or OCR, and triggers full document rebuild + `/Info` / `XMP` / `Outlines` / `PageLabels` scrub + LiteParse leak check.

### Cross-Feature Consistency Rules
- **Search (2) + Organizer (1) + OCR (8):** Search index is keyed by `(sourceId, sourcePageIndex)` and projected dynamically onto active `DocGroup[]`—deleted pages disappear immediately, split/reordered pages report live group and page labels, and newly completed OCR lines index incrementally into `MiniSearch`.
- **Compare (3) + Organizer (1) + OCR (8):** Compares the **active edited `DocGroup` state** (honoring deletions, reorders, rotations, and completed OCR). If >50% of pages in either pane are un-OCR'd scans, shows a subtle one-click suggestion to switch to **Visual Diff** or run **Make Searchable**.
- **Flipbook (4) + Organizer (1) + Redact (7):** Renders current edited `DocGroup` pages (applying Clean Scan, Smart Crop, Rotate, and burned-in Redactions). Remaps internal links to surviving page indices within that group (dropping links targeting deleted pages). `Show Download PDF` bundles the **exported edited** group PDF (never the raw unredacted source!). Single-File HTML shows a soft warning above **~25 MB** (due to base64's +33% overhead) recommending the ZIP bundle instead.
- **Encrypted PDFs:** Inline password modal on load → password kept strictly in RAM → forwarded consistently to `pdfjs-dist`, `@llamaindex/liteparse-wasm`, and `@cantoo/pdf-lib`.
- **Memory Hygiene:** Virtualized thumbnail grid, explicit `ImageBitmap.close()` and `pdfPage.cleanup()`, and worker task cancellation via `AbortController` / incrementing job generation IDs.

---

## Features

### 1. Cross-Document Page Organizer (Merge, Reorder, Rotate, Split, Delete)

A single visual workspace that replaces separate "Merge", "Split", "Rotate", and "Delete" mini-tools.

#### Workspace & Layout
- **Single canvas with named split dividers:**
  - Each dropped PDF loads as its own named document group on a shared visual grid (with subtle group color/badge so page origins stay clear).
  - Users can drag and drop whole groups to reorder documents, or drag individual (or multi-selected) pages freely within a group or across dividers to merge and reorganize.
  - Group names are editable inline and serve as output filenames when exporting separately.
  - **One-click merge or separate export:** Export everything combined as a single PDF, or export each group as its own PDF.

#### Splitting & Extraction
- **Hover-between-pages split:** Hovering in the gap between any two page thumbnails reveals a subtle scissors/split divider to split a group cleanly at that exact location into two named groups.
- **Extract selected pages:** When pages are selected, offer an action to pull them out into a new document group.
- *(Out of scope for v1 to keep UI light: "Split every N pages" and "Smart split by bookmarks" — revisit only if needed later.)*

#### Selection, Rotation, Deletion & Quick Preview
- **Selection:** Click, `Shift+Click` (range), `Ctrl/Cmd+Click` (multi-select).
- **Contextual floating selection bar:** Hidden when nothing is selected; appears when 1+ pages are selected with `Rotate Left`, `Rotate Right`, `Extract to New Group`, `Delete`, and `Clear`.
- **Per-page hover actions:** Quick single-click `Rotate`, `Preview/Zoom`, and `Delete` icons on thumbnail hover.
- **Quick peek:** Pressing `Space` (or clicking the zoom icon) opens a large preview of the page so users can read small text before rotating or deleting.
- **Non-destructive Undo / Redo:** `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` (plus subtle toolbar controls) for moving, rotating, splitting, renaming, and deleting.

#### Supported Inputs & Preservation
- **Images as pages:** Dropping PNG, JPG, or WebP files adds them directly as pages in the grid alongside PDFs (zero extra UI chrome).
- **Best-effort metadata, bookmark & link preservation:**
  - *Implementation pitfall:* `@cantoo/pdf-lib`'s `copyPages()` does **not** copy document `/Outlines` or remap internal `GoTo` link annotations to new page references.
  - **Fix:** Read bookmarks (`getOutline()`) and internal link destinations (`getAnnotations()` + `getPageIndex()`) via `pdfjs-dist` on load, then rebuild surviving outline entries and internal link annotations against a `Map<"sourceId:sourcePageIndex", newPageIndex>` during export (dropping entries whose target page was deleted). Skip outline rebuild when Easy Redact scrubs metadata.

#### Export Behavior
- **Single output:** Downloads directly as a PDF.
- **Multiple outputs (groups):** Offers one-click **Download all as ZIP**, alongside individual per-group download buttons directly on each group header.

#### Browser Tech
- **Rendering, thumbnails, outlines & internal links:** `pdfjs-dist` (Apache-2.0).
- **PDF mutation, decryption & ZIP compression:** `@cantoo/pdf-lib` (MIT, ships `fflate` compression internally; add `fflate` directly for multi-PDF ZIP export).
- **Drag & drop:** `@dnd-kit/core` + `@dnd-kit/sortable` (MIT) supporting accessible multi-page sorting across groups.

---

### 2. Cross-Document Search (Keyword & Fuzzy)

Fast, unified search across every loaded document right inside the main organizer—no separate search tool or re-uploading.

#### Trigger & Results UX
- **Persistent minimal search bar** (keyboard shortcut: `Ctrl/Cmd+K` or `/`, matching GitDoco conventions).
- **Dual feedback on the canvas:**
  - Non-matching pages subtly dim while matching pages stand out with match-count badges.
  - A compact, collapsible snippet list grouped by document & page shows context around each hit; clicking a snippet opens Quick Peek directly at that page with matches highlighted.
- **No permanent filter clutter:** Avoid rows of checkboxes (`match case`, `regex`, slider controls).

#### Keyword + Fuzzy Matching (Auto-Hybrid)
- **Single input, smart ranking:**
  - Exact keyword and phrase matches rank first automatically.
  - Forgiving fuzzy matches (typos, minor spelling differences, OCR glitches) blend below with a subtle label so users immediately see exact vs. approximate hits.
  - Wrapping a query in double quotes (e.g. `"net 30"`) enforces strict exact phrase matching.

#### Search-to-Action Bridge & Preview Highlighting
- **"Select matching pages" button:** One click selects every page matching the current query, reusing Feature 1's floating selection bar to extract, rotate, or delete matching pages across multiple documents.
- **Word-level bounding-box highlights in Quick Peek:** Pass `emitWordBoxes: true` to LiteParse WASM so matches highlight **individual words** rather than whole lines.
- **Live projection & OCR sync:** Index is keyed by `(sourceId, sourcePageIndex)` and projected over active `DocGroup[]` (deleted pages vanish immediately; completed OCR from Feature 8 adds text incrementally).
- **Honest scan handling:** Uses LiteParse's `isComplex()` pre-check to spot image-only/scanned pages with no text layer. When present, displays a gentle non-blocking notice (e.g., *"3 scanned pages weren't searched — Make searchable"*) linking straight to Feature 8.

#### Browser Tech
- **Text extraction & complexity check:** `@llamaindex/liteparse-wasm` (`emitWordBoxes: true`) inside a background Web Worker after files load (non-blocking).
- **Fuzzy search engine:** `MiniSearch` (MIT, ~7 KB gzipped; fast incremental index supporting exact, prefix, and fuzzy queries) paired with lightweight phrase matching for quoted queries and snippet generation.

---

### 3. Side-by-Side Viewer & Version Compare (Diff)

Compare any two PDFs side by side with synchronized navigation and smart change highlighting—100% locally.

#### Entering Compare Mode (Zero Re-upload)
- Accessible via a single top-level `Compare` toggle alongside the organizer canvas.
- Automatically loads the two document groups when 2 are open; when 3+ are open, compact inline dropdowns on each pane header let users pick Document A / Document B, plus a quick **Swap (`A ↔ B`)** button and drop-to-load if a pane is empty.
- Operates on the **active edited `DocGroup` state** (respecting deletions, reorders, rotations, and completed OCR). If >50% of pages in either document are un-OCR'd scans, suggests **Visual Diff** or **Make Searchable**.

#### Diff Modes
- **Text Diff (default):**
  - Whole-document reading-order diff (not naive page-1-vs-page-1), so adding a line that pushes a paragraph onto the next page highlights **only the new line**—position on the page doesn't trigger false diffs.
  - Parses with `keepHeadersFooters: false` so repeated headers/footers are stripped *before* joining pages into one continuous token stream, and normalizes whitespace/hyphenation across line and page breaks so reflowed paragraphs stay completely unhighlighted.
  - Maps removed/added/modified spans directly back to LiteParse `(page, bbox)` coordinates to paint crisp highlights over both rendered PDFs (red for removed, green for added).
- **Visual Diff (single toggle):**
  - Fast Canvas pixel comparison (`pixelmatch`) at matching scale to catch changes text diff can't see—scans, diagrams, signatures, stamps, or pure layout shifts.

#### Scroll Sync & Zoom
- **Smart scroll lock (default when Diff is active):** Uses matching text anchors (equal runs from the diff) to keep corresponding content aligned across panes even when document lengths differ or paragraphs shift. Simple toggle to unlock free scrolling (or fall back to basic proportional/page lock when viewing without text anchors).
- **Zoom control:** Compact `- 100% +` / `Fit width` control with a single **link/unlock icon**—**synced by default**, clickable to switch to independent per-pane zoom.

#### Change Navigation
- **Floating change stepper:** Minimal pill (e.g., `‹ 3 of 14 changes ›`) that smoothly jumps and centers both panes on the previous/next change.
- *(Kept out of v1 to stay uncluttered: collapsible change-summary sidebar and Markdown/PDF diff report export — easy to add later if requested.)*

#### Reference: Reflow-Safe Text Diff → `(page, bbox)` Mapper
```ts
// src/diff/textDiffMapper.ts
import DiffMatchPatch from "diff-match-patch";

export interface TokenSpan {
  start: number;
  end: number;
  pageIndex: number;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface StreamDoc {
  text: string;
  tokens: TokenSpan[];
}

/**
 * Joins reading-order word boxes across all pages into one normalized stream
 * while stripping end-of-line hyphenation across line/page breaks.
 */
export function buildNormalizedStream(
  pages: Array<{ pageIndex: number; words: Array<{ text: string; bbox: TokenSpan["bbox"] }> }>
): StreamDoc {
  const parts: string[] = [];
  const tokens: TokenSpan[] = [];
  let cursor = 0;

  const flat = pages.flatMap((p) => p.words.map((w) => ({ ...w, pageIndex: p.pageIndex })));
  for (let i = 0; i < flat.length; i++) {
    const raw = flat[i].text.replace(/\s+/g, " ").trim();
    if (!raw) continue;

    // De-hyphenate wrapped words like "docu-" + "ment" across lines/pages
    const dehyphen = raw.endsWith("-") && i + 1 < flat.length && /^[a-z]/.test(flat[i + 1].text);
    const chunk = dehyphen ? raw.slice(0, -1) : raw;
    const start = cursor;
    parts.push(chunk);
    cursor += chunk.length;
    tokens.push({ start, end: cursor, pageIndex: flat[i].pageIndex, bbox: flat[i].bbox });

    if (!dehyphen) {
      parts.push(" ");
      cursor += 1;
    }
  }
  return { text: parts.join(""), tokens };
}

export function findOverlappingTokens(tokens: TokenSpan[], start: number, end: number): TokenSpan[] {
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  const hits: TokenSpan[] = [];
  for (let i = lo; i < tokens.length && tokens[i].start < end; i++) hits.push(tokens[i]);
  return hits;
}

export function computeDiffHighlights(docA: StreamDoc, docB: StreamDoc) {
  const dmp = new DiffMatchPatch();
  const diffs = dmp.diff_main(docA.text, docB.text);
  dmp.diff_cleanupSemantic(diffs);

  let posA = 0;
  let posB = 0;
  const removed: TokenSpan[] = [];
  const added: TokenSpan[] = [];
  const anchors: Array<{ a: TokenSpan; b: TokenSpan }> = [];

  for (const [op, chunk] of diffs) {
    const len = chunk.length;
    if (op === -1) {
      removed.push(...findOverlappingTokens(docA.tokens, posA, posA + len));
      posA += len;
    } else if (op === 1) {
      added.push(...findOverlappingTokens(docB.tokens, posB, posB + len));
      posB += len;
    } else {
      const aHit = findOverlappingTokens(docA.tokens, posA, posA + 1)[0];
      const bHit = findOverlappingTokens(docB.tokens, posB, posB + 1)[0];
      if (len >= 40 && aHit && bHit) anchors.push({ a: aHit, b: bHit });
      posA += len;
      posB += len;
    }
  }
  return { removed, added, anchors };
}
```

#### Browser Tech
- **Text & geometry extraction:** `@llamaindex/liteparse-wasm` (`keepHeadersFooters: false`, `emitWordBoxes: true`) reusing Feature 2's cache.
- **Diff engine:** `diff-match-patch` (Apache-2.0) running inside a Web Worker.
- **Visual diff:** `pixelmatch` (ISC) over lazily rendered Canvas 2D pages.

---

### 4. Self-Hostable PDF Flipbook Builder

Convert any document group into a clean, zero-watermark, zero-tracking interactive flipbook users can download and host anywhere.

#### Export Formats
- **Static web folder (ZIP — default):** Pre-rendered WebP page images (JPEG fallback if needed) + `index.html` + tiny self-contained JS/CSS player. Fast instant load on desktop and mobile with zero PDF.js/WASM runtime overhead for visitors; works on any static host (GitHub Pages, Cloudflare Pages, Netlify, S3, plain web hosting).
- **Single-file HTML (optional toggle):** Bundles the player and inlined assets into one standalone `.html` file for small PDFs, emailing, or quick drop-in sharing. Shows a soft warning above **~25 MB** (base64 adds +33% overhead) recommending the ZIP folder instead.

#### Viewer Experience (Exported Flipbook)
- **Responsive layout:** Double-page spread on desktop (single front cover), single page on mobile; mouse drag, corner click, arrow keys, swipe, fullscreen, zoom, and thumbnail strip.
- **Live clickable links:** Preserves external URLs **and** internal page-to-page links (e.g., Table of Contents jumps) read via **`pdfjs-dist`** (`getAnnotations()` + `getPageIndex()`)—since LiteParse WASM's `DocumentAnnotation` only exposes `uri`. Remaps internal targets to surviving edited group page indices (dropping targets that were deleted) and overlays real `<a>` tags.
- **Searchable / selectable text layer (optional):** Embeds lightweight text + bbox data from LiteParse so visitors can select, copy, and search inside the flipbook even with image-backed pages.
- **Download original PDF button (optional):** Toggleable control inside the exported viewer—bundles the **current edited / redacted group PDF** (never the raw unredacted source bytes).
- **Web-friendly polish:** Hash deep-linking (`#page=5`) and generated `og:title` / `og:image` (cover page) social meta tags in `index.html`.
- **Zero watermarks, zero tracking, zero SaaS lock-in.**

#### Builder UX (Inside pdfDoco)
- **Live interactive preview:** Uses the exact same player as the exported bundle so what you see is what you host.
- **Minimal controls only:**
  - **Title** (pre-filled from group name / PDF metadata) & **Background theme** (`Light`, `Dark`, or custom color swatch).
  - **Quality preset:** `Small (Web)` / `Balanced` (default) / `Sharp` with a **live estimated export size** shown on the Download button.
  - **Simple toggles:** `Show Download PDF button`, `Include searchable text`, `Single HTML file`.
  - **Post-export helper:** Copy-ready `<iframe src="...">` embed snippet + one-line hosting note (also included as a tiny `README.txt` inside the ZIP).
- *(Kept out of v1 to stay focused: ad/analytics fields, lead-gen gates, custom CSS editors, curl-vs-slide option menus.)*

#### Browser Tech
- **Flipbook player:** `page-flip` (MIT, zero runtime dependencies) bundled cleanly into the exported template.
- **Page rendering & links:** `pdfjs-dist` (reflecting Clean Scan, Smart Crop, Rotate, and burned-in Redactions) exported to WebP blobs (`canvas.toBlob("image/webp", q)`), packaged with `fflate` (MIT).
- **Text layer:** `@llamaindex/liteparse-wasm` cached word/line bboxes (updated with OCR overlays when present).

---

### 5. Smart Crop

Crop single pages, selected pages, or entire documents visually or numerically—with real-time warnings before you accidentally slice content.

#### Scope & Controls
- **Scope selector (reuses organizer selection):** `This page` | `Selected pages (N)` | `Whole doc` (auto-defaults to `Selected pages` when pages are selected).
- **Direct visual editing:** Draggable crop rectangle with corner and edge handles over the rendered page; outside region dims softly.
- **Compact numeric panel:** `Top / Right / Bottom / Left` margin-inset inputs with a single unit switcher (`mm` / `in` / `pt`), plus a **symmetry lock** toggle to mirror Left/Right or Top/Bottom while dragging.
- **One-click "Auto-trim margins":** Uses LiteParse `content_bounds` across the target scope with a small safe padding buffer (plus `Reset`).
- **Mixed page sizes & Clean Scan ordering:** Applying margin insets handles mixed page sizes/orientations predictably without surprising coordinate offsets. On scanned pages with Clean Scan enabled, Smart Crop operates on the deskewed/cleaned image.

#### Smart Collision Warnings (No Nagging Modals)
- **Live color-coded outlines on the page:**
  - **Amber:** Repeated header/footer being clipped (often intentional).
  - **Red:** Body text, images, or figures being clipped.
- **Clickable status pill below the preview:**
  - e.g., `✓ Safe — nothing clipped`, `⚠ Clips header/footer (pages 1–12)`, or `⛔ Clips text on 3 pages (p. 4, 7, 9) · 1 image`.
  - Clicking an affected page jumps straight there so users can visually inspect before applying.
- **Multi-page ghost outline:** When cropping multiple pages at once, faintly overlays the union content bounds of *all* target pages behind the current page so users can spot wider pages (like page 7 while viewing page 1) immediately.

#### Export & Privacy Honesty
- **Non-destructive `CropBox`:** Lossless, instant, reversible (via Undo/Redo and before export), and keeps text/vectors crisp.
- **Clear privacy note:** Explicitly notes (subtle inline caption, no popup) that PDF cropping hides content outside the box rather than redacting/removing it from the file bytes.
- *(Kept out of v1 to stay focused: destructive flatten-to-image cropping, odd/even book-spread mirrored presets.)*

#### Browser Tech
- **Bounds & collision detection:** `@llamaindex/liteparse-wasm` (`extractContentBounds`, `text_items` bboxes, figure/image bboxes, and repeated header/footer detection via `keepHeadersFooters`).
- **Applying crop:** `@cantoo/pdf-lib` (`page.setCropBox(...)` using shared `viewportCropToPdfBox()` in `src/pdf/coords.ts` to handle non-zero `MediaBox` origins and page rotation).

---

### 6. Magic Copy (Feature Group)

A unified, low-friction draw-a-box extraction toolkit right inside the PDF viewer. Every sub-feature plugs into the same lightweight floating popover so there are no separate mini-tools or cluttered toolbars.

#### 6a. Box-to-Text, Markdown & On-Demand Region OCR
- **Interaction:** Activate Magic Copy (toolbar icon or quick shortcut, e.g., `M`) and drag a box over any part of a page.
- **Floating popover beside the box:**
  - Primary one-click **Copy** button (remembers last chosen format; `Enter` / `Ctrl/Cmd+C` copies immediately).
  - Compact format switcher: **Plain text** (reading-order preserved) | **Markdown** (headings, lists, links, tables).
  - Optional collapsible **Preview** toggle to inspect or tweak text (especially helpful after OCR) before copying.
- **Smart region-only OCR (100% Apache-2.0 / MIT):**
  - If the drawn region contains little/no native text (scanned pages, images with text, garbled encodings), runs **`ppu-paddle-ocr` (MIT) + `PP-OCRv6_tiny` (Apache-2.0, ~6.15 MB, 50+ languages in one unified model)** strictly on the *cropped region*—fast even inside large documents.
  - Lazy first-use download: prompts once to fetch and cache `PP-OCRv6_tiny` in IndexedDB/Cache API (shared with Feature 8; optional `PP-OCRv5` Apache-2.0 script packs for scripts outside v6). Never bloats initial app load.

#### Reference: LiteParse WASM + `ppu-paddle-ocr` Custom `ocrEngine` Worker Bridge
```ts
// src/workers/ocrBridge.ts
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import { PaddleOcrService, V6_TINY_MODEL } from "ppu-paddle-ocr";

let ocrService: PaddleOcrService | null = null;

async function ensurePaddleOcr(modelBaseUrl: string) {
  if (ocrService) return ocrService;
  ocrService = new PaddleOcrService({
    model: {
      detection: `${modelBaseUrl}/detection/ort/PP-OCRv6_tiny_det.ort`,
      recognition: `${modelBaseUrl}/recognition/ort/PP-OCRv6_tiny_rec.ort`,
      dictionary: `${modelBaseUrl}/recognition/ppocrv6_tiny_dict.txt`,
    },
    session: { graphOptimizationLevel: "disabled" }, // recommended for .ort FlatBuffers
  });
  await ocrService.initialize();
  return ocrService;
}

export async function createLiteParseWithPaddleOcr(modelBaseUrl: string) {
  await initLiteParse();
  const engine = await ensurePaddleOcr(modelBaseUrl);

  return new LiteParse({
    ocrEnabled: true,
    outputFormat: "markdown",
    emitWordBoxes: true,
    numWorkers: 1, // increase only if worker pool supports parallel ORT sessions
    ocrEngine: {
      /**
       * `imageData` is PNG-encoded bytes from LiteParse WASM.
       * Return boxes in pixel coordinates [x1, y1, x2, y2].
       */
      async recognize(imageData: Uint8Array, _width: number, _height: number, _lang: string) {
        const res = await engine.recognize(imageData.buffer as ArrayBuffer);
        return res.lines.map((line) => ({
          text: line.text,
          bbox: [line.box.x, line.box.y, line.box.x + line.box.width, line.box.y + line.box.height] as [
            number,
            number,
            number,
            number,
          ],
          confidence: line.confidence ?? 0.9,
        }));
      },
    },
  });
}
```
*(For region-only Magic Copy OCR, crop the rendered `pdfjs-dist` Canvas to the drawn `NormRect` first and pass that small PNG to `engine.recognize(...)` directly—skipping full-page rendering.)*

#### 6b. Robust Table Copy & Visual Fix-Up Editor
A 3-tier extraction pipeline built for reliability on born-digital, borderless, and scanned tables—without turning the UI into a bloated spreadsheet app.

- **Auto-detection & entry (fits straight into Magic Copy popover):**
  - When a drawn box overlaps a detected table, the popover surfaces `Table (R×C)` with quick **Copy** (`CSV` / `Markdown` / `LaTeX` / `HTML`) and an **`Edit & fix`** button (users can also switch manually to Table mode if auto-detection misses an unusual table).
- **3-tier extraction strategy:**
  1. **Instant structural parse (default):** LiteParse `extractBlocks` (`kind: "table"` and `"merged_table"` with per-cell `bbox`, `colspan`, `rowspan`) + `extractVectorGraphics` ruled lines for fast, zero-download accuracy on native PDFs.
  2. **Optional deeper table AI (`SLANet_plus`, Apache-2.0):** A single **`Try deeper detection`** button inside the editor runs PaddleOCR **`SLANet_plus.onnx` (~7.4 MB, Apache-2.0)** via the shared `onnxruntime-web` worker (lazily cached on demand) to reconstruct messy borderless or scanned tables.
  3. **Visual fix-up editor:** Shows the original cropped table image right alongside a compact editable grid so any parsing mistake takes seconds to fix:
     - **Draggable column/row split lines** drawn directly over the table image (add/remove/drag lines to re-bucket cells live).
     - **Inline cell editing** (fix typos or OCR glitches) + simple **add/delete row or column**.
     - **`First row is header`** toggle + clean whitespace/line-break normalization for wrapped multi-line cells.
- **Output formats (Copy AND Download):**
  - **CSV** (RFC 4180 properly quoted/escaped).
  - **Markdown** (aligned pipe table, escaped `|`, multiline-safe).
  - **LaTeX** (clean `booktabs`-ready `tabular`, properly escaping `%`, `&`, `$`, `_`, `#`, `{`, `}`, `~`, `^`, `\`).
  - **HTML** (clean semantic `<table><thead><tbody><tr><th><td>`, properly escaped).
- *(Kept out of v1 to stay focused: TSV preset, colspan/rowspan merging UI, multi-page table stitching — revisit only if real-world testing demands them.)*

#### 6c. Equation Copy (LaTeX, Microsoft Word & Google Docs)
Convert any highlighted formula into clean LaTeX, a native editable Word equation, or a crisp Google Docs-ready image—100% locally.

- **2-tier MIT-safe recognition pipeline:**
  1. **Zero-download embedded math (default first pass):** Uses LiteParse's built-in `tex_math` extractor (`crates/liteparse/src/tex_math/`) automatically in WASM on born-digital TeX PDFs (Computer Modern, Latin Modern, AMS, Euler, `tx`/`px` math fonts) in milliseconds.
  2. **Lazy visual OCR fallback:** When a region is scanned, image-based, or uses non-TeX fonts, prompts once to download and browser-cache pre-quantized **`pix2text-mfr-int8` ONNX** (MIT, **~39.34 MB** total; fp32 is ~114 MB if ever needed). Preserves Breezedeus + Microsoft TrOCR copyright notices in `THIRD_PARTY_NOTICES.md`.
- **Popover UX (plugs into Magic Copy):**
  - Switch to **`Equation`** inside the Magic Copy popover.
  - **Editable LaTeX + live preview:** Shows the recognized LaTeX in a compact editable input right beside a live rendered preview (via **Temml**), so users can spot and fix any OCR typo instantly before copying.
- **Outputs (Copy & Download):**
  - **Copy LaTeX** (plain expression, with a small optional `$` / `$$` wrap toggle).
  - **Copy for Word** (converts LaTeX → Presentation MathML via **Temml** and writes clipboard markup so pasting into Microsoft Word yields a **native, editable Word Equation** with no add-ins; also works in PowerPoint/OneNote/LibreOffice Math).
  - **Copy for Google Docs** (renders a crisp high-DPI transparent PNG onto the clipboard, with a concise inline tooltip noting honestly that Google Docs does not support pasting native MathML equations yet).
  - **Download SVG / PNG** (clean vector/raster export for slides, docs, or web pages).

#### Reference: Temml → Word MathML Clipboard & Google Docs High-DPI PNG
```ts
// src/math/equationClipboard.ts
import temml from "temml";

/**
 * Writes Presentation MathML (wrapped in minimal HTML + plain fallback) so
 * Microsoft Word converts it straight into a native editable Equation object.
 * Uses Promise-valued ClipboardItem blobs to satisfy Safari gesture rules.
 */
export async function copyEquationForWord(latex: string, displayMode = true): Promise<void> {
  const mathml = temml.renderToString(latex, {
    displayMode,
    xml: true,
    throwOnError: false,
  });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${mathml}</body></html>`;

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": Promise.resolve(new Blob([html], { type: "text/html" })),
        "text/plain": Promise.resolve(new Blob([mathml], { type: "text/plain" })),
      }),
    ]);
  } else {
    await navigator.clipboard.writeText(mathml);
  }
}

/**
 * Rasterizes the rendered equation (or PDF region crop) at high DPI with a
 * transparent background for one-click pasting into Google Docs / Slides.
 */
export async function copyCanvasPng(canvas: HTMLCanvasElement): Promise<"copied" | "fallback-download"> {
  const pngPromise = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encode failed"))), "image/png");
  });

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
    return "copied";
  }

  // Fallback for browsers without ClipboardItem image/png support
  const blob = await pngPromise;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: "equation.png" });
  a.click();
  URL.revokeObjectURL(url);
  return "fallback-download";
}
```

#### Browser Tech
- **LaTeX → MathML & preview:** `temml` (MIT, ~50 kB, fast native MathML output).
- **ONNX inference:** Shared `onnxruntime-web` (MIT) Web Worker; model cached via IndexedDB/Cache API.

#### 6d. Easy Copy Image (Click Embedded or Snapshot Region)
Copy or download photos, vector charts, and figures cleanly at the exact resolution you need—straight from the same Magic Copy mode.

- **Two effortless entry paths:**
  - **Single-click any embedded image:** When Magic Copy is active, hovering over an embedded raster image shows a soft outline and subtle pixel-size badge (e.g., `1600×920 px`). Clicking opens the compact popover with access to the **exact original embedded bytes** via LiteParse WASM `extractImages` (`new Uint8Array(img.bytes)` — lossless, zero re-compression).
  - **Drag a box over anything:** Works for vector diagrams, charts, multi-panel figures with captions/labels, or screenshots—rendering that exact crop cleanly via **`pdfjs-dist`** Canvas rendering (`background: "rgba(0,0,0,0)"` for transparent vs `"#ffffff"` for white).
- **Simple resolution selector:**
  - 3-way preset: **`Original`** *(embedded images only)* | **`Standard (150 DPI)`** | **`High-res (300 DPI)`**, showing live output dimensions (`W×H px`) so sharpness is obvious at a glance.
- **Copy & Download:**
  - **One-click Copy Image** (writes crisp `image/png` to the clipboard via `ClipboardItem` for reliable cross-browser pasting).
  - **Download** (preserves original format for embedded images; clean PNG or WebP choice for dragged box snapshots).
  - **Background toggle for vector figures:** Switch between white or transparent background when snapshotting vector diagrams/graphics.
- *(Kept out of v1 to stay focused: batch "Extract all images as ZIP" menu action — easy to add later using LiteParse's deduplicated `extractImages` metadata.)*

---

### 7. Easy Redact (True, Unrecoverable Redaction)

Drag boxes over sensitive details and export a genuinely unrecoverable PDF—no fake black rectangles, no leftover hidden text, no cloud uploads.

#### Workflow & Controls
- **Drag-to-redact boxes:** Draw solid opaque boxes directly over text, images, signatures, or form fields. Boxes remain editable (move, resize, delete, `Undo / Redo`) until export.
- **Smart repeat detection:** When a box covers text that also appears elsewhere in the document, a subtle pill offers **`Also redact N other matches`** so recurring names, emails, or IDs are caught in one click.
- **Safe filename default:** Exports with a `-redacted.pdf` suffix so originals are never accidentally overwritten.

#### True Unrecoverability Guarantees
- **Affected-page high-DPI rasterization (300 DPI, runs LAST in pipeline):**
  - Only pages containing redaction boxes are rendered onto an **opaque white canvas** (respecting Clean Scan, Smart Crop, and Rotate) with solid `#000000` rectangles burned directly into the pixels—then embedded as fresh lossless PNG images with **zero underlying text, vectors, clipped content, links, annotations, form fields, or OCR overlay**.
  - **Untouched pages stay crisp, selectable vector PDFs** (note: untouched pages that have a Smart Crop retain their non-destructive `CropBox` by design, while redacted pages are fully clipped to the visible cropped region before rasterizing).
- **Clean rebuild & metadata scrubbing (ON by default):**
  - Rebuilds the exported PDF from scratch via `@cantoo/pdf-lib`, wiping **incremental saves / hidden previous versions**, `/Info` metadata, XMP packet, bookmarks/outline, `PageLabels`, and embedded thumbnails (where redacted strings can otherwise leak).

#### Post-Export Verification ("Redaction Proof")
- Right after generating the final PDF bytes in memory, **re-parses the actual exported bytes with LiteParse WASM** (checking `text_items`, `annotations`, `form_fields`, `creator`/`producer`, and `doc_meta`).
- Displays a clear reassurance badge: **`✓ Verified: 0 leaks found in exported PDF`**, or immediately flags any page/field where a redacted string still appears (e.g., an unboxed occurrence on another page).

#### Reference: Affected-Page 300 DPI Redaction + Metadata Scrub + Leak Proof
```ts
// src/pdf/exportRedacted.ts
import { PDFDocument } from "@cantoo/pdf-lib";
import type { LiteParse } from "@llamaindex/liteparse-wasm";
import type { NormRect } from "../state/types";

export interface RedactExportPage {
  renderToCanvas: (dpi: number, background: string) => Promise<HTMLCanvasElement>;
  copyUntouchedInto: (outDoc: PDFDocument) => Promise<void>;
  widthPt: number;
  heightPt: number;
  redactions: NormRect[];
}

export async function exportAndVerifyRedactedPdf(
  pages: RedactExportPage[],
  redactedStrings: string[],
  liteParse: LiteParse
): Promise<{ bytes: Uint8Array; leaks: string[] }> {
  // Always assemble into a brand-new PDFDocument (wipes incremental saves, XMP, Outlines, PageLabels)
  const out = await PDFDocument.create();
  out.setTitle("");
  out.setAuthor("");
  out.setSubject("");
  out.setKeywords([]);
  out.setCreator("");
  out.setProducer("");

  for (const p of pages) {
    if (p.redactions.length === 0) {
      await p.copyUntouchedInto(out);
      continue;
    }
    const canvas = await p.renderToCanvas(300, "#ffffff");
    const ctx = canvas.getContext("2d")!;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000000";
    for (const r of p.redactions) {
      ctx.fillRect(
        Math.floor(r.x * canvas.width),
        Math.floor(r.y * canvas.height),
        Math.ceil(r.width * canvas.width),
        Math.ceil(r.height * canvas.height)
      );
    }

    const pngBlob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error("Redaction PNG encode failed"))), "image/png")
    );
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const img = await out.embedPng(pngBytes);
    const outPage = out.addPage([p.widthPt, p.heightPt]);
    outPage.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });

    // Free backing canvas memory immediately on large docs
    canvas.width = 0;
    canvas.height = 0;
  }

  const bytes = await out.save({ useObjectStreams: true });

  // Post-export proof: re-parse actual output bytes
  const check = await liteParse.parse(bytes);
  const haystack = [
    check.text,
    check.creator ?? "",
    check.producer ?? "",
    JSON.stringify(check.docMeta ?? {}),
    ...check.pages.flatMap((pg) => [
      ...(pg.annotations ?? []).map((a) => `${a.contents ?? ""} ${a.uri ?? ""} ${a.title ?? ""}`),
      ...(pg.formFields ?? []).map((f) => JSON.stringify(f)),
    ]),
  ]
    .join("\n")
    .toLowerCase();

  const leaks = [...new Set(redactedStrings.map((s) => s.trim()).filter((s) => s.length >= 2))].filter((s) =>
    haystack.includes(s.toLowerCase())
  );

  return { bytes, leaks };
}
```

- *(Kept out of v1 to stay focused: separate search-and-redact text box, full-doc flatten toggle, black-vs-white color picker.)*

---

### 8. Make Scanned PDFs Searchable (Invisible OCR Layer)

Turn scanned, image-only PDFs into fully searchable, selectable documents 100% locally—no cloud uploads or page caps.

#### Entry Points (Zero Extra Toolbar Clutter)
- **Inline from Search (Feature 2):** Clicking the *"N scanned pages weren't searched — Make searchable"* notice starts OCR directly on those pages.
- **Subtle per-document badge:** When `isComplex()` detects scanned pages on a document group, displays a compact action (e.g., `Make searchable (12 pages)`).

#### Selective Processing & Model Reuse
- **Smart page targeting:** Runs OCR **only on pages flagged by LiteParse `isComplex()`** (`scanned`, `no-text`, `sparse-text`, `garbled`), leaving born-digital pages completely untouched and crisp.
- **Shared `PP-OCRv6_tiny` cache:** Reuses the exact same lazy-cached **~6.15 MB** Apache-2.0 model from Magic Copy (6a) (50+ languages, no duplicate download), with optional prompt to fetch Apache-2.0 `PP-OCRv5` script packs (Arabic, Cyrillic, Korean, Devanagari, etc.) when needed.
- **Progressive & cancellable:** Streams progress page by page inside a Web Worker with a **`Cancel`** button; already-completed pages immediately become searchable and highlightable right inside `pdfDoco`.
- **Clean Scan invalidation:** If Clean Scan (Feature 9) is later toggled or changed on an OCR'd page, marks that page's `ocrOverlay` as `ocrStale = true` and prompts to re-OCR.

#### Export Behavior & Reference Snippet
Embeds an **invisible, aligned text layer** using PDF operator `3 Tr` (invisible text) and horizontal scaling `Tz` so `Ctrl+F`, text selection, copy/paste, and screen readers align accurately over the original scan while visual appearance stays identical. Standard PDF Helvetica (WinAnsi) fails on accented/non-Latin characters—so embed a **lazy subsetted Unicode TTF font via `@cantoo/fontkit`** (e.g., Noto Sans subset / IBM Plex Sans subset for Latin+Cyrillic+Greek, CJK font only if needed).

```ts
// src/pdf/invisibleOcrLayer.ts
import {
  PDFDocument,
  PDFPage,
  PDFName,
  pushGraphicsState,
  popGraphicsState,
  beginText,
  endText,
  setTextRenderingMode,
  TextRenderingMode,
  PDFOperator,
  PDFNumber,
  PDFHexString,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import type { OcrLine } from "../state/types";

export async function embedInvisibleOcrLayer(
  doc: PDFDocument,
  page: PDFPage,
  lines: OcrLine[],
  unicodeFontBytes: Uint8Array
): Promise<void> {
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(unicodeFontBytes, { subset: true });
  const fontKey = doc.context.nextRef ? (page.node.newFontDictionary(font.name, font.ref) as PDFName) : undefined;
  if (!fontKey) return;

  const { width: pageW, height: pageH } = page.getSize();
  const ops = [
    pushGraphicsState(),
    setTextRenderingMode(TextRenderingMode.Invisible), // emits "3 Tr"
    beginText(),
  ];

  for (const line of lines) {
    const clean = line.text.trim();
    if (!clean) continue;

    // Convert normalized top-left viewport bbox → bottom-left PDF points
    const boxW = Math.max(1, line.bbox.width * pageW);
    const boxH = Math.max(1, line.bbox.height * pageH);
    const x = line.bbox.x * pageW;
    const y = pageH - (line.bbox.y + line.bbox.height) * pageH + boxH * 0.15;

    const fontSize = Math.max(1, boxH * 0.85);
    const measuredW = Math.max(0.1, font.widthOfTextAtSize(clean, fontSize));
    const hScalePct = Math.min(400, Math.max(25, (boxW / measuredW) * 100));

    ops.push(
      PDFOperator.of("Tf" as any, [fontKey, PDFNumber.of(fontSize)]),
      PDFOperator.of("Tz" as any, [PDFNumber.of(hScalePct)]),
      PDFOperator.of("Tm" as any, [
        PDFNumber.of(1), PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(1),
        PDFNumber.of(x), PDFNumber.of(y),
      ]),
      PDFOperator.of("Tj" as any, [font.encodeText(clean) as unknown as PDFHexString])
    );
  }

  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}
```
*(Note: skipped on any page that also contains redactions in Feature 7. Verify exact `@cantoo/pdf-lib` operator typing and `font.encodeText` / `newFontDictionary` API during Phase 3 unit tests.)*

- *(Kept out of v1 to stay focused: "Force OCR on all pages" override, custom `-searchable.pdf` suffix rules — uses standard export unless overridden.)*

---

### 9. Clean Scan (Deskew & Whiten)

Turn crooked, shadowy phone scans and grey flatbed pages into crisp, clean documents—100% locally with zero ML model downloads.

#### Entry Points & Scope
- **Contextual surfacing (no clutter on digital PDFs):** Appears when LiteParse `isComplex()` detects scanned/image-backed pages, or via the selection bar / page menu.
- **Scope:** `This page` | `Selected pages (N)` | `Whole doc` — strictly processes **scanned/image-backed pages only**, never accidentally rasterizing crisp born-digital vector pages.
- **Non-destructive until export:** Preview changes live with full `Undo / Redo`. Cleaned rasters are cached by `(pageId, cleanScan.revision)` so Smart Crop, Magic Copy, Redact, and OCR align seamlessly to the deskewed image; changing settings releases old `ImageBitmap`s promptly.

#### Simple Controls & Visual Feedback
- **3 presets (no slider cockpit):**
  - **`Auto Clean` (default):** Straightens tilted pages and removes grey shadows to a clean white background while keeping color stamps, logos, and blue-ink signatures intact.
  - **`Crisp B&W`:** High-contrast black & white — smallest file size and sharpest printed text for forms, invoices, and OCR.
  - **`Color Enhanced`:** Lifts uneven lighting/shadows while preserving full color fidelity (receipts, IDs, charts).
- **Auto-straighten (deskew):** Enabled by default with a single toggle to disable when not needed.
- **Interactive before/after split slider:** Lets users inspect the cleaned page side by side against the raw scan before applying.

#### Synergy with OCR & Smart Crop
- **Direct handoff to Feature 8:** After cleaning scans, offers a concise **`Make searchable now`** action so `PP-OCRv6_tiny` runs on the straightened, high-contrast images for noticeably better accuracy. Changing Clean Scan later marks existing `ocrOverlay` as `ocrStale = true`.
- Pairs naturally with **Smart Crop (Feature 5)** for trimming dark scanner borders after deskewing.
- *(Kept out of v1 to stay focused: manual brightness/contrast sliders, manual ±10° angle override, forcing cleanup on born-digital pages.)*

#### Browser Tech
- **Pure Canvas 2D / Web Worker processing (zero extra dependencies or model downloads):**
  - **Deskew:** Fast projection-profile / horizontal-edge variance sweep over a downscaled grayscale copy (e.g., `-10°` to `+10°` coarse-to-fine).
  - **Shadow removal & whitening:** Local background-illumination estimation + adaptive normalization/thresholding (`Crisp B&W`) and gentle color-preserving levels (`Auto Clean` / `Color Enhanced`).

---

## License & Attribution Compliance Matrix

Every bundled library, font, and lazily downloaded ML weight is verified to be compatible with distributing **`pdfDoco` under the MIT License** (matching `TimeDoco`).

### Verified Permissive Stack

| Component | Version / Source | SPDX License | Compliance Obligation |
| --- | --- | --- | --- |
| **`pdfDoco`** | First-party | **MIT** | Ship root `LICENSE`. |
| **`react`**, **`react-dom`**, **`vite`**, **`tailwindcss`**, **`typescript`** | npm | **MIT** | Standard copyright notice in `THIRD_PARTY_NOTICES.md`. |
| **`pdfjs-dist`** | `6.5.438` | **Apache-2.0** | Include Apache-2.0 license text & attribution. |
| **`@llamaindex/liteparse-wasm`** | `2.26.0` | **Apache-2.0** *(PDFium: Apache-2.0 / BSD-3-Clause)* | Include Apache-2.0 license text & PDFium notice. |
| **`@cantoo/pdf-lib`**, **`@cantoo/fontkit`** | `2.11.1` / `2.0.12` | **MIT** | Retain copyright & permission notice. |
| **`fflate`**, **`minisearch`**, **`temml`**, **`page-flip`** | `0.8.4` / `7.2.0` / `0.14.1` / `2.0.7` | **MIT** | Retain copyright & permission notices. |
| **`@dnd-kit/core`**, **`@dnd-kit/sortable`** | `6.3.1` / `10.0.0` | **MIT** | Retain copyright & permission notices. |
| **`onnxruntime-web`**, **`ppu-paddle-ocr`** | `1.31.1` / `6.12.0` | **MIT** | Retain copyright & permission notices. |
| **`diff-match-patch`** *(or `diff`)* | `1.0.5` *(or `9.0.0`)* | **Apache-2.0** *(or BSD-3-Clause)* | Include matching license notice. |
| **`pixelmatch`** | `8.0.0` | **ISC** | Retain copyright & ISC notice. |
| **`@fontsource/ibm-plex-sans`**, **`@fontsource/ibm-plex-mono`** | `5.3.1` / `5.3.2` | **OFL-1.1** | Include SIL Open Font License 1.1 text; no renaming reserved font names if modified. |
| **`PP-OCRv6_tiny`**, **`PP-OCRv5`**, **`SLANet_plus`** weights | PaddlePaddle / PaddleOCR (`snowfluke/ppu-paddle-ocr-models` mirror) | **Apache-2.0** | Ship Apache-2.0 `LICENSE` alongside mirrored weights; attribute PaddlePaddle / PaddleOCR. |
| **`pix2text-mfr-int8`** weights | Breezedeus / Microsoft TrOCR (`snowfluke/ppu-paddle-ocr-models` mirror) | **MIT** | Retain both **Copyright (c) 2024 Breezedeus** and **Copyright (c) Microsoft Corporation (TrOCR initial weights)** notices alongside mirrored weights. |

### Explicitly Excluded / Do-Not-Use Models
Guardrail for contributors — do **not** integrate or bundle these weights without changing project licensing:
- **`llamaindex/OCRia-nano` (OCRia-nano-1.5 & LayoutNet):** **Modified OpenRAIL-M (non-open-source)** — Attachment A §2(c) explicitly prohibits *"Competing Service"* (any software/service offering document parsing, OCR, or text/table extraction) **regardless of revenue or funding**, §2(a)–(b) restricts organizations with >\$2M revenue/funding, and §4/§5 require pass-through terms and share-alike.
- **`aloudreader/texlet` & `alephpi/FormulaNet` (Texo):** **AGPL-3.0** — copyleft obligations incompatible with keeping `pdfDoco` permissively MIT-licensed.

### Compliance Checklist
1. Ship root `LICENSE` (MIT) and generated **`THIRD_PARTY_NOTICES.md`** covering all npm packages, fonts, and ML weights above.
2. Mirror pinned model binaries alongside each upstream `LICENSE` file and a `sha256.json` manifest.
3. Expose a quiet **Licenses** link inside the app's About/Privacy modal (plus cached model manager).

---

## Suggested Phased Roadmap

To keep shipping momentum high and the UX crisp at every milestone:

- **Phase 1 — Core Workspace (Zero ML Downloads):**
  - App shell (React 19 + TS + Vite + Tailwind), `InYourOwnBrowser` design tokens (`IBM Plex`, light/dark, keyboard shortcuts, PWA base), 3-engine setup (`pdfjs-dist`, lazy `@llamaindex/liteparse-wasm`, `@cantoo/pdf-lib`), shared `coords.ts` & state store.
  - **1. Cross-Document Page Organizer** (merge, reorder, rotate, split, delete, Undo/Redo, images-as-pages, outline/link rebuild, ZIP/PDF export).
  - **2. Cross-Document Search** (`emitWordBoxes: true`, hybrid exact + fuzzy, live `DocGroup` projection, "Select matching pages", `isComplex()` scan notice).
  - **5. Smart Crop** (draggable handles, numeric insets, Auto-trim, live amber/red warnings, multi-page ghost bounds).
  - **6d. Easy Copy Image** (LiteParse raw bytes + `pdfjs-dist` transparent/white crops) & **6a (native-text portion)** inside Magic Copy popover.
- **Phase 2 — High-Value Differentiators:**
  - **3. Side-by-Side Viewer & Version Compare** (reflow-safe whole-doc Text Diff mapper, `pixelmatch` Visual Diff, smart anchor scroll lock, synced zoom, change stepper).
  - **7. Easy Redact** (selective 300 DPI burn-in rasterization, `@cantoo/pdf-lib` clean rebuild & metadata scrub, repeat-match pill, post-export LiteParse leak proof).
  - **9. Clean Scan** (pure Canvas deskew & whiten, 3 presets, before/after split slider, `ocrStale` invalidation).
  - **4. Self-Hostable Flipbook Builder** (`page-flip`, ZIP + single-HTML export with 25 MB warning, `pdfjs-dist` internal/external links, searchable text layer, edited/redacted PDF toggle, `<iframe>` snippet).
- **Phase 3 — Lazy Local ML & Heavy Extraction:**
  - **Shared `onnxruntime-web` worker & model cache manager** (SHA-256 verification, COOP/COEP auto-threading, pinned model mirror).
  - **6a (OCR) & 8. Make Scanned PDFs Searchable** (`ppu-paddle-ocr` + `PP-OCRv6_tiny` ~6.15 MB, optional `PP-OCRv5` packs, invisible `3 Tr` + `Tz` + subsetted Unicode font layer).
  - **6b. Robust Table Copy** (instant LiteParse blocks + visual fix-up editor + optional `SLANet_plus` ~7.4 MB upgrade).
  - **6c. Equation Copy** (`tex_math` zero-download tier + lazy `pix2text-mfr-int8` ~39.34 MB + Temml Word MathML / Google Docs high-DPI PNG).

*(Parking lot for future consideration: PDF X-Ray / Provenance badge via `doc_meta`, "Copy for AI" Markdown + local PII scrubber, Smart Split by blank page/keyword, Auto-Bookmarks outline builder, Target-Size Compressor, Ink-Saver dark-slide inverter.)*

---

## Open Questions / Verification Items During Build
- **Benchmark `PP-OCRv6_tiny` latency in browser:** Measure single-threaded WASM vs. cross-origin-isolated multi-threaded WASM vs. WebGPU on a typical laptop CPU for full-page scans vs. small Magic Copy crops (tune batching/progress UX accordingly).
- **Evaluate `SLANet_plus` accuracy & memory in browser:** Compare `SLANet_plus.onnx` (~7.4 MB) side-by-side against LiteParse's heuristic `extractBlocks` on borderless/merged real-world tables to verify it earns its download slot.
- **Select model mirror host:** Pick an `InYourOwnBrowser` Hugging Face repo vs. Cloudflare R2 bucket to host pinned weights + `LICENSE` files + `sha256.json`.
- **Verify Safari `ClipboardItem` Word MathML paste:** Test `copyEquationForWord` across Chrome, Edge, Firefox, and Safari pasting into Word desktop, Word for Web, OneNote, and LibreOffice Math.
- **Verify `@cantoo/pdf-lib` operator typing for `3 Tr`:** Confirm exact TypeScript typings for `PDFOperator` / `font.encodeText` / `newFontDictionary` when implementing Feature 8's invisible Unicode text layer.
- **Optional COOP/COEP headers on deploy:** Confirm Cloudflare Pages `_headers` config for multi-threaded WASM SIMD without breaking any external links or downloads.
