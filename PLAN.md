# pdfDoco — Product & Architecture Plan

A 100% client-side, privacy-first browser PDF tool in the `InYourOwnBrowser` family (alongside GitDoco and TimeDoco). Everything runs locally in the user's browser—no uploads, no accounts, no cloud dependencies.

## Guiding Principles

- **UX & simplicity first:** High-value features without option bloat, modal wizards, or cluttered permanent toolbars.
- **Sensible defaults & progressive disclosure:** Common workflows work in 1–2 clicks; secondary options appear only when relevant (e.g., on selection or hover).
- **Non-destructive & safe:** Edits operate on lightweight metadata/references until export. Instant `Undo / Redo` instead of nagging confirmation dialogs.
- **Local & fast:** Leverage WebAssembly and Web Workers where helpful (`@llamaindex/liteparse-wasm`, `pdf-lib`, etc.) while watching bundle size, memory, and first-load downloads.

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

## Open Questions / Architecture Notes
- Finalize single PDF rendering engine (avoid loading both PDFium/LiteParse WASM and PDF.js unless each provides unique value).
- Handling password-protected / encrypted PDFs gracefully across features.
- Performance & memory budget for large documents (lazy/virtualized thumbnail rendering).
