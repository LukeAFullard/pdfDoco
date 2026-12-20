# pdfDoco — Product & Architecture Plan

A 100% client-side, privacy-first browser PDF tool in the `InYourOwnBrowser` family (alongside GitDoco and TimeDoco). Everything runs locally in the user's browser—no uploads, no accounts, no cloud dependencies.

## Guiding Principles

- **UX & simplicity first:** High-value features without option bloat, modal wizards, or cluttered permanent toolbars.
- **Sensible defaults & progressive disclosure:** Common workflows work in 1–2 clicks; secondary options appear only when relevant (e.g., on selection or hover).
- **Non-destructive & safe:** Edits operate on lightweight metadata/references until export. Instant `Undo / Redo` instead of nagging confirmation dialogs.
- **Local & fast:** Leverage WebAssembly and Web Workers where helpful (`@llamaindex/liteparse-wasm`, `pdf-lib`, etc.) while watching bundle size, memory, and first-load downloads.

---

## Interface & Design System (`InYourOwnBrowser` Family)

`pdfDoco` should look and feel unmistakably related to **GitDoco** and **TimeDoco**: calm, fast, utilitarian, editorial paper-and-ink clarity with zero SaaS clutter or visual noise.

### Visual Language (Matching GitDoco & TimeDoco)
- **Typography (100% local / self-hosted — zero Google Fonts calls):**
  - **`IBM Plex Sans`** for UI, labels, and reading.
  - **`IBM Plex Mono`** (with `font-variant-numeric: tabular-nums`) for page numbers, pixel/DPI dimensions, crop insets, file sizes, change counts, and keyboard shortcuts.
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
- **Zero external tracking, fonts, or API calls inside the app** (mirroring TimeDoco's strict client-side app boundary).
- **PWA / offline-ready:** Works fully offline after first visit (and any lazily downloaded OCR/equation model caches locally in IndexedDB/Cache API).
- **Honest UI copy:** Clearly labels real limitations inline rather than hiding them (e.g., `CropBox` ≠ redaction; Google Docs doesn't accept pasted MathML equations; `Easy Redact` verifies zero leaks after export).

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
- **Best-effort metadata preservation:** Preserve PDF bookmarks/outline, hyperlinks, and basic metadata where feasible when merging and splitting.

#### Export Behavior
- **Single output:** Downloads directly as a PDF.
- **Multiple outputs (groups):** Offers one-click **Download all as ZIP**, alongside individual per-group download buttons directly on each group header.

#### Candidate Browser Tech
- **PDF reading / thumbnails / parsing:** `@llamaindex/liteparse-wasm` (also useful for downstream features) or `pdfjs-dist` for crisp progressive thumbnail rendering (evaluate during architecture phase to avoid shipping duplicate PDF renderers).
- **PDF mutation / rebuilding:** `pdf-lib` (handles merging, page copying, rotation, image embedding, and metadata cleanly client-side).
- **ZIP bundling:** `fflate` (tiny, fast, zero dependencies).
- **Drag & drop:** Lightweight accessible sortable library (e.g., `@dnd-kit`) or native pointer-based grid supporting multi-drag.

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
- **Bounding-box highlights in Quick Peek:** Uses LiteParse's per-item bounding boxes to highlight matched terms accurately directly over the rendered page preview.
- **Honest scan handling:** Uses LiteParse's `isComplex()` pre-check to spot image-only/scanned pages with no text layer. When present, displays a gentle non-blocking notice (e.g., *"3 scanned pages weren't searched"*) with a future hook to run local OCR.

#### Candidate Browser Tech
- **Text extraction & complexity check:** `@llamaindex/liteparse-wasm` running inside a background Web Worker right after files load (non-blocking).
- **Indexing & caching:** Indexed per source document + source page index so reordering, rotating, or grouping pages never triggers re-indexing.
- **Fuzzy search engine:** `MiniSearch` (~7 KB gzipped; fast incremental index supporting exact, prefix, and fuzzy queries across large multi-document corpora) paired with lightweight phrase/exact matching for quoted queries and snippet generation.

---

### 3. Side-by-Side Viewer & Version Compare (Diff)

Compare any two PDFs side by side with synchronized navigation and smart change highlighting—100% locally.

#### Entering Compare Mode (Zero Re-upload)
- Accessible via a single top-level `Compare` toggle alongside the organizer canvas.
- Automatically loads the two document groups when 2 are open; when 3+ are open, compact inline dropdowns on each pane header let users pick Document A / Document B, plus a quick **Swap (`A ↔ B`)** button and drop-to-load if a pane is empty.

#### Diff Modes
- **Text Diff (default):**
  - Whole-document reading-order diff (not naive page-1-vs-page-1), so adding a line that pushes a paragraph onto the next page highlights **only the new line**—position on the page doesn't trigger false diffs.
  - Strips repeated headers/footers *before* joining pages into one continuous text stream and normalizes whitespace/hyphenation across line and page breaks so reflowed paragraphs stay completely unhighlighted.
  - Maps removed/added/modified text directly back to LiteParse `(page, bbox)` coordinates to paint crisp highlights over both rendered PDFs (red for removed, green for added).
- **Visual Diff (single toggle):**
  - Fast Canvas pixel comparison at matching scale to catch changes text diff can't see—scans, diagrams, signatures, stamps, or pure layout shifts.

#### Scroll Sync & Zoom
- **Smart scroll lock (default when Diff is active):** Uses matching text anchors to keep corresponding content aligned across panes even when document lengths differ or paragraphs shift. Simple toggle to unlock free scrolling (or fall back to basic proportional/page lock when viewing without text anchors).
- **Zoom control:** Compact `- 100% +` / `Fit width` control with a single **link/unlock icon**—**synced by default**, clickable to switch to independent per-pane zoom.

#### Change Navigation
- **Floating change stepper:** Minimal pill (e.g., `‹ 3 of 14 changes ›`) that smoothly jumps and centers both panes on the previous/next change.
- *(Kept out of v1 to stay uncluttered: collapsible change-summary sidebar and Markdown/PDF diff report export — easy to add later if requested.)*

#### Candidate Browser Tech
- **Text & geometry extraction:** `@llamaindex/liteparse-wasm` (reusing already-extracted text items, bounding boxes, and repeated header/footer detection from Feature 2's worker cache).
- **Diff engine:** `diff-match-patch` (or `diff`) running inside a Web Worker so large contracts/reports never jank the UI.
- **Visual diff:** Offscreen/Canvas 2D pixel comparison (e.g. `pixelmatch` or simple thresholded RGBA diff) computed lazily for visible pages only.

---

### 4. Self-Hostable PDF Flipbook Builder

Convert any document group into a clean, zero-watermark, zero-tracking interactive flipbook users can download and host anywhere.

#### Export Formats
- **Static web folder (ZIP — default):** Pre-rendered WebP page images (JPEG fallback if needed) + `index.html` + tiny self-contained JS/CSS player. Fast instant load on desktop and mobile with zero PDF.js/WASM runtime overhead for visitors; works on any static host (GitHub Pages, Cloudflare Pages, Netlify, S3, plain web hosting).
- **Single-file HTML (optional toggle):** Bundles the player and inlined assets into one standalone `.html` file for small PDFs, emailing, or quick drop-in sharing.

#### Viewer Experience (Exported Flipbook)
- **Responsive layout:** Double-page spread on desktop (single front cover), single page on mobile; mouse drag, corner click, arrow keys, swipe, fullscreen, zoom, and thumbnail strip.
- **Live clickable links:** Preserves external URLs and internal page-to-page links (e.g., Table of Contents jumps) using LiteParse hyperlink annotations & bounding boxes as real `<a>` overlays.
- **Searchable / selectable text layer (optional):** Embeds lightweight text + bbox data from LiteParse so visitors can select, copy, and search inside the flipbook even with image-backed pages.
- **Download original PDF button (optional):** Toggleable control inside the exported viewer (includes the source PDF in the ZIP when enabled).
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

#### Candidate Browser Tech
- **Flipbook player:** Lightweight MIT-licensed library (e.g., `page-flip` / `StPageFlip`, zero dependencies) or minimal custom CSS 3D/Canvas curl player bundled cleanly as a static asset template.
- **Page rendering:** Pre-render pages via the app's single PDF rendering engine to WebP blobs (`canvas.toBlob("image/webp", q)`), packaged with `fflate` (reused from Feature 1).
- **Links & text layer:** `@llamaindex/liteparse-wasm` cached annotations, outlines, and text items with bounding boxes (reused from Features 2 & 3).

---

### 5. Smart Crop

Crop single pages, selected pages, or entire documents visually or numerically—with real-time warnings before you accidentally slice content.

#### Scope & Controls
- **Scope selector (reuses organizer selection):** `This page` | `Selected pages (N)` | `Whole doc` (auto-defaults to `Selected pages` when pages are selected).
- **Direct visual editing:** Draggable crop rectangle with corner and edge handles over the rendered page; outside region dims softly.
- **Compact numeric panel:** `Top / Right / Bottom / Left` margin-inset inputs with a single unit switcher (`mm` / `in` / `pt`), plus a **symmetry lock** toggle to mirror Left/Right or Top/Bottom while dragging.
- **One-click "Auto-trim margins":** Uses LiteParse `content_bounds` across the target scope with a small safe padding buffer (plus `Reset`).
- **Mixed page sizes:** Applying margin insets handles mixed page sizes/orientations predictably without surprising coordinate offsets.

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

#### Candidate Browser Tech
- **Bounds & collision detection:** `@llamaindex/liteparse-wasm` (`extractContentBounds`, `text_items` bboxes, figure/image bboxes, and repeated header/footer detection).
- **Applying crop:** `pdf-lib` (`page.setCropBox(...)`, respecting existing page rotation/MediaBox).

---

### 6. Magic Copy (Feature Group)

A unified, low-friction draw-a-box extraction toolkit right inside the PDF viewer. Every sub-feature plugs into the same lightweight floating popover so there are no separate mini-tools or cluttered toolbars.

#### 6a. Box-to-Text, Markdown & On-Demand Region OCR
- **Interaction:** Activate Magic Copy (toolbar icon or quick shortcut, e.g., `M`) and drag a box over any part of a page.
- **Floating popover beside the box:**
  - Primary one-click **Copy** button (remembers last chosen format; `Enter` / `Ctrl/Cmd+C` copies immediately).
  - Compact format switcher: **Plain text** (reading-order preserved) | **Markdown** (headings, lists, links, tables).
  - Optional collapsible **Preview** toggle to inspect or tweak text (especially helpful after OCR) before copying.
  - Popover stays intentionally expandable so additional Magic Copy outputs slot in cleanly.
- **Smart region-only OCR:**
  - If the drawn region contains little/no native text (scanned pages, images with text, garbled encodings), runs LiteParse's built-in **OCRia-nano-1.5** strictly on the *cropped region*—fast even inside large documents.
  - Lazy first-use download: prompts once to fetch and cache the **~7 MB Latin-only** model in browser storage (with an optional path to larger multi-script packs / LayoutNet later). Never bloats initial app load.
- **Tech notes:** `@llamaindex/liteparse-wasm` (`text_items` / `blocks` spatial filtering inside the drawn bbox, plus `OcriaNano` in a Web Worker for cropped raster OCR; cache model bytes in IndexedDB/Cache API).

#### 6b. Robust Table Copy & Visual Fix-Up Editor
A 3-tier extraction pipeline built for reliability on born-digital, borderless, and scanned tables—without turning the UI into a bloated spreadsheet app.

- **Auto-detection & entry (fits straight into Magic Copy popover):**
  - When a drawn box overlaps a detected table, the popover surfaces `Table (R×C)` with quick **Copy** (`CSV` / `Markdown` / `LaTeX` / `HTML`) and an **`Edit & fix`** button (users can also switch manually to Table mode if auto-detection misses an unusual table).
- **3-tier extraction strategy:**
  1. **Instant structural parse (default):** LiteParse `extractBlocks` (`kind: "table"` with per-cell bboxes) + `extractVectorGraphics` ruled lines for fast, zero-download accuracy on native PDFs.
  2. **Optional LayoutNet upgrade:** A single **`Try deeper detection`** button inside the editor runs LiteParse's **OCRia-nano-1.5 + LayoutNet** (learned multimodal table/layout model) lazily cached on demand for messy borderless or scanned tables. *(Verify exact WASM package size during architecture phase; full native package is ~55–60 MB.)*
  3. **Visual fix-up editor:** Shows the original cropped table image right alongside a compact editable grid so any parsing mistake takes seconds to fix:
     - **Draggable column/row split lines** drawn directly over the table image (add/remove/drag lines to re-bucket cells live).
     - **Inline cell editing** (fix typos or OCR glitches) + simple **add/delete row or column**.
     - **`First row is header`** toggle + clean whitespace/line-break normalization for wrapped multi-line cells.
- **Output formats (Copy AND Download):**
  - **CSV** (RFC 4180 properly quoted/escaped).
  - **Markdown** (aligned pipe table, escaped `|`, multiline-safe).
  - **LaTeX** (clean `booktabs`-ready `tabular`, properly escaping `%`, `&`, `$`, `_`, `#`, `{`, `}`, `~`, `^`, `\`).
  - **HTML** (clean semantic `<table><thead><tbody><tr><th><td>`, properly escaped).
- *(Kept out of v1 to stay focused: TSV preset, colspan/rowspan merging, multi-page table stitching — revisit only if real-world testing demands them.)*

#### 6c. Equation Copy (LaTeX, Microsoft Word & Google Docs)
Convert any highlighted formula into clean LaTeX, a native editable Word equation, or a crisp Google Docs-ready image—100% locally.

- **2-tier MIT-safe recognition pipeline:**
  1. **Zero-download embedded math (default first pass):** Uses LiteParse's built-in `tex_math` extractor to pull exact LaTeX straight from embedded math fonts on born-digital TeX PDFs (e.g., arXiv papers, textbooks) in milliseconds.
  2. **Lazy visual OCR fallback:** When a region is scanned, image-based, or uses non-TeX fonts, prompts once to download and browser-cache **`breezedeus/pix2text-mfr-1.5` ONNX** (MIT, ~114 MB fp32; evaluate int8 quantization during build to shrink download closer to ~35–55 MB). Chosen over `inYourOwnBrowser/rapid-latex-ocr-onnx` (MIT, ~171 MB, older `pix2tex`) for stronger accuracy and smaller size, and over `aloudreader/texlet` (~20.6 MB int8) to avoid AGPL-3.0 license conflicts.
- **Popover UX (plugs into Magic Copy):**
  - Switch to **`Equation`** inside the Magic Copy popover.
  - **Editable LaTeX + live preview:** Shows the recognized LaTeX in a compact editable input right beside a live rendered preview (via **Temml**), so users can spot and fix any OCR typo instantly before copying.
- **Outputs (Copy & Download):**
  - **Copy LaTeX** (plain expression, with a small optional `$` / `$$` wrap toggle).
  - **Copy for Word** (converts LaTeX → Presentation MathML via **Temml** and writes clipboard markup so pasting into Microsoft Word yields a **native, editable Word Equation** with no add-ins; also works in PowerPoint/OneNote/LibreOffice Math).
  - **Copy for Google Docs** (renders a crisp high-DPI transparent PNG onto the clipboard, with a concise inline tooltip noting honestly that Google Docs does not support pasting native MathML equations yet).
  - **Download SVG / PNG** (clean vector/raster export for slides, docs, or web pages).
- **Candidate Browser Tech:**
  - **LaTeX → MathML & preview:** `temml` (~50 kB, fast native MathML output, much lighter than MathJax).
  - **ONNX inference:** `onnxruntime-web` (WASM + optional WebGPU) inside a Web Worker; model cached via IndexedDB/Cache API.

#### 6d. Easy Copy Image (Click Embedded or Snapshot Region)
Copy or download photos, vector charts, and figures cleanly at the exact resolution you need—straight from the same Magic Copy mode.

- **Two effortless entry paths:**
  - **Single-click any embedded image:** When Magic Copy is active, hovering over an embedded raster image shows a soft outline and subtle pixel-size badge (e.g., `1600×920 px`). Clicking opens the compact popover with access to the **exact original embedded bytes** (lossless, zero re-compression).
  - **Drag a box over anything:** Works for vector diagrams, charts, multi-panel figures with captions/labels, or screenshots—rendering that exact crop cleanly via the same Magic Copy popover (`Text` | `Table` | `Equation` | `Image`).
- **Simple resolution selector:**
  - 3-way preset: **`Original`** *(embedded images only)* | **`Standard (150 DPI)`** | **`High-res (300 DPI)`**, showing live output dimensions (`W×H px`) so sharpness is obvious at a glance.
- **Copy & Download:**
  - **One-click Copy Image** (writes crisp `image/png` to the clipboard via `ClipboardItem` for reliable cross-browser pasting).
  - **Download** (preserves original format for embedded images; clean PNG or WebP choice for dragged box snapshots).
  - **Background toggle for vector figures:** Switch between white or transparent background when snapshotting vector diagrams/graphics.
- *(Kept out of v1 to stay focused: batch "Extract all images as ZIP" menu action — easy to add later using LiteParse's deduplicated `extractImages` metadata.)*
- **Candidate Browser Tech:** `@llamaindex/liteparse-wasm` (`extractImages` for bboxes, intrinsic dimensions, rotation, format, and original bytes) + offscreen Canvas rendering for DPI-scaled box snapshots and transparent/white background control.

---

### 7. Easy Redact (True, Unrecoverable Redaction)

Drag boxes over sensitive details and export a genuinely unrecoverable PDF—no fake black rectangles, no leftover hidden text, no cloud uploads.

#### Workflow & Controls
- **Drag-to-redact boxes:** Draw solid opaque boxes directly over text, images, signatures, or form fields. Boxes remain editable (move, resize, delete, `Undo / Redo`) until export.
- **Smart repeat detection:** When a box covers text that also appears elsewhere in the document, a subtle pill offers **`Also redact N other matches`** so recurring names, emails, or IDs are caught in one click.
- **Safe filename default:** Exports with a `-redacted.pdf` suffix so originals are never accidentally overwritten.

#### True Unrecoverability Guarantees
- **Affected-page high-DPI rasterization (300 DPI):**
  - Only pages containing redaction boxes are rendered onto an opaque canvas with solid redaction rectangles burned directly into the pixels—then embedded as fresh images with **zero underlying text, vectors, clipped content, links, annotations, or form fields**.
  - **Untouched pages stay crisp, selectable vector PDFs.**
  - If a redacted page also has a Smart Crop (`CropBox`), render only the visible cropped area so cropped-out data cannot survive behind the page image.
- **Clean rebuild & metadata scrubbing (ON by default):**
  - Rebuilds the exported PDF from scratch via `pdf-lib`, wiping **incremental saves / hidden previous versions**, `/Info` metadata, XMP packet, bookmarks/outline, and embedded thumbnails (where redacted strings can otherwise leak).

#### Post-Export Verification ("Redaction Proof")
- Right after generating the final PDF bytes in memory, **re-parses the actual exported bytes with LiteParse** (checking text layer, metadata, annotations, and form fields).
- Displays a clear reassurance badge: **`✓ Verified: 0 leaks found in exported PDF`**, or immediately flags any page/field where a redacted string still appears (e.g., an unboxed occurrence on another page).

- *(Kept out of v1 to stay focused: separate search-and-redact text box, full-doc flatten toggle, black-vs-white color picker.)*

#### Candidate Browser Tech
- **Text lookup, repeat matching & leak check:** `@llamaindex/liteparse-wasm` (`text_items`, `doc_meta`, annotations, form fields, outlines).
- **Redacted page rasterization & clean rebuild:** Single PDF rendering engine → opaque 300 DPI Canvas (PNG/high-Q image) → fresh `pdf-lib` document assembly.

---

### 8. Make Scanned PDFs Searchable (Invisible OCR Layer)

Turn scanned, image-only PDFs into fully searchable, selectable documents 100% locally—no cloud uploads or page caps.

#### Entry Points (Zero Extra Toolbar Clutter)
- **Inline from Search (Feature 2):** Clicking the *"N scanned pages weren't searched"* notice starts OCR directly on those pages.
- **Subtle per-document badge:** When `isComplex()` detects scanned pages on a document group, displays a compact action (e.g., `Make searchable (12 pages)`).

#### Selective Processing & Model Reuse
- **Smart page targeting:** Runs OCR **only on pages flagged by LiteParse `isComplex()`** (`scanned`, `no-text`, `sparse-text`, `garbled`), leaving born-digital pages completely untouched and crisp.
- **Shared OCRia-nano-1.5 cache:** Reuses the exact same lazy-cached **~7 MB Latin-only** model from Magic Copy (6a) (no duplicate download), with an optional prompt to fetch the multi-script pack (CJK, RTL, world scripts) when needed.
- **Progressive & cancellable:** Streams progress page by page inside a Web Worker with a **`Cancel`** button; already-completed pages immediately become searchable and highlightable right inside `pdfDoco`.

#### Export Behavior
- Embeds an **invisible, aligned text layer** (PDF text-rendering mode `3`, scaled/positioned from each OCR line's bounding box while respecting page rotation & `CropBox`) directly into the exported PDF so `Ctrl+F`, text selection, copy/paste, and screen readers work in standard PDF viewers while the page appearance stays identical.
- *(Kept out of v1 to stay focused: "Force OCR on all pages" override, custom `-searchable.pdf` suffix rules — uses standard export unless overridden.)*

#### Candidate Browser Tech
- **Detection & OCR:** `@llamaindex/liteparse-wasm` (`isComplex()` + `OcriaNano` in Web Worker, reusing cached model bytes).
- **Invisible text layer embedding:** `pdf-lib` (using PDF content-stream operator `3 Tr` with standard/embedded Unicode font metrics scaled to match each OCR line bbox).

---

### 9. Clean Scan (Deskew & Whiten)

Turn crooked, shadowy phone scans and grey flatbed pages into crisp, clean documents—100% locally with zero ML model downloads.

#### Entry Points & Scope
- **Contextual surfacing (no clutter on digital PDFs):** Appears when LiteParse `isComplex()` detects scanned/image-backed pages, or via the selection bar / page menu.
- **Scope:** `This page` | `Selected pages (N)` | `Whole doc` — strictly processes **scanned/image-backed pages only**, never accidentally rasterizing crisp born-digital vector pages.
- **Non-destructive until export:** Preview changes live with full `Undo / Redo`.

#### Simple Controls & Visual Feedback
- **3 presets (no slider cockpit):**
  - **`Auto Clean` (default):** Straightens tilted pages and removes grey shadows to a clean white background while keeping color stamps, logos, and blue-ink signatures intact.
  - **`Crisp B&W`:** High-contrast black & white — smallest file size and sharpest printed text for forms, invoices, and OCR.
  - **`Color Enhanced`:** Lifts uneven lighting/shadows while preserving full color fidelity (receipts, IDs, charts).
- **Auto-straighten (deskew):** Enabled by default with a single toggle to disable when not needed.
- **Interactive before/after split slider:** Lets users inspect the cleaned page side by side against the raw scan before applying.

#### Synergy with OCR & Smart Crop
- **Direct handoff to Feature 8:** After cleaning scans, offers a concise **`Make searchable now`** action so OCRia-nano-1.5 runs on the straightened, high-contrast images for noticeably better accuracy.
- Pairs naturally with **Smart Crop (Feature 5)** for trimming dark scanner borders after deskewing.
- *(Kept out of v1 to stay focused: manual brightness/contrast sliders, manual ±10° angle override, forcing cleanup on born-digital pages.)*

#### Candidate Browser Tech
- **Pure Canvas 2D / Web Worker processing (zero extra dependencies or model downloads):**
  - **Deskew:** Fast projection-profile / horizontal-edge variance sweep over a downscaled grayscale copy (e.g., `-10°` to `+10°` coarse-to-fine).
  - **Shadow removal & whitening:** Local background-illumination estimation + adaptive normalization/thresholding (`Crisp B&W`) and gentle color-preserving levels (`Auto Clean` / `Color Enhanced`).

---

## Suggested Phased Roadmap

To keep shipping momentum high and the UX crisp at every milestone:

- **Phase 1 — Core Workspace (Zero ML Downloads):**
  - App shell & `InYourOwnBrowser` design tokens (`IBM Plex`, light/dark, keyboard shortcuts, PWA base).
  - **1. Cross-Document Page Organizer** (merge, reorder, rotate, split, delete, Undo/Redo, images-as-pages, ZIP/PDF export).
  - **2. Cross-Document Search** (hybrid exact + fuzzy, bounding-box highlights, "Select matching pages", `isComplex()` scan notice).
  - **5. Smart Crop** (draggable handles, numeric insets, Auto-trim, live amber/red warnings, multi-page ghost bounds).
  - **6d. Easy Copy Image** & **6a (native-text portion)** inside Magic Copy popover.
- **Phase 2 — High-Value Differentiators:**
  - **3. Side-by-Side Viewer & Version Compare** (whole-doc Text Diff with reflow normalization, Visual Diff, smart scroll lock, synced zoom, change stepper).
  - **7. Easy Redact** (selective 300 DPI rasterization, metadata/history wipe, repeat-match pill, post-export LiteParse leak proof).
  - **9. Clean Scan** (pure Canvas deskew & whiten, 3 presets, before/after split slider).
  - **4. Self-Hostable Flipbook Builder** (ZIP + single-HTML export, clickable links, searchable text layer, `<iframe>` snippet).
- **Phase 3 — Lazy Local ML & Heavy Extraction:**
  - **6a (OCR) & 8. Make Scanned PDFs Searchable** (shared lazy-cached `OCRia-nano-1.5` ~7 MB Latin-only + optional multi-script pack, invisible `3 Tr` text layer).
  - **6b. Robust Table Copy** (instant LiteParse blocks + visual fix-up editor + optional `LayoutNet` upgrade).
  - **6c. Equation Copy** (`tex_math` zero-download tier + lazy `breezedeus/pix2text-mfr-1.5` ONNX + Temml Word MathML / Google Docs PNG).

*(Parking lot for future consideration: PDF X-Ray / Provenance badge via `doc_meta`, "Copy for AI" Markdown + local PII scrubber, Smart Split by blank page/keyword, Auto-Bookmarks outline builder, Target-Size Compressor, Ink-Saver dark-slide inverter.)*

---

## Open Questions / Architecture Notes
- **Single PDF rendering engine:** Avoid shipping duplicate PDF renderers (evaluate LiteParse/PDFium WASM screenshot rendering vs. `pdfjs-dist` for crisp progressive thumbnails, zooming, and vector rendering speed/memory).
- **Lazy ML model budget & caching:** Keep initial app load lean—never bundle OCR/equation weights eagerly. Cache opted-in downloads in IndexedDB / Cache API with clear size display and a simple "Manage / clear cached models" link in settings:
  - `OCRia-nano-1.5` (Latin-only): ~7 MB (shared by Features 6a & 8).
  - `OCRia-nano-1.5` (full multi-script + `LayoutNet`): ~55–60 MB native (verify exact WASM size).
  - `breezedeus/pix2text-mfr-1.5` ONNX: ~114 MB fp32 (evaluate int8 quantization to cut size sharply).
- **Licensing discipline:** Keep bundled code and weights **MIT / Apache-2.0 compatible** (matching `TimeDoco`). Avoid `AGPL-3.0` weights such as `aloudreader/texlet` / `alephpi/FormulaNet` unless license terms are intentionally changed.
- **Tech stack decision:** Choose between **React 19 + TypeScript + Vite + Tailwind** (matching `TimeDoco`, well-suited for stateful canvas tools like Organizer, Table editor, Crop, Redact, and Compare) vs. vanilla ES Modules (matching `GitDoco`).
- **Encrypted / password-protected PDFs:** Graceful inline password prompt flow across parsing, preview, and export.
- **Memory & performance on large PDFs:** Virtualized/lazy thumbnail grid, Web Worker offloading for parsing/indexing/diff/deskew/OCR, and clear per-page cancellation.

