# pdfDoco — Product & Architecture Plan

A 100% client-side, privacy-first browser PDF tool in the `InYourOwnBrowser` family (alongside GitDoco and TimeDoco). Everything runs locally in the user's browser—no uploads, no accounts, no cloud dependencies.

> **Coding agents:** read [Checkpoints for Coding Agents](#checkpoints-for-coding-agents) before starting each phase. It lists the checks to run, when, and what to do with the result. Phase 4 (everyday tools and Privacy X-Ray) has its own full specification: [Phase 4 Specification](#phase-4-specification--everyday-tools--privacy-x-ray).

## Guiding Principles

- **UX & simplicity first:** High-value features without option bloat, modal wizards, or cluttered permanent toolbars.
- **Sensible defaults & progressive disclosure:** Common workflows work in 1–2 clicks; secondary options appear only when relevant (e.g., on selection or hover).
- **Non-destructive & safe:** Edits operate on lightweight metadata/references until export. Instant `Undo / Redo` instead of nagging confirmation dialogs.
- **Local & fast:** Leverage WebAssembly and Web Workers where helpful (`@llamaindex/liteparse-wasm`, `pdfjs-dist`, `@cantoo/pdf-lib`, `onnxruntime-web`) while watching bundle size, memory, and first-load downloads. Organizing and exporting never wait on the 8.4 MB LiteParse download: it loads on first need (search, crop, Magic Copy, Compare, Redact).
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
    - **Amber / Signal:** Header/footer crop notice, fuzzy search match, scanned-pages warning, redacted text still found elsewhere.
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

**Tools menu (Phase 4):** one quiet `Tools` button in the top bar opens the secondary tools (Remove blank pages, Page numbers & Bates, Privacy X-Ray, Keep my workspace). Each opens a right-side sheet beside the canvas, not a new view, so the 3 surfaces above stay the whole map of the app. The only Phase 4 control outside it is the `Smaller file` checkbox next to Download.

### Keyboard-First Ergonomics (Consistent with GitDoco)
- **`/` or `Ctrl/Cmd+K`:** Jump to cross-document Search.
- **`Space`:** Open/close Quick Peek on the active page.
- **`M`:** Activate Magic Copy (draw a box or click an embedded image).
- **`Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`:** Undo / Redo across edits, crops, cleanups, and redaction boxes.
- **`Esc`:** Close popover / exit active tool / clear selection.
- **Arrow keys:** Step pages in Quick Peek, changes in Compare, and spreads in Flipbook.
- **Scoping:** Single-key shortcuts (`/`, `Space`, `M`, arrows) are ignored while focus is in a text field, and `Space` only opens Quick Peek when a page has focus (never while a button has focus), so typing and native button behaviour are never hijacked.

### Privacy & Offline Posture
- **Zero external tracking, fonts, or API calls inside the app** (mirroring TimeDoco's strict client-side app boundary). Only explicitly opted-in, lazily downloaded ML model weights trigger outbound fetches—cached locally afterward.
- **PWA / offline-ready:** Works fully offline after first visit (and any lazily downloaded OCR/table/equation model caches locally in IndexedDB/Cache API).
- **Honest UI copy:** Clearly labels real limitations inline rather than hiding them (e.g., `CropBox` ≠ redaction; Google Docs doesn't accept pasted MathML equations; `Easy Redact` checks the exported file and says plainly when there was nothing it could verify).
- **Quiet "Licenses & Models" link** in the About/Privacy modal: shows third-party attributions (`THIRD_PARTY_NOTICES.md`) plus cached ML model sizes with one-click clear.

---

## Core Technical Architecture & Cross-Feature Data Model

### Frontend & Testing Stack
- **Framework & Build:** **React 19 + TypeScript + Vite + Tailwind CSS** (matching `TimeDoco`, well-suited for stateful canvas tools like Organizer, Table editor, Crop, Redact, and Compare).
- **Fonts:** Self-hosted `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` (zero CDN calls).
- **Testing:** **Vitest** (unit tests for coordinate math, diff mapping, table escaping, state reducers) + **Playwright** (E2E browser checks across Organize, Search, Compare, Flipbook, Crop, Redact, Magic Copy).
- **Hosting & Repo License:** **MIT License**, deployed as a static site on **Cloudflare Pages** or **GitHub Pages**.
  - *Hosting limit:* Cloudflare Pages caps each file at **25 MiB**. `liteparse_wasm_bg.wasm` is already **22.4 MiB** uncompressed (v2.26.0), so one version bump could break a deploy. CI checks every built file against the limit; if the wasm outgrows it, serve it from the same pinned mirror as the ML models (or deploy on GitHub Pages, 100 MB per file).

### Test Fixture Corpus & Budgets (Built Before Features)
Every feature is tested against one shared folder of real-world PDFs (`tests/fixtures/`, each with a note on its source and license):
- **Geometry:** pages with `/Rotate` 90/180/270, a non-zero `MediaBox` origin, an existing `CropBox` smaller than the `MediaBox`, mixed page sizes in one file.
- **Security & structure:** user-password and owner-password-only encrypted files, AcroForm forms, digitally signed files, files with incremental saves, linearized files, a file with a broken xref table.
- **Content:** born-digital text, scans without a text layer, scans *with* a scanner-made text layer, tables (ruled and borderless), TeX math, CJK text, a 500+ page file, a 200 MB image-heavy file.
- **Budgets (checked in CI with Playwright on a mid-range laptop profile):** first interactive paint < 2 s on a cold load without LiteParse; thumbnails for a 300-page PDF visible < 3 s; no tab crash on the 500-page and 200 MB fixtures; export of a 100-page merge < 5 s.

### 3-Engine PDF Core
Each engine has a single, clear responsibility so we never duplicate work or hit missing WASM APIs:

| Engine | License | Loading | Responsibility |
| --- | --- | --- | --- |
| **`pdfjs-dist`** | Apache-2.0 | Main bundle + worker | Fast interactive Canvas rendering (virtualized thumbnails, crisp zoom, transparent-background vector snapshots in 6d), PDF outline/bookmark reading, and internal link `dest` → page index resolution (Features 1 & 4 — `crates/liteparse-wasm/src/lib.rs` does not expose `outline` or internal link destinations). |
| **`@llamaindex/liteparse-wasm`** | Apache-2.0 | Lazy Web Worker (~8.4 MB gzipped), loaded on first need and cached by the service worker at that point (not precached on first visit) | Semantic & spatial parsing: `isComplex()` (per-page `needsOcr`, `fullPageImage`, `textLength`, `reasons`), `textItems` + `emitWordBoxes`, layout `blocks` (`table`, `merged_table`, `heading`, etc.), lossless embedded images (`extractImages: true` → `ParseResult.images`), `extractContentBounds`, `extractVectorGraphics`, `extractAnnotations` (`uri`), `extractFormFields`, and `docMeta` (`extractDocumentMetadata`, incl. `signatureCount`). |

**LiteParse API facts the features must respect (checked against the v2.26.0 type definitions):**
- **No TeX math in the WASM API.** The `tex_math` code is compiled into the `.wasm`, but no result field or block kind exposes it. Equation tier 1 (6c) is a spike, not a given; see 6c.
- **`keepHeadersFooters` only changes the `markdown` output.** It does not label or remove anything in `textItems`/word boxes. Features that need to know what is a header or footer use pdfDoco's own repeated-band detector (`src/pdf/headerFooter.ts`, see Feature 3).
- **Large files need `openBatchSession()`.** The wasm heap has a hard ceiling, and `parse()` holds the whole result in memory. Files over ~150 pages or ~50 MB are parsed in batches of 25 pages. Cross-page passes inside LiteParse only see their own batch, which is another reason header/footer detection is done in pdfDoco.
- **Embedded image bytes arrive as a JS `number[]`** (roughly 8× the memory of the raw bytes). Images are only ever extracted for one page at a time (`targetPages`), never for a whole document.
- **Coordinates are top-left, 72-DPI viewport space with the file's `/Rotate` applied.** They go through one adapter (`liteParseToSrc()` in `coords.ts`) into the canonical source space.
| **`@cantoo/pdf-lib`** + **`@cantoo/fontkit`** | MIT | Main / lazy export chunk | Maintained fork of upstream `pdf-lib@1.17.1` (unmaintained since 2021 and lacks decryption). Handles merging, splitting, page copying, `CropBox`, rotation, image embedding, AES-256/AES-128/RC4 decryption, `fflate` compression built-in, and Unicode font subsetting for invisible OCR layers (`3 Tr`). |

### Unified Lazy ML Runtime (`onnxruntime-web`)
All optional ML features share **one lazy-loaded `onnxruntime-web` (MIT) Web Worker** and **one IndexedDB/Cache API model store** with SHA-256 integrity verification and a "Manage / clear cached models" UI:

| Feature(s) | Model / Package | License | Download Size | Notes |
| --- | --- | --- | --- | --- |
| **6a (Region OCR) & 8 (Searchable PDF)** | `ppu-paddle-ocr` (MIT) + **`PP-OCRv6_tiny`** | Apache-2.0 | **~6.15 MB** (`det.ort` 1.80 + `rec.ort` 4.32 + `dict.txt` 0.03) | 50+ languages in one unified model. Plugs directly into LiteParse WASM's `ocrEngine` callback. Optional `PP-OCRv5` Apache-2.0 script packs for scripts outside v6 (Arabic, Cyrillic, Korean, Devanagari, etc.). |
| **6b Tier 2 (Deeper Table Structure)** | PaddleOCR **`SLANet_plus`** (PaddlePaddle's own ONNX export, `TABLE_MODEL_URL` in `ppu-paddle-ocr`) | Apache-2.0 | **~8 MB** | Opt-in wireless/borderless table structure recognition via the shared `onnxruntime-web` worker. Use the export `ppu-paddle-ocr` pins: the other `table/SLANet_plus.onnx` export on the same host is rejected by `onnxruntime-web` with a `ShapeInferenceError`. |
| **6c Tier 2 (Equation OCR)** | **`pix2text-mfr-int8`** (`FORMULA_MODEL` in `ppu-paddle-ocr`) | MIT | **~41 MB** (encoder + decoder + decoder-with-cache + tokenizer) | Pre-quantized TrOCR-based math recognizer (preserves Breezedeus + Microsoft TrOCR MIT notices). ~320 CPU ms per formula with the decoder cache. |

- **Reuse `ppu-paddle-ocr`'s table and formula code instead of writing it.** v6.12.0 already ships a `FormulaService` (encoder + greedy decoder with KV cache + tokenizer, reads a region of a canvas) and a SLANet table service. Neither is on the package's public `exports` in 6.12.0, and its public `recognizeDocument()` pipeline always loads a ~130 MB layout model, which is far too much for a region copy. Plan: ask upstream for public exports of the formula and table services; until then, vendor those MIT files (with their notice) into `src/vendor/ppu-paddle-ocr/`. This removes the riskiest hand-written ML code from 6b and 6c.
- **COOP/COEP hosting posture:** Single-threaded WASM SIMD works on **every** static host (including GitHub Pages with no custom headers). Multi-threaded WASM activates automatically when `self.crossOriginIsolated === true` (e.g., Cloudflare Pages / Netlify `_headers` setting `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`; on GitHub Pages, the `coi-serviceworker.js` that ships with `ppu-paddle-ocr` can turn isolation on). Cross-origin model downloads must come with CORS headers so they still load under `require-corp`. WebGPU acceleration is used automatically when available with silent fallback to WASM.
- **Model mirroring:** Mirror pinned model binaries (plus each upstream `LICENSE` file and SHA-256 manifest) under an `InYourOwnBrowser`-controlled Hugging Face repo or Cloudflare R2 bucket so third-party repo reorganizations never break downloads.

### Unified Non-Destructive State Model
Every feature reads and writes one canonical in-memory document state:

```ts
// src/state/types.ts

export type Rotation = 0 | 90 | 180 | 270;

/**
 * The ONE geometry space every stored box uses (redactions, OCR lines, search hits, word
 * boxes): normalized [0..1], top-left origin, on the ORIGINAL source page — its effective
 * CropBox (MediaBox when it has none) with NO rotation applied (neither the file's /Rotate
 * nor the user's). Rotating or re-cropping a page never rewrites a stored box; views and
 * exports project boxes on the fly through src/pdf/coords.ts.
 */
export interface SrcRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle in PDF user space (points, bottom-left origin; x/y may be non-zero). */
export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Crop insets in PDF points from each edge of the UNROTATED source box
 * (top = the box's PDF top edge). The crop UI converts to and from what the user sees
 * with visualToSourceInsets() / sourceToVisualInsets().
 */
export interface CropInsetsPt {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface SourcePageGeom {
  /** Effective CropBox (or MediaBox) in PDF user space — what a viewer shows at rotation 0. */
  box: PdfBox;
  /** The file's own /Rotate. */
  intrinsicRotation: Rotation;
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
  bbox: SrcRect;
  confidence: number;
}

export interface PageSignals {
  needsOcr: boolean;
  /** A single raster covers ≥90% of the page (LiteParse `fullPageImage`): it is a scan. */
  fullPageImage: boolean;
  /** Characters in the existing text layer (a scan with a scanner-made text layer is > 0). */
  textLength: number;
  reasons: string[];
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
  /** Read via pdfjs-dist on load (cheap; no LiteParse needed). Indexed by 0-based page. */
  pages: SourcePageGeom[];
  /** Indexed by 0-based page. Filled lazily by LiteParse `isComplex()`. */
  signals?: PageSignals[];
  /** Keyed by 0-based sourcePageIndex. Populated lazily by LiteParse worker. */
  liteParsePages: Map<number, unknown>;
  /** Read via pdfjs-dist getOutline() (LiteParse WASM does not emit outline). */
  outline: OutlineNode[];
  /** True when the file has an AcroForm (fillable fields). */
  hasForm: boolean;
  /** Digital signatures in the file; any export invalidates them. */
  signatureCount: number;
}

export interface PageRef {
  id: string;
  sourceId: string;
  sourcePageIndex: number;
  /** User rotation ON TOP OF the file's own /Rotate. Displayed = (intrinsic + rotation) % 360. */
  rotation: Rotation;
  crop?: CropInsetsPt;
  cleanScan?: CleanScanSpec;
  redactions: SrcRect[];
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
PDFs use a **bottom-left origin** in points, a box that may not start at `(0, 0)` (`CropBox`, falling back to `MediaBox`), and an intrinsic clockwise `/Rotate` (`0 | 90 | 180 | 270`). Browser overlays (Canvas, `pdfjs-dist` viewport, LiteParse `textItems` / `blocks` / images) use **top-left viewport coordinates with rotation already applied**.

**The rule:** every stored box is a `SrcRect` — normalized, top-left, on the **unrotated, uncropped source box** (see `src/state/types.ts`). Crop insets are stored against the same unrotated box. Nothing stored ever depends on the current crop or rotation, so rotating or re-cropping a page can never move a redaction or misalign an OCR line. Screens and exports convert through one pure module:

```ts
// src/pdf/coords.ts
import type { CropInsetsPt, PdfBox, Rotation, SrcRect } from "../state/types";

export type Insets = CropInsetsPt;
const UNIT_BOX: PdfBox = { x: 0, y: 0, width: 1, height: 1 };

/** Clockwise rotation as displayed: the file's /Rotate plus the user's. */
export const totalRotation = (intrinsic: Rotation, user: Rotation): Rotation =>
  ((intrinsic + user) % 360) as Rotation;

/**
 * Insets as the user sees them on the rotated page → insets on the unrotated source box.
 * PDF /Rotate turns the page clockwise. Checked with pdf.js 6.5.438: at /Rotate 90 the PDF
 * left edge is shown on top and the PDF top edge on the right.
 */
export function visualToSourceInsets(v: Insets, rot: Rotation): Insets {
  switch (rot) {
    case 0: return { ...v };
    case 90: return { top: v.right, right: v.bottom, bottom: v.left, left: v.top };
    case 180: return { top: v.bottom, right: v.left, bottom: v.top, left: v.right };
    case 270: return { top: v.left, right: v.top, bottom: v.right, left: v.bottom };
  }
}

/** Inverse of visualToSourceInsets, for showing stored insets in the crop panel. */
export function sourceToVisualInsets(s: Insets, rot: Rotation): Insets {
  switch (rot) {
    case 0: return { ...s };
    case 90: return { top: s.left, right: s.top, bottom: s.right, left: s.bottom };
    case 180: return { top: s.bottom, right: s.left, bottom: s.top, left: s.right };
    case 270: return { top: s.right, right: s.bottom, bottom: s.left, left: s.top };
  }
}

/**
 * Stored insets → the CropBox written on export. `src` is the source page's EFFECTIVE box
 * (its existing CropBox, else MediaBox) — the box pdf.js displays — never the raw MediaBox.
 */
export function insetsToCropBox(src: PdfBox, s: Insets): PdfBox {
  return {
    x: src.x + s.left,
    y: src.y + s.bottom, // PDF y grows upward, so the bottom inset moves the origin
    width: Math.max(1, src.width - s.left - s.right),
    height: Math.max(1, src.height - s.top - s.bottom),
  };
}

/** Turn a normalized rect clockwise by `rot` inside the unit square. */
function rotateRect(r: SrcRect, rot: Rotation): SrcRect {
  const { x, y, width: w, height: h } = r;
  switch (rot) {
    case 0: return { x, y, width: w, height: h };
    case 90: return { x: 1 - (y + h), y: x, width: h, height: w };
    case 180: return { x: 1 - (x + w), y: 1 - (y + h), width: w, height: h };
    case 270: return { x: y, y: 1 - (x + w), width: h, height: w };
  }
}

/** The cropped area as a normalized frame inside the unrotated source box. */
function cropFrame(src: PdfBox, crop?: Insets) {
  const l = (crop?.left ?? 0) / src.width;
  const t = (crop?.top ?? 0) / src.height;
  return {
    l,
    t,
    w: 1 - l - (crop?.right ?? 0) / src.width,
    h: 1 - t - (crop?.bottom ?? 0) / src.height,
  };
}

/** Stored rect → normalized rect on the visible page (cropped, then rotated). */
export function srcToView(r: SrcRect, src: PdfBox, crop: Insets | undefined, rot: Rotation): SrcRect {
  const f = cropFrame(src, crop);
  return rotateRect(
    { x: (r.x - f.l) / f.w, y: (r.y - f.t) / f.h, width: r.width / f.w, height: r.height / f.h },
    rot
  );
}

/** A rect drawn on the visible page → stored rect. Exact inverse of srcToView. */
export function viewToSrc(v: SrcRect, src: PdfBox, crop: Insets | undefined, rot: Rotation): SrcRect {
  const f = cropFrame(src, crop);
  const r = rotateRect(v, ((360 - rot) % 360) as Rotation);
  return { x: r.x * f.w + f.l, y: r.y * f.h + f.t, width: r.width * f.w, height: r.height * f.h };
}

/** Stored rect → PDF user space on the source box (for invisible text layers). */
export function srcToPdf(r: SrcRect, src: PdfBox): PdfBox {
  return {
    x: src.x + r.x * src.width,
    y: src.y + (1 - r.y - r.height) * src.height,
    width: r.width * src.width,
    height: r.height * src.height,
  };
}

/**
 * LiteParse (and pdf.js text content) rects: top-left 72-DPI viewport with the file's /Rotate
 * applied; pageW/pageH are that page's reported (rotated) size. Undo the intrinsic rotation.
 * Day-one check: confirm LiteParse measures from the CropBox, not the MediaBox (Open Questions).
 */
export function liteParseToSrc(r: PdfBox, pageW: number, pageH: number, intrinsic: Rotation): SrcRect {
  const view = { x: r.x / pageW, y: r.y / pageH, width: r.width / pageW, height: r.height / pageH };
  return viewToSrc(view, UNIT_BOX, undefined, intrinsic);
}

/** Normalized rect → pixels on a canvas of the given size. */
export function toPixels(r: SrcRect, w: number, h: number) {
  return { x: r.x * w, y: r.y * h, width: r.width * w, height: r.height * h };
}
```

**Required unit tests (Phase 1, before any feature uses the module):** `viewToSrc(srcToView(r))` returns `r` for all four rotations with and without crops; the inset functions round-trip; and a pdf.js parity test renders the geometry fixtures (rotated, non-zero origin, existing `CropBox`) and checks that a known PDF point lands where `srcToView` says it should.

### Deterministic Cross-Feature Transform & Export Order
Because all stored geometry lives in source space, most features are **page-dictionary edits that do not depend on each other's order**. Only two features touch pixels, and they have a fixed order.

**Page-dictionary edits (lossless, any order):**
- **Smart Crop (5):** writes `CropBox = insetsToCropBox(source box, crop)`.
- **Rotate (1):** writes `/Rotate = totalRotation(intrinsic, user)`.
- **Invisible OCR layer (8):** writes `3 Tr` text in source-box PDF space (`srcToPdf`). The viewer applies the CropBox and `/Rotate` on top, so the text stays aligned however the page is later cropped or rotated.

**Pixel steps (only on pages that need them):**
1. **Clean Scan (9) first:** replaces the scan image with the cleaned raster, drawn into the **same source box**. Deskew turns the content inside that frame; the frame itself does not move, so crop, rotation and stored boxes stay valid. Changing Clean Scan sets `ocrStale = true` on pages with pdfDoco OCR and offers to re-OCR. Smart Crop, Magic Copy and Redact all view and measure the cleaned page.
2. **Easy Redact (7) last:** on any page with `redactions.length > 0`, renders the visible page (cleaned + cropped + rotated) onto an opaque white canvas (300 DPI, capped by canvas size), burns solid `#000000` rectangles into the pixels, and builds a **new page** at the visible size with `/Rotate 0` and no CropBox. That page has zero original text, vectors, links, annotations or form fields. It gets an invisible text layer made only from words that do not touch any box, so it stays searchable. Then the document is rebuilt, `/Info` / XMP / `PageLabels` are scrubbed, and the leak check runs (Feature 7).

**Phase 4 adds a final, fixed tail to every export** (see [4.0](#40-shared-foundation-export-finalizer-tools-menu-state-additions)):
1. Stamps (page numbers / Bates, drawn on the final visible pages).
2. Document info.
3. Clean hidden data.
4. Smaller file.
5. Unreachable-object sweep.
6. One save.
7. Verification: the redaction leak check and the X-Ray check run on the exact bytes that download.

### Cross-Feature Consistency Rules
- **Search (2) + Organizer (1) + OCR (8):** Search index is keyed by `(sourceId, sourcePageIndex)` and projected dynamically onto active `DocGroup[]`—deleted pages disappear immediately, split/reordered pages report live group and page labels, and newly completed OCR lines index incrementally into `MiniSearch`.
- **Compare (3) + Organizer (1) + OCR (8):** Compares the **active edited `DocGroup` state** (honoring deletions, reorders, rotations, and completed OCR). If >50% of pages in either pane are un-OCR'd scans, shows a subtle one-click suggestion to switch to **Visual Diff** or run **Make Searchable**.
- **Flipbook (4) + Organizer (1) + Redact (7):** Renders current edited `DocGroup` pages (applying Clean Scan, Smart Crop, Rotate, and burned-in Redactions). Remaps internal links to surviving page indices within that group (dropping links targeting deleted pages). `Show Download PDF` bundles the **exported edited** group PDF (never the raw unredacted source!). Single-File HTML shows a soft warning above **~25 MB** (due to base64's +33% overhead) recommending the ZIP bundle instead.
- **Encrypted PDFs:** Inline password modal on load → password kept strictly in RAM → forwarded consistently to `pdfjs-dist`, `@llamaindex/liteparse-wasm`, and `@cantoo/pdf-lib`. Owner-password-only files (print/copy restrictions, no open password) load without a prompt. Exports are always unencrypted, and the export button says so in its caption (*"Exported copy has no password"*).
- **Forms (AcroForm):** `copyPages()` copies field widgets but not the document's `/AcroForm` dictionary, so merged forms silently break. On export pdfDoco rebuilds `/AcroForm` from the surviving widgets and renames clashing field names when two source forms are merged (`name` → `name_2`). Redacted pages never carry fields (see 7). If rebuilding fails for a file, show a quiet inline notice on that group: *"Form fields will be flattened in the export"*, and flatten them.
- **Digital signatures:** Any export changes the bytes, so existing signatures stop validating. When `signatureCount > 0`, the document header shows a quiet note: *"Signed PDF. Editing will invalidate the signature."* No modal.
- **Memory Hygiene:** Virtualized thumbnail grid, explicit `ImageBitmap.close()` and `pdfPage.cleanup()`, and worker task cancellation via `AbortController` / incrementing job generation IDs. Source bytes are **transferred** to workers (never copied), and each engine opens only the files it needs. LiteParse parses large files in 25-page batches (`openBatchSession()`) and frees each `ParseSession`. Embedded images are extracted one page at a time. Files over 500 MB show a gentle warning that the browser may run out of memory.
- **Text in non-spaced scripts:** All tokenizing (search index, diff, repeat detection) uses `Intl.Segmenter` word segmentation, so Chinese, Japanese and Thai text, which has no spaces, is searchable and diffable.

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
  - **Orientation:** phone photos carry an EXIF orientation flag that `embedJpg()` ignores, which would make pages sideways. Images are decoded with `createImageBitmap(file, { imageOrientation: "from-image" })`; when the flag says the photo is turned, the upright bitmap is re-encoded (JPEG q 0.92) before embedding. Correctly oriented JPEGs are embedded as-is (lossless).
  - **WebP:** `@cantoo/pdf-lib` embeds only PNG and JPEG, so WebP is converted through a canvas (PNG when it has transparency, else JPEG q 0.92).
  - **HEIC (iPhone photos):** only Safari can decode it. In Safari it is converted like WebP; elsewhere the drop zone explains in one line: *"HEIC photos can't be opened in this browser. Export them as JPEG first."*
- **Best-effort metadata, bookmark & link preservation:**
  - *Implementation pitfall:* `@cantoo/pdf-lib`'s `copyPages()` does **not** copy document `/Outlines` or remap internal `GoTo` link annotations to new page references.
  - **Fix:** Read bookmarks (`getOutline()`) and internal link destinations (`getAnnotations()` + `getPageIndex()`) via `pdfjs-dist` on load, then rebuild surviving outline entries and internal link annotations against a `Map<"sourceId:sourcePageIndex", newPageIndex>` during export (dropping entries whose target page was deleted). On a redacted export, bookmarks are still rebuilt, except any bookmark whose title contains redacted text; bookmark titles are part of the leak check (Feature 7).
  - **Forms and signatures:** see *Cross-Feature Consistency Rules*.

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
- **Fuzzy search engine:** `MiniSearch` (MIT, ~7 KB gzipped; fast incremental index supporting exact, prefix, and fuzzy queries) paired with lightweight phrase matching for quoted queries and snippet generation. MiniSearch's default tokenizer splits on spaces and would skip Chinese/Japanese/Thai entirely, so both index and query use a custom `tokenize` built on `Intl.Segmenter(undefined, { granularity: "word" })`, keeping only segments where `isWordLike` is true.
- **Hit geometry:** word boxes are converted once with `liteParseToSrc()` and stored as `SrcRect`, so highlights stay correct on rotated and cropped pages.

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
  - Running headers, footers and page numbers are removed *before* the pages are joined into one word stream, using pdfDoco's own repeated-band detector (`detectRunningBands()` below). LiteParse's `keepHeadersFooters` cannot do this: it only changes markdown output, and it only sees one batch at a time.
  - Diffs **words, not characters**: each distinct word becomes one symbol, so a 300-page document diffs in a fraction of a second and never hits `diff-match-patch`'s timeout and returns a half-finished diff.
  - **Reflow-safe comparison key:** whitespace is ignored, Unicode is NFKC-normalized, and **hyphens are ignored when comparing**. A word split across a line end (`docu-` / `ment`) is joined only when the hyphen really ends a line. So `self-` + `contained` at a line break in A matches `self-contained` mid-line in B, and reflowed paragraphs stay unhighlighted.
  - Maps removed/added words straight back to their stored `SrcRect` word boxes (a joined word keeps both halves' boxes, even across pages) to paint crisp highlights over both rendered PDFs (red for removed, green for added).
- **Visual Diff (single toggle):**
  - Fast Canvas pixel comparison (`pixelmatch`) at matching scale to catch changes text diff can't see—scans, diagrams, signatures, stamps, or pure layout shifts.

#### Scroll Sync & Zoom
- **Smart scroll lock (default when Diff is active):** Uses matching text anchors (equal runs from the diff) to keep corresponding content aligned across panes even when document lengths differ or paragraphs shift. Simple toggle to unlock free scrolling (or fall back to basic proportional/page lock when viewing without text anchors).
- **Zoom control:** Compact `- 100% +` / `Fit width` control with a single **link/unlock icon**—**synced by default**, clickable to switch to independent per-pane zoom.

#### Change Navigation
- **Floating change stepper:** Minimal pill (e.g., `‹ 3 of 14 changes ›`) that smoothly jumps and centers both panes on the previous/next change.
- *(Kept out of v1 to stay uncluttered: collapsible change-summary sidebar and Markdown/PDF diff report export — easy to add later if requested.)*

#### Reference: Running Header/Footer Detector (shared by Compare and Smart Crop)
```ts
// src/pdf/headerFooter.ts
import type { SrcRect } from "../state/types";

/** One text line, with its rect normalized in the page's READING orientation
 *  (srcToView with the file's intrinsic /Rotate, no crop), so "top" means the top of the text. */
export interface BandLine {
  text: string;
  rect: SrcRect;
}

/**
 * Flags running headers/footers: lines in the top or bottom band whose text recurs at about the
 * same height on at least 40% of pages (min. 3, so alternating odd/even book headers count).
 * Digits are ignored, so "Page 3 of 9" matches "Page 4 of 9". Runs over the whole document,
 * independent of LiteParse batching. Returns the flagged line indices for each page.
 */
export function detectRunningBands(pages: BandLine[][], band = 0.1): Set<number>[] {
  const key = (l: BandLine): string | null => {
    const zone = l.rect.y + l.rect.height <= band ? "top" : l.rect.y >= 1 - band ? "bottom" : null;
    if (!zone) return null;
    const sig = l.text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
    return sig ? `${zone}|${Math.round(l.rect.y * 50)}|${sig}` : null; // ~2% height buckets
  };

  const pagesWithKey = new Map<string, number>();
  for (const lines of pages) {
    for (const k of new Set(lines.map(key))) if (k) pagesWithKey.set(k, (pagesWithKey.get(k) ?? 0) + 1);
  }
  const minPages = Math.max(3, Math.ceil(pages.length * 0.4));
  return pages.map(
    (lines) =>
      new Set(
        lines.flatMap((l, i) => {
          const k = key(l);
          return k && (pagesWithKey.get(k) ?? 0) >= minPages ? [i] : [];
        })
      )
  );
}
```

#### Reference: Reflow-Safe Word Diff → Highlight Boxes
```ts
// src/diff/textDiffMapper.ts
import DiffMatchPatch from "diff-match-patch";
import type { SrcRect } from "../state/types";

export interface SourceWord {
  text: string;
  rect: SrcRect;
  /** True for the last word on its visual line (the next word starts a new line or page). */
  lineEnd: boolean;
}

export interface WordToken {
  /** Comparison key: NFKC, no whitespace, no hyphens. */
  key: string;
  /** Where to paint it; two entries when a hyphenated word was joined across lines/pages. */
  boxes: Array<{ pageIndex: number; rect: SrcRect }>;
}

const HYPHENS = /[-\u00AD\u2010\u2011]/g;
const compareKey = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").replace(HYPHENS, "");

/** Joins reading-order words (headers/footers already removed) into one token stream. */
export function buildTokens(pages: Array<{ pageIndex: number; words: SourceWord[] }>): WordToken[] {
  const flat = pages.flatMap((p) => p.words.map((w) => ({ ...w, pageIndex: p.pageIndex })));
  const out: WordToken[] = [];
  for (let i = 0; i < flat.length; i++) {
    const w = flat[i];
    const text = w.text.trim();
    if (!text) continue;
    const next = flat[i + 1];
    // Join "docu-" + "ment" only when the hyphen really ends a line and the next word is lowercase.
    if (text.endsWith("-") && w.lineEnd && next && /^\p{Ll}/u.test(next.text.trim())) {
      out.push({
        key: compareKey(text + next.text),
        boxes: [
          { pageIndex: w.pageIndex, rect: w.rect },
          { pageIndex: next.pageIndex, rect: next.rect },
        ],
      });
      i++;
      continue;
    }
    const key = compareKey(text);
    if (key) out.push({ key, boxes: [{ pageIndex: w.pageIndex, rect: w.rect }] });
  }
  return out;
}

/**
 * Encodes each distinct word as ONE UTF-16 code unit (skipping the surrogate block) so
 * diff-match-patch diffs words, not characters. Returns null past ~63k distinct words;
 * the caller then diffs page windows instead.
 */
function encodeWords(a: WordToken[], b: WordToken[]): [string, string] | null {
  const ids = new Map<string, number>();
  const encode = (tokens: WordToken[]): string | null => {
    const units: number[] = [];
    for (const t of tokens) {
      let id = ids.get(t.key);
      if (id === undefined) ids.set(t.key, (id = ids.size));
      let unit = 0x100 + id;
      if (unit >= 0xd800) unit += 0x800; // skip surrogates
      if (unit > 0xffff) return null;
      units.push(unit);
    }
    let s = "";
    for (let i = 0; i < units.length; i += 8192) s += String.fromCharCode(...units.slice(i, i + 8192));
    return s;
  };
  const ea = encode(a);
  const eb = encode(b);
  return ea !== null && eb !== null ? [ea, eb] : null;
}

/** Runs in the diff Web Worker; cancelled by terminating the worker (generation IDs). */
export function computeWordDiff(a: WordToken[], b: WordToken[]) {
  const encoded = encodeWords(a, b);
  if (!encoded) throw new Error("too-many-distinct-words"); // caller falls back to page windows

  const dmp = new DiffMatchPatch();
  dmp.Diff_Timeout = 0; // word-level input is small: never accept a truncated diff
  const diffs = dmp.diff_main(encoded[0], encoded[1], false);
  dmp.diff_cleanupSemantic(diffs);

  let ia = 0;
  let ib = 0;
  const removed: WordToken[] = [];
  const added: WordToken[] = [];
  const anchors: Array<{ a: WordToken; b: WordToken }> = [];
  for (const [op, chunk] of diffs) {
    const n = chunk.length; // one code unit per word
    if (op === -1) {
      removed.push(...a.slice(ia, ia + n));
      ia += n;
    } else if (op === 1) {
      added.push(...b.slice(ib, ib + n));
      ib += n;
    } else {
      if (n >= 8) anchors.push({ a: a[ia], b: b[ib] }); // long equal runs anchor scroll sync
      ia += n;
      ib += n;
    }
  }
  return { removed, added, anchors };
}
```

#### Browser Tech
- **Text & geometry extraction:** `@llamaindex/liteparse-wasm` (`emitWordBoxes: true`) reusing Feature 2's cache; header/footer removal by `detectRunningBands()`.
- **Diff engine:** `diff-match-patch` (Apache-2.0) running inside a Web Worker.
- **Visual diff:** `pixelmatch` (ISC) over lazily rendered Canvas 2D pages.

---

### 4. Self-Hostable PDF Flipbook Builder

Convert any document group into a clean, zero-watermark, zero-tracking interactive flipbook users can download and host anywhere.

#### Export Formats
- **Static web folder (ZIP — default):** Pre-rendered WebP page images (JPEG fallback if needed) + `index.html` + tiny self-contained JS/CSS player. Fast instant load on desktop and mobile with zero PDF.js/WASM runtime overhead for visitors; works on any static host (GitHub Pages, Cloudflare Pages, Netlify, S3, plain web hosting).
- **Single-file HTML (optional toggle):** Bundles the player and inlined assets into one standalone `.html` file for small PDFs, emailing, or quick drop-in sharing. Shows a soft warning above **~25 MB** (base64 adds +33% overhead) recommending the ZIP folder instead.

#### Viewer Experience (Exported Flipbook)
- **Responsive layout:** Double-page spread on desktop (single front cover), single page on mobile; mouse drag, corner click, arrow keys, swipe, fullscreen, zoom, and thumbnail strip. `page-flip` has no zoom of its own: zoom is a small custom layer (CSS transform on the open spread, with pan) that pauses flipping while zoomed.
- **Live clickable links:** Preserves external URLs **and** internal page-to-page links (e.g., Table of Contents jumps) read via **`pdfjs-dist`** (`getAnnotations()` + `getPageIndex()`)—since LiteParse WASM's `DocumentAnnotation` only exposes `uri`. Remaps internal targets to surviving edited group page indices (dropping targets that were deleted) and overlays real `<a>` tags. Link and text positions use the same `srcToView()` projection as the app, so they line up on cropped and rotated pages.
- **Searchable / selectable text layer (optional):** Embeds lightweight text + bbox data from LiteParse so visitors can select, copy, and search inside the flipbook even with image-backed pages.
- **Download original PDF button (optional):** Toggleable control inside the exported viewer—bundles the **current edited / redacted group PDF** (never the raw unredacted source bytes).
- **Web-friendly polish:** Hash deep-linking (`#page=5`) and generated `og:title` / `og:image` (cover page) social meta tags in `index.html`. Social sites only accept an **absolute** `og:image` URL, which pdfDoco cannot know, so the post-export helper has one optional *"Where will you host it?"* URL field. Filled in, `index.html` gets a full `og:image`/`og:url`. Left empty, `og:image` is omitted rather than written broken.
- **Zero watermarks, zero tracking, zero SaaS lock-in.**

#### Builder UX (Inside pdfDoco)
- **Live interactive preview:** Uses the exact same player as the exported bundle so what you see is what you host.
- **Minimal controls only:**
  - **Title** (pre-filled from group name / PDF metadata) & **Background theme** (`Light`, `Dark`, or custom color swatch).
  - **Quality preset:** `Small (Web)` / `Balanced` (default) / `Sharp` with a **live estimated export size** shown on the Download button.
  - **Simple toggles:** `Show Download PDF button`, `Include searchable text`, `Single HTML file`.
  - **Post-export helper:** Copy-ready `<iframe src="...">` embed snippet + one-line hosting note (also included as a tiny `README.txt` inside the ZIP), plus the optional hosting-URL field for social previews.
- *(Kept out of v1 to stay focused: ad/analytics fields, lead-gen gates, custom CSS editors, curl-vs-slide option menus.)*

#### Browser Tech
- **Flipbook player:** `page-flip` (MIT, zero runtime dependencies) bundled cleanly into the exported template, used in its **HTML mode** (`loadFromHTML`): each page is a `<div>` holding the page image plus absolutely positioned link `<a>`s and transparent text spans. Its canvas mode cannot host clickable links or selectable text. `page-flip` has had no release since 2022, so pin `2.0.7`, keep the integration behind one small adapter (`player/flip.ts`), and treat a swap to a maintained or tiny custom page-turn as acceptable if it breaks.
- **Page rendering & links:** `pdfjs-dist` (reflecting Clean Scan, Smart Crop, Rotate, and burned-in Redactions) exported to WebP blobs (`canvas.toBlob("image/webp", q)`), packaged with `fflate` (MIT).
- **Text layer:** `@llamaindex/liteparse-wasm` cached word/line bboxes (updated with OCR overlays when present).

---

### 5. Smart Crop

Crop single pages, selected pages, or entire documents visually or numerically—with real-time warnings before you accidentally slice content.

#### Scope & Controls
- **Scope selector (reuses organizer selection):** `This page` | `Selected pages (N)` | `Whole doc` (auto-defaults to `Selected pages` when pages are selected).
- **Direct visual editing:** Draggable crop rectangle with corner and edge handles over the rendered page; outside region dims softly.
- **Compact numeric panel:** `Top / Right / Bottom / Left` margin-inset inputs with a single unit switcher (`mm` / `in` / `pt`), plus a **symmetry lock** toggle to mirror Left/Right or Top/Bottom while dragging.
- **One-click "Auto-trim margins":** Uses LiteParse `contentBounds` (`extractContentBounds: true`) across the target scope with a small safe padding buffer (plus `Reset`).
- **Mixed page sizes, rotation & Clean Scan ordering:** The user drags and types insets as they see the page; they are stored against the unrotated source box (`visualToSourceInsets()`), so rotating a cropped page later keeps the same content visible. On mixed sizes, one set of visual insets is applied to each page's own box. On scanned pages with Clean Scan enabled, Smart Crop operates on the deskewed/cleaned image.

#### Smart Collision Warnings (No Nagging Modals)
- **Live color-coded outlines on the page:**
  - **Amber:** Running header/footer being clipped (often intentional), as found by `detectRunningBands()` (Feature 3).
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
- **Bounds & collision detection:** `@llamaindex/liteparse-wasm` (`extractContentBounds`, `textItems` boxes, figure/image boxes), all converted to source space with `liteParseToSrc()`; running header/footer detection by `detectRunningBands()`.
- **Applying crop:** `@cantoo/pdf-lib` (`page.setCropBox(...)` with `insetsToCropBox(sourceBox, crop)` from `src/pdf/coords.ts`, where `sourceBox` is the page's existing CropBox (else MediaBox), so non-zero origins, existing crops and rotation are all handled).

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
import { PaddleOcrService } from "ppu-paddle-ocr/web"; // the browser build lives on the /web subpath
import { loadVerifiedModel } from "../ml/modelStore"; // pdfDoco's SHA-256-checked IndexedDB/Cache API store

let ocrService: PaddleOcrService | null = null;

/** Loads PP-OCRv6 tiny from pdfDoco's own verified cache (files pinned in sha256.json). */
export async function ensurePaddleOcr(): Promise<PaddleOcrService> {
  if (ocrService) return ocrService;
  const [detection, recognition, charactersDictionary] = await Promise.all([
    loadVerifiedModel("pp-ocrv6-tiny/det"),
    loadVerifiedModel("pp-ocrv6-tiny/rec"),
    loadVerifiedModel("pp-ocrv6-tiny/dict"),
  ]); // each resolves to an ArrayBuffer
  ocrService = new PaddleOcrService({ model: { detection, recognition, charactersDictionary } });
  await ocrService.initialize();
  return ocrService;
}

export async function createLiteParseWithPaddleOcr(): Promise<LiteParse> {
  await initLiteParse();
  const engine = await ensurePaddleOcr();

  return new LiteParse({
    ocrEnabled: true,
    outputFormat: "markdown",
    emitWordBoxes: true,
    numWorkers: 1, // each active call holds one page raster; raise only with a worker pool
    ocrEngine: {
      /** `imageData` is a PNG of the page; return pixel boxes as [x1, y1, x2, y2]. */
      async recognize(imageData: Uint8Array, _width: number, _height: number, _lang: string) {
        // slice(): the view may point into wasm memory; give OCR its own exact-length buffer
        const res = await engine.recognize(imageData.slice().buffer, { flatten: true });
        return res.results.map((r) => ({
          text: r.text,
          bbox: [r.box.x, r.box.y, r.box.x + r.box.width, r.box.y + r.box.height] as [number, number, number, number],
          confidence: r.confidence,
        }));
      },
    },
  });
}
```
*(For region-only Magic Copy OCR, render just the drawn region with `pdfjs-dist` (`srcToView` → pixels) and pass that canvas to `engine.recognize(canvas, { flatten: true })` directly, skipping full-page rendering. Map the result boxes back to source space with `viewToSrc`.)*

#### 6b. Robust Table Copy & Visual Fix-Up Editor
A 3-tier extraction pipeline built for reliability on born-digital, borderless, and scanned tables—without turning the UI into a bloated spreadsheet app.

- **Auto-detection & entry (fits straight into Magic Copy popover):**
  - When a drawn box overlaps a detected table, the popover surfaces `Table (R×C)` with quick **Copy** (`CSV` / `Markdown` / `LaTeX` / `HTML`) and an **`Edit & fix`** button (users can also switch manually to Table mode if auto-detection misses an unusual table).
- **3-tier extraction strategy:**
  1. **Instant structural parse (default):** LiteParse `extractBlocks` (`kind: "table"` and `"merged_table"` with per-cell `bbox`, `colspan`, `rowspan`) + `extractVectorGraphics` ruled lines for fast, zero-download accuracy on native PDFs. On scanned pages without OCR, tier 1 has nothing to read, so the editor opens on tier 2 (after OCR) instead.
  2. **Optional deeper table AI (`SLANet_plus`, Apache-2.0):** A single **`Try deeper detection`** button inside the editor runs PaddleOCR **`SLANet_plus` (~8 MB, Apache-2.0)** via the shared `onnxruntime-web` worker (lazily cached on demand) to reconstruct messy borderless or scanned tables. Uses `ppu-paddle-ocr`'s table service (vendored until it is a public export) and the exact model export it pins (`TABLE_MODEL_URL`). SLANet returns row/column structure and cell boxes; cell text comes from the page's native words, or from PP-OCRv6 tiny on scans. Known limit (from upstream): borderless tables can lose columns, which is what the fix-up editor is for.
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
  1. **Zero-download embedded math (only if the spike succeeds):** LiteParse has a `tex_math` extractor for born-digital TeX PDFs (Computer Modern, Latin Modern, AMS, Euler, `tx`/`px` math fonts), and the code is compiled into the WASM build, **but v2.26.0 exposes no math field or block kind**. Before Phase 3, a short spike checks whether recovered TeX appears inside the `markdown` output for the TeX fixtures. If it does, tier 1 reads it from there; if not, tier 1 is dropped (or requested upstream) and every equation goes to tier 2.
  2. **Lazy visual OCR (always available):** When tier 1 has nothing (scanned, image-based, non-TeX fonts, or tier 1 dropped), prompts once to download and browser-cache pre-quantized **`pix2text-mfr-int8` ONNX** (MIT, **~41 MB** total). Runs through `ppu-paddle-ocr`'s `FormulaService` (encoder + greedy decoder with KV cache + tokenizer, ~320 CPU ms per formula; vendored with its MIT notice until it is a public export), so pdfDoco writes no decoder loop of its own. Formulas longer than 256 tokens come back empty; the popover then says *"Too long to read — select a smaller part"*. Preserves Breezedeus + Microsoft TrOCR copyright notices in `THIRD_PARTY_NOTICES.md`.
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
- **ONNX inference:** Shared `onnxruntime-web` (MIT) Web Worker; model cached via IndexedDB/Cache API; formula decoding via vendored `ppu-paddle-ocr` `FormulaService` (MIT).

#### 6d. Easy Copy Image (Click Embedded or Snapshot Region)
Copy or download photos, vector charts, and figures cleanly at the exact resolution you need—straight from the same Magic Copy mode.

- **Two effortless entry paths:**
  - **Single-click any embedded image:** When Magic Copy is active, hovering over an embedded raster image shows a soft outline and subtle pixel-size badge (e.g., `1600×920 px`). Clicking opens the compact popover with access to the **exact original embedded bytes** via LiteParse WASM (`extractImages: true`, `targetPages` = this page only; `new Uint8Array(img.bytes)` — lossless, zero re-compression). Images are never extracted for the whole document, because the bytes arrive as a memory-hungry `number[]`.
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
- **Affected-page rasterization (runs LAST in the pipeline):**
  - Only pages containing redaction boxes are rendered onto an **opaque white canvas** (respecting Clean Scan, Smart Crop, and Rotate) with solid `#000000` rectangles burned directly into the pixels. Each becomes a **new page** at the visible size (`/Rotate 0`, no `CropBox`) with **zero underlying text, vectors, clipped content, links, annotations, or form fields**.
  - **Resolution:** 300 DPI, lowered automatically so the canvas stays under **16 million pixels**. iOS Safari refuses larger canvases, and an A3 page at 300 DPI is ~17.4 MP.
  - **Image format:** PNG for text and line-art pages (sharp); JPEG q 0.9 for scans and photo pages (Clean Scan presets other than `Crisp B&W`), which would otherwise balloon to 10–25 MB per page. The burned-in black boxes survive either encoding.
  - **Still searchable:** the new page gets an invisible text layer (Feature 8's `embedInvisibleTextLayer`) made from the page's native or OCR words, **minus every word that touches a box** (with a small padding). Redacted pages stay searchable, selectable, and readable by screen readers, and the hidden text never contains what was redacted.
  - **Untouched pages stay crisp, selectable vector PDFs** (untouched pages that have a Smart Crop keep their non-destructive `CropBox` by design).
- **Clean rebuild & metadata scrubbing (ON by default):**
  - Rebuilds the exported PDF from scratch via `@cantoo/pdf-lib`, wiping **incremental saves / hidden previous versions**, `/Info` metadata, XMP packet, `PageLabels`, and embedded page thumbnails (where redacted strings can otherwise leak). Bookmarks are rebuilt except any whose title contains redacted text.
- **Honest limits shown inline (no modal):**
  - On scans without OCR, pdfDoco cannot read what is under a box, so `Also redact N other matches` cannot find repeats. The pill instead offers *"Make searchable first to find other matches"*.
  - Redaction removes what is under the boxes only; text outside every box (including on untouched pages) is kept as is.

#### Post-Export Verification ("Redaction Proof")
- Right after generating the final PDF bytes in memory, **re-parses the actual exported bytes with LiteParse WASM** (`textItems`, `annotations`, `formFields`, `creator`/`producer`, `docMeta`) plus the rebuilt bookmark titles.
- What it checks: for every box, the words it covered are joined into a phrase (e.g. `Jane Doe`, `555-0142`).
- One of three results, worded plainly:
  - **`✓ Verified: no redacted text found in the exported PDF`**: there was text under the boxes, and none of it appears anywhere in the output.
  - **`⚠ "Jane Doe" still appears unredacted on pages 4, 9`**: the phrase was covered here but also occurs elsewhere. Each page number jumps to the page, next to a one-click `Redact these too`. (If a phrase ever survives on its own redacted page or in metadata, that is a pdfDoco bug: the export is blocked with an error instead of being offered for download.)
  - **`Nothing to verify: no readable text under the boxes`**: for scans without OCR, with a link to `Make searchable` for a stronger check. Never shown as a green tick.

#### Reference: Affected-Page Redaction + Text Layer + Metadata Scrub + Leak Proof
```ts
// src/pdf/exportRedacted.ts
import { PDFDocument, type PDFFont } from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import type { LiteParse } from "@llamaindex/liteparse-wasm";
import type { SrcRect } from "../state/types";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";

/** iOS Safari refuses canvases above ~16.7 MP (A3 at 300 DPI is ~17.4 MP). */
const MAX_CANVAS_PIXELS = 16_000_000;
/** Normalized padding: a word that merely touches a box is treated as covered. */
const PAD = 0.002;

export interface RedactExportPage {
  /** Renders the VISIBLE page (Clean Scan + crop + rotation applied) on an opaque background. */
  renderToCanvas: (dpi: number, background: string) => Promise<HTMLCanvasElement>;
  copyUntouchedInto: (outDoc: PDFDocument) => Promise<void>;
  /** Visible size in points after crop and rotation (width/height swap at 90/270). */
  visibleWidthPt: number;
  visibleHeightPt: number;
  /** Redaction boxes projected onto the visible page (coords.srcToView), normalized. */
  boxes: SrcRect[];
  /** Native or OCR words in reading order, projected onto the visible page, normalized. */
  words: Array<{ text: string; rect: SrcRect }>;
  /** Scan or photo page (JPEG); otherwise PNG. */
  photographic: boolean;
}

export type LeakCheck =
  | { status: "verified" }
  | { status: "elsewhere"; matches: Array<{ text: string; pages: number[] }> }
  | { status: "unverifiable" };

const touches = (a: SrcRect, b: SrcRect) =>
  a.x < b.x + b.width + PAD && a.x + a.width > b.x - PAD && a.y < b.y + b.height + PAD && a.y + a.height > b.y - PAD;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function exportAndVerifyRedactedPdf(
  pages: RedactExportPage[],
  keptBookmarkTitles: string[],
  unicodeFontBytes: Uint8Array,
  liteParse: LiteParse // built with extractAnnotations, extractFormFields, extractDocumentMetadata
): Promise<{ bytes: Uint8Array; check: LeakCheck }> {
  // A brand-new document: no incremental saves, XMP, PageLabels or old /Info survive.
  const out = await PDFDocument.create();
  out.setTitle("");
  out.setAuthor("");
  out.setSubject("");
  out.setKeywords([]);
  out.setCreator("");
  out.setProducer("");
  out.registerFontkit(fontkit);
  let font: PDFFont | null = null; // embedded once, only if some page needs a text layer

  const phrases: Array<{ outPage: number; text: string }> = [];

  for (const p of pages) {
    if (p.boxes.length === 0) {
      await p.copyUntouchedInto(out);
      continue;
    }
    const outPage = out.getPageCount();

    const areaIn2 = (p.visibleWidthPt / 72) * (p.visibleHeightPt / 72);
    const dpi = Math.min(300, Math.floor(Math.sqrt(MAX_CANVAS_PIXELS / areaIn2)));
    const canvas = await p.renderToCanvas(dpi, "#ffffff");
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000000";
    for (const r of p.boxes) {
      // floor the origin and add a pixel to the size so anti-aliased edges never show through
      ctx.fillRect(
        Math.floor(r.x * canvas.width),
        Math.floor(r.y * canvas.height),
        Math.ceil(r.width * canvas.width) + 1,
        Math.ceil(r.height * canvas.height) + 1
      );
    }

    const type = p.photographic ? "image/jpeg" : "image/png";
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error("Redaction image encode failed"))), type, 0.9)
    );
    const imgBytes = new Uint8Array(await blob.arrayBuffer());
    const img = p.photographic ? await out.embedJpg(imgBytes) : await out.embedPng(imgBytes);
    const page = out.addPage([p.visibleWidthPt, p.visibleHeightPt]);
    page.drawImage(img, { x: 0, y: 0, width: p.visibleWidthPt, height: p.visibleHeightPt });
    canvas.width = canvas.height = 0; // free canvas memory right away on large docs

    // Phrases for the leak check: the words each box covered, in reading order.
    for (const b of p.boxes) {
      const text = p.words.filter((w) => touches(w.rect, b)).map((w) => w.text).join(" ");
      if (norm(text).length >= 3) phrases.push({ outPage, text });
    }
    // Keep the page searchable with every word that touches NO box.
    const kept = p.words.filter((w) => !p.boxes.some((b) => touches(w.rect, b)));
    if (kept.length > 0) {
      font ??= await out.embedFont(unicodeFontBytes, { subset: true });
      const frame = { x: 0, y: 0, width: p.visibleWidthPt, height: p.visibleHeightPt };
      embedInvisibleTextLayer(page, kept.map((w) => ({ text: w.text, bbox: w.rect })), font, frame);
    }
  }

  const bytes = await out.save({ useObjectStreams: true });
  if (phrases.length === 0) return { bytes, check: { status: "unverifiable" } };

  // Proof: re-parse the ACTUAL output bytes.
  const parsed = await liteParse.parse(bytes);
  const pageText = parsed.pages.map((pg) => norm(pg.text));
  const metaText = norm(
    [
      parsed.creator ?? "",
      parsed.producer ?? "",
      JSON.stringify(parsed.docMeta ?? {}),
      ...keptBookmarkTitles,
      ...parsed.pages.flatMap((pg) => [
        ...(pg.annotations ?? []).map((a) => `${a.contents ?? ""} ${a.uri ?? ""} ${a.title ?? ""}`),
        ...(pg.formFields ?? []).map((f) => `${f.name ?? ""} ${f.value ?? ""}`),
      ]),
    ].join("\n")
  );

  const matches: Array<{ text: string; pages: number[] }> = [];
  for (const ph of phrases) {
    const needle = norm(ph.text);
    if (pageText[ph.outPage]?.includes(needle) || metaText.includes(needle)) {
      throw new Error(`Redaction leak on its own page or in metadata: refusing to export`); // a bug, never a warning
    }
    const pagesFound = pageText.flatMap((t, i) => (t.includes(needle) ? [i + 1] : []));
    if (pagesFound.length > 0) matches.push({ text: ph.text, pages: pagesFound });
  }
  return { bytes, check: matches.length > 0 ? { status: "elsewhere", matches } : { status: "verified" } };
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
// src/pdf/invisibleTextLayer.ts
import {
  PDFPage,
  PDFFont,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFHexString,
  pushGraphicsState,
  popGraphicsState,
  beginText,
  endText,
  setTextRenderingMode,
  TextRenderingMode,
} from "@cantoo/pdf-lib";
import type { PdfBox, SrcRect } from "../state/types";
import { srcToPdf } from "./coords";

/**
 * Writes invisible (3 Tr) text aligned to each line's box.
 * `frame` is the PDF box the normalized rects refer to:
 *   - Make Searchable (8): the page's SOURCE box, with rects in source space. The viewer applies
 *     the CropBox and /Rotate on top, so the text stays aligned however the page is later
 *     cropped or rotated.
 *   - Easy Redact (7): the new page's full box, with rects on the visible page.
 * The caller embeds the subsetted Unicode font ONCE per document and passes it in.
 */
export function embedInvisibleTextLayer(
  page: PDFPage,
  lines: Array<{ text: string; bbox: SrcRect }>,
  font: PDFFont,
  frame: PdfBox
): void {
  const fontKey: PDFName = page.node.newFontDictionary(font.name, font.ref);
  const ops = [pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible), beginText()];

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    const box = srcToPdf(line.bbox, frame); // bottom-left origin, points
    const fontSize = Math.max(1, box.height * 0.85);
    const measured = Math.max(0.1, font.widthOfTextAtSize(text, fontSize));
    const hScalePct = Math.min(400, Math.max(25, (box.width / measured) * 100));
    const baseline = box.y + box.height * 0.15; // sit the baseline slightly above the box bottom

    ops.push(
      PDFOperator.of("Tf" as any, [fontKey, PDFNumber.of(fontSize)]),
      PDFOperator.of("Tz" as any, [PDFNumber.of(hScalePct)]),
      PDFOperator.of("Tm" as any, [
        PDFNumber.of(1), PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(1),
        PDFNumber.of(box.x), PDFNumber.of(baseline),
      ]),
      PDFOperator.of("Tj" as any, [font.encodeText(text) as unknown as PDFHexString])
    );
  }

  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}
```
*(Redacted pages get their text layer from Feature 7 instead, built from the words that touch no box, so the OCR layer is never written onto a redacted page. Verify exact `@cantoo/pdf-lib` operator typing and the `font.encodeText` / `newFontDictionary` API during Phase 3 unit tests.)*

- *(Kept out of v1 to stay focused: "Force OCR on all pages" override, custom `-searchable.pdf` suffix rules — uses standard export unless overridden.)*

---

### 9. Clean Scan (Deskew & Whiten)

Turn crooked, shadowy phone scans and grey flatbed pages into crisp, clean documents—100% locally with zero ML model downloads.

#### Entry Points & Scope
- **Contextual surfacing (no clutter on digital PDFs):** Appears on pages where LiteParse reports `fullPageImage: true` (a single raster covers ≥90% of the page), or via the selection bar / page menu. It deliberately does **not** use `needsOcr`: most scanner software adds its own text layer, so those scans report `needsOcr: false` and would never get the badge.
- **Scope:** `This page` | `Selected pages (N)` | `Whole doc` — strictly processes **scanned/image-backed pages only**, never accidentally rasterizing crisp born-digital vector pages.
- **Non-destructive until export:** Preview changes live with full `Undo / Redo`. Cleaned rasters are cached by `(pageId, cleanScan.revision)` so Smart Crop, Magic Copy, Redact, and OCR align seamlessly to the deskewed image; changing settings releases old `ImageBitmap`s promptly.
- **Resolution:** the cleaned raster matches the scan's own resolution (embedded image pixel size from LiteParse vs. page size), capped at 300 DPI and 16 MP, so cleaning never bloats a file or blurs a sharp scan. It is drawn into the page's same source box, so crop, rotation and stored boxes stay valid.
- **Keeps an existing text layer:** replacing the scan image would otherwise throw away a scanner-made text layer (`textLength > 0`). pdfDoco re-embeds those original words as an invisible layer (`embedInvisibleTextLayer`), each box turned by the same deskew angle around the page centre, so the page stays searchable with no OCR. Pages that had pdfDoco OCR are marked `ocrStale` as before.

#### Simple Controls & Visual Feedback
- **3 presets (no slider cockpit):**
  - **`Auto Clean` (default):** Straightens tilted pages and removes grey shadows to a clean white background while keeping color stamps, logos, and blue-ink signatures intact.
  - **`Crisp B&W`:** High-contrast black & white — smallest file size and sharpest printed text for forms, invoices, and OCR.
  - **`Color Enhanced`:** Lifts uneven lighting/shadows while preserving full color fidelity (receipts, IDs, charts).
- **Auto-straighten (deskew):** Enabled by default with a single toggle to disable when not needed.
- **Interactive before/after split slider:** Lets users inspect the cleaned page side by side against the raw scan before applying.

#### Synergy with OCR & Smart Crop
- **Direct handoff to Feature 8:** After cleaning scans that have no text layer, offers a concise **`Make searchable now`** action so `PP-OCRv6_tiny` runs on the straightened, high-contrast images for noticeably better accuracy. Changing Clean Scan later marks existing `ocrOverlay` as `ocrStale = true`.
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
| **`onnxruntime-web`**, **`ppu-paddle-ocr`** | `1.31.1` / `6.12.0` | **MIT** | Retain copyright & permission notices (also covers the vendored `FormulaService` / table service files under `src/vendor/ppu-paddle-ocr/`). |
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

## Checkpoints for Coding Agents

Stop and act on each of these at the stage named. Each has a fallback already in this plan, so none of them blocks the build. Record the result in this file (under the matching *Open Questions* item) so later agents don't repeat the check.

1. **Day one of Phase 1: does LiteParse measure from the CropBox or the MediaBox?**
   - Parse the geometry fixtures (existing `CropBox`, non-zero `MediaBox` origin, `/Rotate` 90/180/270) and compare LiteParse's `textItems` / `contentBounds` / image boxes with pdf.js text positions for the same words.
   - If it measures from the MediaBox, or applies `/Rotate` differently, **change only `liteParseToSrc()` in `src/pdf/coords.ts`**: offset by the CropBox inside the MediaBox, and/or adjust the rotation it undoes. No caller changes, because everything else uses source space.
   - Add the comparison as a permanent parity test.
2. **Before Phase 3: can LiteParse's TeX output be read at all?**
   - Parse the TeX math fixtures and look for recovered LaTeX in the `markdown` output (v2.26.0 has no dedicated math field or block kind).
   - If it is there and reliable, build 6c tier 1 on it. If not, **drop tier 1**: every equation goes to the downloaded `pix2text-mfr-int8` model (6c tier 2), which the plan already covers. Do not build a custom TeX font decoder.
3. **During the build: `ppu-paddle-ocr` exports, and merged forms.**
   - **OCR package exports:** 6b and 6c need `ppu-paddle-ocr`'s table service and `FormulaService`, which v6.12.0 does not publicly export. Write a short upstream request (what to export and why) and **hand it to the project owner to file**: agents do not open issues or PRs on other projects. Until it ships, vendor those MIT files into `src/vendor/ppu-paddle-ocr/` with their license notice, pin the version, and note the upstream version they came from.
   - **Merged forms:** when building the Organizer export, test rebuilding `/AcroForm` on the form fixtures: two merged forms with clashing field names, radio groups, checkboxes, and calculated fields. Confirm the fields still fill and save in a real PDF reader. If a case can't be rebuilt reliably, flatten that group's fields and show the inline notice described in *Cross-Feature Consistency Rules*.
4. **Before Phase 4: five quick checks on the export path.**
   - **Hidden layers:** `copyPages()` does not copy the catalog's `/OCProperties`. Build a fixture with a layer that is off by default, export it, and render both files with pdf.js.
     - If the hidden layer becomes **visible** in the export, copy `/OCProperties` into the output, keeping only the layer groups whose pages survived. Do this in `exportGroupsToPdfBytes()`.
     - X-Ray then reports hidden layers honestly. Removing a layer's content stays out of scope; Redact already rebuilds a page from what is visible.
   - **Accessibility tags:** confirm exports drop `/StructTreeRoot` and `/MarkInfo`, which live in the catalog.
     - If so, X-Ray's Publishing section says *"Accessibility tags are not kept in exports"*.
     - Do not try to rebuild tags in Phase 4.
   - **Document `/ID`:** check whether `@cantoo/pdf-lib` writes a trailer `/ID`. If it doesn't, the finalizer writes a fresh random one (`crypto.getRandomValues`, two equal 16-byte strings). Never copy the source's ID, because it links copies of the same file.
   - **Revisions in linearized files:**
     - `findRevisions()` must report **1** revision for `edge-linearized.pdf`, and the right count for a linearized file that was later saved incrementally (build one with `qpdf --linearize` then append an update, or use a real sample).
     - Adjust the first-page-section rule in 4.5 until both pass. Cross-check the counts against LiteParse's `docMeta.eofSectionCount` in tests.
   - **Safari image APIs:** in Safari 17+, check `createImageBitmap(…, { resizeWidth, resizeHeight })` and `OffscreenCanvas.convertToBlob({ type: "image/jpeg" })`. If either is missing or ignored, the 4.1 fallbacks (full decode then `drawImage` scaling; a detached `<canvas>`) must be the tested path there.

---

## Suggested Phased Roadmap

To keep shipping momentum high and the UX crisp at every milestone:

- **Phase 1 — Core Workspace (Zero ML Downloads):**
  - **Foundations first (before any feature):** the test fixture corpus and CI budgets; `coords.ts` with its round-trip and pdf.js parity tests; a one-day **LiteParse geometry spike** (does it measure from the CropBox or the MediaBox, and does it apply `/Rotate` as assumed?) wired into `liteParseToSrc()` (see *Checkpoints for Coding Agents* #1).
  - App shell (React 19 + TS + Vite + Tailwind), `InYourOwnBrowser` design tokens (`IBM Plex`, light/dark, keyboard shortcuts, PWA base), 3-engine setup (`pdfjs-dist`, `@cantoo/pdf-lib`, and `@llamaindex/liteparse-wasm` loaded on first need), state store.
  - **1. Cross-Document Page Organizer** (merge, reorder, rotate, split, delete, Undo/Redo, images-as-pages with EXIF/WebP/HEIC handling, outline/link rebuild, AcroForm rebuild tested per Checkpoint #3, signature notice, ZIP/PDF export). Usable on its own with pdf.js + pdf-lib only.
  - **2. Cross-Document Search** (`emitWordBoxes: true`, `Intl.Segmenter` tokenizer, hybrid exact + fuzzy, live `DocGroup` projection, "Select matching pages", `isComplex()` scan notice).
  - **5. Smart Crop** (draggable handles, numeric insets stored in source space, Auto-trim, live amber/red warnings via `detectRunningBands()`, multi-page ghost bounds).
  - **6d. Easy Copy Image** (per-page LiteParse raw bytes + `pdfjs-dist` transparent/white crops) & **6a (native-text portion)** inside Magic Copy popover.
- **Phase 2 — High-Value Differentiators:**
  - **Shared invisible text layer** (`embedInvisibleTextLayer` + lazily loaded subsetted Unicode font), built here because Redact and Clean Scan need it; Feature 8 reuses it in Phase 3.
  - **3. Side-by-Side Viewer & Version Compare** (word-level reflow-safe diff, `detectRunningBands()` header/footer removal, `pixelmatch` Visual Diff, smart anchor scroll lock, synced zoom, change stepper).
  - **7. Easy Redact** (canvas-capped burn-in rasterization, PNG/JPEG by page type, kept-words text layer, `@cantoo/pdf-lib` clean rebuild & metadata scrub, repeat-match pill, three-state LiteParse leak proof).
  - **9. Clean Scan** (pure Canvas deskew & whiten, 3 presets, `fullPageImage` surfacing, native-resolution output, existing text layer kept, before/after split slider, `ocrStale` invalidation).
  - **4. Self-Hostable Flipbook Builder** (`page-flip` HTML mode behind an adapter, custom zoom, ZIP + single-HTML export with 25 MB warning, internal/external links, searchable text layer, edited/redacted PDF toggle, `<iframe>` snippet, optional hosting URL for `og:image`).
- **Phase 3 — Lazy Local ML & Heavy Extraction:** *(first run Checkpoint #2, and vendor the OCR package files per Checkpoint #3; see Checkpoints for Coding Agents)*
  - **Shared `onnxruntime-web` worker & model cache manager** (SHA-256 verification, COOP/COEP auto-threading, pinned model mirror, vendored `ppu-paddle-ocr` formula/table services).
  - **6a (OCR) & 8. Make Scanned PDFs Searchable** (`ppu-paddle-ocr/web` + `PP-OCRv6_tiny` ~6.15 MB, optional `PP-OCRv5` packs, reusing the Phase 2 invisible text layer).
  - **6b. Robust Table Copy** (instant LiteParse blocks + visual fix-up editor + optional `SLANet_plus` ~8 MB upgrade).
  - **6c. Equation Copy** (`tex_math` tier only if the spike succeeds + lazy `pix2text-mfr-int8` ~41 MB via `FormulaService` + Temml Word MathML / Google Docs high-DPI PNG).
- **Phase 4 — Everyday Tools & Privacy X-Ray:** *(first run Checkpoint #4; full spec in [Phase 4 Specification](#phase-4-specification--everyday-tools--privacy-x-ray))*
  - **4.0 Foundation:** one export finalizer that every PDF export goes through; an unreachable-object sweep; the Tools menu and side sheets; state for stamps, doc info and clean options.
  - **4.4a Leave warning:** `beforeunload` only while there are unexported edits.
  - **4.1 Smaller file:** a checkbox next to Download, off by default. Images go to 150 DPI, photos become JPEG, and streams are recompressed and de-duplicated. A file that doesn't get smaller is never returned.
  - **4.2 Remove blank pages:** a text check plus a low-DPI ink check. Blank pages are selected for review, then deleted in one undoable step.
  - **4.3 Page numbers & Bates stamps:** six positions, upright at every rotation, on redacted pages too. Bates continues across ZIP files with an index CSV and matching `/PageLabels`.
  - **4.5 Privacy X-Ray:**
    - See what a PDF reveals: names, paths, GPS in photos, comments, attachments, JavaScript, hidden app data, cropped-away text and earlier versions.
    - Edit Title, Author, Subject, Keywords and Language.
    - Remove hidden data on download, and verify the exported file.
    - Open or compare earlier versions, including "changed after signing".
    - Audit many files at once with a CSV report.
    - Also fixes today's export metadata: Title and Author are kept, and Producer becomes `pdfDoco`.
  - **4.4b Opt-in autosave:** IndexedDB, never stores passwords, restore banner, 7-day expiry.

---

## Phase 4 Specification — Everyday Tools & Privacy X-Ray

Phase 4 adds five everyday tools that people expect from a PDF app, plus one feature that sets pdfDoco apart: **Privacy X-Ray**. It reads everything a PDF gives away about its author and history, fixes it in one click, and then proves the fix on the exported file. Everything runs on engines the app already loads: `@cantoo/pdf-lib`, `pdfjs-dist`, Canvas, IndexedDB and `fflate`. **No new dependencies and no ML downloads.** LiteParse is not required by any Phase 4 tool.

| # | Tool | Where it lives | Default |
| --- | --- | --- | --- |
| 4.1 | **Smaller file** (compress) | Checkbox next to the Download button | Off |
| 4.2 | **Remove blank pages** | Tools menu | — |
| 4.3 | **Page numbers & Bates stamps** | Tools menu | Off |
| 4.4 | **Don't lose work** (leave warning + opt-in autosave) | Automatic warning; autosave toggle in the Tools menu | Warning on, autosave off |
| 4.5 | **Privacy X-Ray** (view, edit, clean and verify metadata and hidden data) | Tools menu + a quiet badge on each document header | Inspect only; cleaning is opt-in |

> **Coding agents:** read [Checkpoint #4](#checkpoints-for-coding-agents) before starting this phase. Build in this order: **4.0 → 4.4a → 4.1 → 4.2 → 4.3 → 4.5 → 4.4b**. The shared export finalizer (4.0) comes first because 4.1, 4.3 and 4.5 all plug into it.

### Two facts found in the current code that this phase must fix

These were measured on `main` (d4a5abb) with `@cantoo/pdf-lib@2.11.1`. They shape the design below.

1. **Every export currently drops the document's own metadata and stamps pdf-lib's name on it.**
   - `PDFDocument.create()` writes `Creator` and `Producer` as `pdf-lib (https://github.com/Hopding/pdf-lib)` and sets `CreationDate` and `ModDate` to now.
   - `copyPages()` never copies `/Info`, so the source's Title, Author, Subject and Keywords are lost. So are the XMP metadata, the language (`/Lang`) and the accessibility tags (`/StructTreeRoot`), because they live in the catalog.
   - So a user who only rotates one page gets a file with no title, a generic producer string and a new creation date.
   - 4.5 defines the default metadata policy that replaces this.
2. **Deleting a key in pdf-lib does not delete the data it pointed to.**
   - `pdf-lib` writes every indirect object in `context`, including objects nothing references any more. Measured: after `page.node.delete(PDFName.of("PieceInfo"))` the private stream was still written to the saved file. It disappeared only after `context.delete(ref)`.
   - So **every clean step must end with an unreachable-object sweep** (4.0). Otherwise "removed" data stays in the bytes.
   - Note also that `PDFDocument.load()` rewrites Producer, Creator and ModDate on load unless it gets `{ updateMetadata: false }`. Any code that *reads* metadata must load with `updateMetadata: false`, or it reads values pdf-lib just invented.

### 4.0 Shared foundation: export finalizer, Tools menu, state additions

#### Export finalizer (`src/pdf/finalizeExport.ts`)

Today `exportGroupsToPdfBytes()` and `exportGroupWithRedactions()` each call `outDoc.save()` directly.
- Both must instead call **one** finalizer on the assembled in-memory `PDFDocument`, then save **once**.
- Verification (the redaction leak check and the X-Ray check) always runs on **the exact bytes that download**. Never verify an intermediate save.

```ts
// src/pdf/finalizeExport.ts
export interface FinalizeOptions {
  /** 4.3: page numbers / Bates. Numbering continues from `stampStartIndex`. */
  stamps?: StampSpec;
  stampStartIndex?: number; // 0-based count of pages already stamped in this export run (ZIP continues Bates)
  /** 4.5: document info to write (already resolved from sources + user edits). */
  docInfo: ResolvedDocInfo;
  /** 4.5: hidden-data removal choices. */
  clean: CleanOptions;
  /** 4.1: image downsampling + stream recompression. */
  smallerFile: boolean;
  unicodeFontBytes?: Uint8Array;
  onProgress?: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface FinalizeReport {
  stampedPages: number;
  batesRange?: { first: string; last: string };
  compression?: { imagesReencoded: number; bytesSavedEstimate: number };
  cleaned: CleanKey[];          // what was actually removed
  warnings: string[];
}

/** Fixed order. Each step works on the final output pages (after Clean Scan + Redact). */
export async function finalizeDocument(
  outDoc: PDFDocument,
  opts: FinalizeOptions
): Promise<FinalizeReport> {
  const report: FinalizeReport = { stampedPages: 0, cleaned: [], warnings: [] };
  if (opts.stamps?.enabled) report.stampedPages = await applyStamps(outDoc, opts, report); // 4.3
  applyDocInfo(outDoc, opts.docInfo);                                                  // 4.5
  if (hasAnyClean(opts.clean)) report.cleaned = cleanHiddenData(outDoc, opts.clean);   // 4.5
  if (opts.smallerFile) report.compression = await compressDocument(outDoc, opts);     // 4.1
  sweepUnreachableObjects(outDoc);                                                     // ALWAYS last
  return report;
}
```

**The sweep** (always runs: it costs milliseconds and removes orphans left by any step):

```ts
// src/pdf/pdfObjectWalk.ts
import { PDFArray, PDFDict, PDFRef, PDFStream, type PDFDocument, type PDFObject } from "@cantoo/pdf-lib";

/** Visits every object reachable from the trailer (/Root, /Info). Iterative: deep page trees must not overflow the stack. */
export function collectReachableRefs(doc: PDFDocument): Set<string> {
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const t = doc.context.trailerInfo;
  for (const r of [t.Root, t.Info]) if (r) stack.push(r);
  while (stack.length) {
    const obj = stack.pop()!;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      const target = doc.context.lookup(obj);
      if (target) stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, v] of obj.entries()) stack.push(v);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
  return seen;
}

export function sweepUnreachableObjects(doc: PDFDocument): number {
  const reachable = collectReachableRefs(doc);
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      doc.context.delete(ref);
      removed++;
    }
  }
  return removed;
}
```

**Test:** add a stream under `/PieceInfo`, delete the key, finalize, then assert that the stream's marker text is absent from the saved bytes (save with `useObjectStreams: false` so the test can grep).

**Where the finalizer sits in the export order** (extends *Deterministic Cross-Feature Transform & Export Order*):

1. Page assembly: copy pages, crop, rotate, OCR text layer.
2. Clean Scan, then Redact (pixel steps).
3. **Stamps** (4.3): on top of the final visible page, so Bates numbers also appear on redacted pages.
4. **Document info** (4.5).
5. **Clean hidden data** (4.5).
6. **Smaller file** (4.1).
7. **Sweep.**
8. Save.
9. Verify: the redaction leak check (Feature 7) and the X-Ray post-export check (4.5) run on these bytes.

Stamps must never be fed to the redaction phrase list. They are drawn after the boxes and are not source text.

#### Tools menu (`src/components/ToolsMenu.tsx`)

- One quiet button in the `TopBar`, between Undo/Redo and the download buttons. Shown only when pages are loaded.
  - Icon `Wrench` (lucide). Label "Tools" on `sm+`; icon only on mobile.
- It opens an anchored menu (`role="menu"`, arrow-key navigation, `Esc` closes, z-order: anchored popovers layer). Every item says what it does:
  - `Remove blank pages…`
  - `Page numbers & Bates…`
  - `Privacy X-Ray…`
  - separator
  - `Keep my workspace if I close the tab` (a `menuitemcheckbox`, 4.4b)
- Each `…` item opens a **right-side sheet** (not a centered modal): a 380 px panel at modal z-order. The page canvas stays visible so live previews (stamps, blank-page selection) can be seen while adjusting.
  - Shared component: `src/components/ToolSheet.tsx` (title, close button, scrollable body, sticky footer for the primary action).
  - On mobile it becomes a bottom sheet.
- The IA stays "3 calm surfaces". The Tools menu is a doorway, not a fourth view.

#### State additions (`src/state/types.ts`, `workspaceReducer.ts`)

```ts
export interface StampSpec {
  enabled: boolean;
  mode: "pageNumbers" | "bates";
  position: "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
  /** Page numbers */
  format: "n" | "page-n" | "page-n-of-total" | "n-slash-total";
  startAt: number;          // default 1
  skipFirstPage: boolean;   // cover pages; the numbering still counts it unless countSkipped=false
  countSkipped: boolean;    // default true ("page 2" is the 2nd page)
  /** Bates */
  batesPrefix: string;      // e.g. "ACME"
  batesStart: number;       // default 1
  batesDigits: number;      // zero padding, default 6 → ACME000001
  batesSuffix: string;      // usually ""
  legend: string;           // optional second stamp, e.g. "CONFIDENTIAL", drawn at the opposite bottom corner
  /** Shared */
  fontSizePt: number;       // default 10 (page numbers) / 9 (Bates)
  marginPt: number;         // distance from the visible edge, default 24 pt (~1/3 in)
  whiteBacking: boolean;    // default false for page numbers, true for Bates (legible on scans)
  setPageLabels: boolean;   // write /PageLabels so the viewer's page box shows the same number; default true
}

export interface DocInfoEdits {
  title?: string;      // undefined = keep source value; "" = remove
  author?: string;
  subject?: string;
  keywords?: string;   // comma-separated in the UI
  language?: string;   // BCP 47, e.g. "en-GB" → catalog /Lang
  displayTitle?: boolean; // /ViewerPreferences /DisplayDocTitle
}

export type CleanKey =
  | "docInfo" | "xmp" | "imageMetadata" | "comments" | "attachments"
  | "javascript" | "pieceInfo" | "thumbnails" | "formValues";
export type CleanOptions = Partial<Record<CleanKey, boolean>>;

export interface DocGroup {
  // …existing fields
  /** 4.5: user metadata edits for this group's exported file. */
  docInfo?: DocInfoEdits;
}

export interface WorkspaceSnapshot {
  groups: DocGroup[];
  stamps?: StampSpec;      // NEW: undo/redo covers stamp settings
}

export interface WorkspaceState {
  // …existing fields
  stamps?: StampSpec;
  /** 4.5: hidden-data removal applied to every export this session. Not undoable (it is an export setting). */
  cleanOnExport: CleanOptions;
  /** 4.4a: bumps on every undoable edit; compared with lastExportedRevision for the leave warning. */
  editRevision: number;
  lastExportedRevision: number;
}
```

- New reducer actions:
  - `SET_STAMPS` (undoable)
  - `SET_GROUP_DOCINFO` (undoable)
  - `SET_CLEAN_ON_EXPORT`
  - `MARK_EXPORTED`
  - `RESTORE_WORKSPACE` (4.4b)
- `pushHistory()` also bumps `editRevision`.
- `cloneGroups()` must deep-copy `docInfo`.
- **"Smaller file" is a preference, not document state.** Store it in `localStorage["pdfdoco-smaller-file"]`, like the theme, so a user who always wants small files doesn't re-tick it.

---

### 4.1 Smaller File (compress on download)

**UX**
- A checkbox immediately left of the Download button(s) in the `TopBar`: `☐ Smaller file`, default off, remembered in `localStorage`.
  - On mobile it collapses to an icon toggle (lucide `Minimize2`) with `aria-pressed`.
  - Tooltip: *"Shrinks large images to 150 DPI. Text and vector graphics stay sharp."*
- It applies to **Download PDF**, **Download ZIP**, and the PDF bundled inside a Flipbook.
- No quality slider and no settings panel. One honest choice.
- After export, the result toast says what happened:
  - Saved ≥ 5%: `Smaller file: 18.4 MB → 6.1 MB (−67%)` (success)
  - Saved < 5%: `This file was already compact. Kept the original quality.` (info). In this case **use the uncompressed bytes**: never download a file that got bigger or uglier for nothing.
- Never re-encode silently when the box is unchecked.

**What it does (in `src/pdf/compress.ts`, called by the finalizer):**

1. **Lossless, always when on:**
   - Re-compress streams that have no `/Filter`, with `fflate.zlibSync(level 9)`, and set `/Filter /FlateDecode`.
   - De-duplicate identical streams: hash the decoded bytes plus the dict minus `/Length` with SHA-256 via `crypto.subtle`, then repoint every reference to one copy. This is the big win when merging files that each embed the same logo or font.
   - Drop page `/Thumb` and `/PieceInfo` (invisible app-private data; 4.5 reports them).
   - The sweep (4.0) then removes the orphans.
2. **Lossy, images only:** downsample images above **150 DPI** and re-encode photos as JPEG (quality 0.75). See the target-size rule below.
3. **Never touched:**
   - Text, fonts, vector content and content streams (apart from adding Flate).
   - `ImageMask` and 1-bit images.
   - `JBIG2Decode`, `CCITTFaxDecode` and `JPXDecode` images (decoding them is unreliable in browsers).
   - Images with a `/Decode` array, `Indexed` colour spaces, `DeviceN`/`Separation`, CMYK (`DeviceCMYK` or ICC with `N 4`), or `BitsPerComponent ≠ 8`.
   - Soft masks (`/SMask`) keep their own data. A downsampled base image may keep a full-size SMask, because PDF maps both to the unit square.

**Target size without parsing content streams:**
- An image can never need more pixels than the page it sits on at the target DPI.
- So the target is `targetPx = ceil(maxPageInches × 150)` per axis, where `maxPageInches` is the largest visible page that references the image. That includes references through nested Form XObjects.
- This is conservative: a small logo placed at 1 inch keeps more pixels than strictly needed, but nothing is ever made blurrier than 150 DPI.
- Skip the image unless it is at least 1.5× over target on its longer side **or** it is an uncompressed / Flate photo that JPEG would shrink.

```ts
// src/pdf/compress.ts (core of the image pass; runs on the main thread with awaits between images)
const TARGET_DPI = 150;
const JPEG_QUALITY = 0.75;

interface ImageJob { ref: PDFRef; stream: PDFRawStream; width: number; height: number; maxPageInW: number; maxPageInH: number }

async function reencodeImage(job: ImageJob): Promise<{ bytes: Uint8Array; w: number; h: number; mime: "jpeg" | "flate" } | null> {
  const filter = job.stream.dict.get(PDFName.of("Filter"));
  const scale = Math.min(1,
    (job.maxPageInW * TARGET_DPI) / job.width,
    (job.maxPageInH * TARGET_DPI) / job.height);
  const w = Math.max(1, Math.round(job.width * scale));
  const h = Math.max(1, Math.round(job.height * scale));

  // 1) Decode to an ImageBitmap, downscaling during decode (memory-friendly).
  let bitmap: ImageBitmap;
  if (filter === PDFName.of("DCTDecode")) {
    bitmap = await createImageBitmap(new Blob([job.stream.contents], { type: "image/jpeg" }),
      { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
  } else {
    const rgba = decodeFlateImageToRgba(job.stream); // inflate + undo PNG predictors (10–15) + Gray/RGB → RGBA
    if (!rgba) return null;                           // unsupported layout: leave the image alone
    bitmap = await createImageBitmap(new ImageData(rgba, job.width, job.height),
      { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
  }

  // 2) Draw on an opaque canvas and choose JPEG for photos, Flate for flat graphics (screenshots, charts).
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = ctx.getImageData(0, 0, w, h);
  if (looksLikeFlatGraphic(pixels)) {                  // ≤ 64 distinct colours in a 4 096-pixel sample
    return { bytes: zlibSync(rgbaToRgb(pixels.data), { level: 9 }), w, h, mime: "flate" };
  }
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h, mime: "jpeg" };
}
```

- Replace the stream **only if** the new bytes are below 90% of the old bytes. Build the new stream with `doc.context.stream(bytes, dict)` and swap it in place with `doc.context.assign(job.ref, newStream)`, so every page that uses the image picks it up. Then:
  - Set `/Width`, `/Height`, `/BitsPerComponent 8`, `/Filter` and `/ColorSpace /DeviceRGB`, or `/DeviceGray` when the source was gray. Encode gray as single-channel.
  - Delete `/DecodeParms`, `/Length` (pdf-lib recomputes it) and the image's own `/Metadata`.
  - Keep `/SMask`.
- **Fallbacks:**
  - If `createImageBitmap` ignores `resizeWidth`/`resizeHeight` (check `bitmap.width`), draw the full bitmap with `drawImage(bitmap, 0, 0, w, h)`.
  - If `OffscreenCanvas` is missing, use a detached `HTMLCanvasElement`.
  - Cap any single decode at 40 MP. Skip larger images with a warning: `1 very large image was left as is`.
- **Progress:** the Download button label changes to `Shrinking images… 12/48` (from `onProgress`). `AbortController` cancels if the user leaves.
- **Redacted pages:** their burned rasters are our own PNG/JPEG. They go through the same pass, and the flat-graphic test keeps text-heavy pages in Flate so the burned text edges stay crisp.
- **Clean Scan:** cleaned pages are already at native DPI. The pass may downsample them to 150 DPI; that is the point of "Smaller file".

**Tests** (`compress.test.ts`, using new fixtures from `scripts/generate-fixtures.mjs`):
- `compress-photo-600dpi.pdf`: a 600 DPI photo on Letter shrinks by > 60%, and the image is at most 1275 × 1650 px.
- `compress-screenshot.pdf`: a flat UI screenshot stays Flate, not JPEG.
- `compress-shared-logo-x2.pdf` merged with itself: one image stream in the output, not two.
- `compress-cmyk.pdf`, `compress-jbig2.pdf`: bytes of those streams are unchanged.
- An already-compact text PDF reports "already compact" and returns the original bytes.
- Text is still extractable by pdf.js after compression (`getTextContent` equals the uncompressed export).
- Redaction plus Smaller file: the leak check runs on the compressed bytes and still verifies.

---

### 4.2 Remove Blank Pages

**UX**
1. `Tools → Remove blank pages…` immediately starts a scan of every page in every group. There's no settings screen first. The sheet shows a progress line (`Checking pages… 34 / 120`) and can be cancelled.
2. When done, blank pages are **selected on the canvas**. Each gets a small `Blank` badge (or `Nearly blank` badge, see below), and the sheet lists them by group and page number with a thumbnail. Clicking an entry scrolls to it.
3. The sheet footer reads `Delete 6 blank pages` (primary, red hover cue). The normal `SelectionBar` also works: the user can deselect false positives by clicking cards.
4. Delete is one undoable `DELETE_PAGES` action. The toast says `Removed 6 blank pages · Undo`.
5. A checkbox in the sheet, `Also select nearly blank pages`, default off, adds pages whose only content is a header, footer or page number, or the phrase "intentionally left blank".
6. If nothing is found: `No blank pages found.` The sheet stays open so the user can tick "nearly blank".

**Detection** (`src/tools/blankPages.ts`; pure functions so they unit-test without a browser):
- **Step A, cheap text check:**
  - Use pdf.js `getTextContent()` for PDF pages (fast, no LiteParse), or the fresh `ocrOverlay` when there is one.
  - Treat these as content: any widget with a value, any non-Link annotation, and any redaction box.
  - **Native text inside the visible area (after the user's crop) means "not blank"**, with one exception: when *all* of the text sits in a running band, i.e. `detectRunningBands()` from `src/pdf/headerFooter.ts` marks it as a header/footer or page number, or it matches `/this page (is )?intentionally left blank/i`. Then the page is a *nearly blank* candidate.
- **Step B, pixel check:** for pages without real text, including all scans:
  - Render the **visible** page (Clean Scan, crop and rotation applied) with `renderWorkspacePageToCanvas` at about **40 DPI**. A Letter page becomes 340 × 440 px.
  - Then call `measureInk()`:

```ts
// src/tools/blankPages.ts
export interface InkResult { inkRatio: number; largestBlobPx: number; blank: boolean }

/**
 * A page is blank when almost no pixel is clearly darker than the paper.
 * - Paper level = 90th percentile luminance (robust to a dark border or punch holes).
 * - Ignore a 4% margin on every edge (scanner shadows, staples, hole punches).
 * - "Ink" = luminance < paper − 60 (faint bleed-through from the back side stays below this).
 * - 3×3 majority filter first, so dust and JPEG noise don't count.
 */
export function measureInk(img: ImageData, opts = { margin: 0.04, delta: 60, maxInkRatio: 0.002, maxBlobPx: 24 }): InkResult {
  const { width: w, height: h, data } = img;
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < lum.length; p++, i += 4) lum[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  const paper = percentile(lum, 0.9);
  const x0 = Math.floor(w * opts.margin), x1 = w - x0, y0 = Math.floor(h * opts.margin), y1 = h - y0;
  const ink = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = y * w + x;
    ink[p] = lum[p] < paper - opts.delta ? 1 : 0;
  }
  const cleaned = majority3x3(ink, w, h);          // removes isolated specks
  const inkPx = sum(cleaned);
  const largestBlobPx = largestConnectedComponent(cleaned, w, h); // iterative flood fill, 4-connected
  const inkRatio = inkPx / ((x1 - x0) * (y1 - y0));
  return { inkRatio, largestBlobPx, blank: inkRatio < opts.maxInkRatio && largestBlobPx < opts.maxBlobPx };
}
```

- Process pages in order, one canvas reused, yielding between pages (`await new Promise(requestAnimationFrame)`). Image pages and PDF pages use the same path.
- Thresholds are constants in one place. Tune them on the fixtures below, not by adding UI.

**Tests and fixtures:**
- `blank-mixed.pdf`, generated with these pages:
  - pure white
  - a white scan with gray noise and a dark left-edge shadow
  - a scan with faint bleed-through
  - a page with only a footer page number
  - "This page intentionally left blank"
  - a page with one short handwritten-style mark (a 2 cm line)
  - a normal text page
  - a page whose only content is a light-gray table rule
- Expected:
  - Blank: the pure white page, the noise-and-shadow scan and the bleed-through scan.
  - Nearly blank: the footer-only page and the "intentionally left blank" page.
  - Not blank: the mark, the text page and the table-rule page.
- Unit tests for `measureInk` use synthetic `ImageData`.

---

### 4.3 Page Numbers & Bates Stamps

**UX** (`Tools → Page numbers & Bates…`, a side sheet with live preview on the canvas thumbnails and in Quick Peek):
- A segmented control at the top: `Page numbers` | `Bates numbers`.
- **Position:** a 3 × 2 grid of six clickable dots drawn on a mini page (top/bottom × left/center/right). Defaults: bottom-center for page numbers, bottom-right for Bates.
- **Page numbers** fields:
  - Format: `1` · `Page 1` · `Page 1 of 12` · `1 / 12`.
  - Start at.
  - `Don't number the first page`.
- **Bates** fields:
  - Prefix (`ACME`), Start number, Digits (default 6) and Suffix, with a live sample: `ACME000001 – ACME000248`.
  - Optional legend text (e.g. `CONFIDENTIAL`), drawn at the opposite bottom corner.
  - `White background behind stamp`, on by default for Bates.
- Footer: `Apply to downloads` (primary). This saves `StampSpec` with `enabled: true` through `SET_STAMPS`, which is undoable.
- While stamps are enabled, the `TopBar` shows a quiet caption next to Download, like the password caption: `Page numbers on` / `Bates ACME000001–000248`. Clicking it reopens the sheet. `Turn off` lives in the sheet.
- Numbering spans the whole export:
  - A merged PDF counts across all groups.
  - **Download ZIP restarts page numbers per file, but continues Bates numbers across files in group order.** That is how a legal production set works.
  - A ZIP export with Bates also adds `bates-index.csv` (`file,first,last,pages`).
- **Overlap warning:**
  - Use `detectRunningBands()` and the parsed or OCR word boxes when they are already available (don't trigger LiteParse just for this).
  - If the stamp rectangle overlaps existing text, show an amber line in the sheet: `Stamp overlaps text on 3 pages`, with page links. It's a notice, not a block.
- **Preview:** a CSS overlay on `PageCard` and Quick Peek, positioned in visible-page coordinates. Nothing is baked until export.

**Export** (`src/pdf/stamps.ts`, called by the finalizer):
- Work on the **final output pages**. Read each output page's own `CropBox` and `/Rotate`, so copied pages (crop and rotate written as page-dict edits), Clean Scan pages and rebuilt redacted pages (rotation 0, no CropBox) are all handled by one code path.
- Text must look upright to the reader and sit in the chosen *visible* corner:

```ts
// src/pdf/stamps.ts
/** Visible top-left-origin point (points) → PDF user space, for a page with CropBox c and /Rotate rot (clockwise). */
export function visibleToPdfPoint(u: number, v: number, c: PdfBox, rot: Rotation): { x: number; y: number } {
  switch (rot) {
    case 0:   return { x: c.x + u,           y: c.y + c.height - v };
    case 90:  return { x: c.x + v,           y: c.y + u };
    case 180: return { x: c.x + c.width - u, y: c.y + v };
    case 270: return { x: c.x + c.width - v, y: c.y + c.height - u };
  }
}

export function drawStamp(page: PDFPage, text: string, font: PDFFont, spec: StampSpec, slot: StampSpec["position"]) {
  const c = page.getCropBox();                                   // falls back to MediaBox
  const rot = (((page.getRotation().angle % 360) + 360) % 360) as Rotation;
  const visW = rot % 180 === 0 ? c.width : c.height;
  const visH = rot % 180 === 0 ? c.height : c.width;
  const size = spec.fontSizePt;
  const textW = font.widthOfTextAtSize(text, size);
  const [vert, horiz] = slot.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const u = horiz === "left" ? spec.marginPt : horiz === "right" ? visW - spec.marginPt - textW : (visW - textW) / 2;
  const v = vert === "top" ? spec.marginPt + size : visH - spec.marginPt;  // v = baseline, measured from visible top
  const p = visibleToPdfPoint(u, v, c, rot);
  if (spec.whiteBacking) {
    const pad = 2;
    const b = visibleToPdfPoint(u - pad, v + pad + size * 0.25, c, rot);  // backing box origin (visible bottom-left)
    page.drawRectangle({ x: b.x, y: b.y, width: textW + 2 * pad, height: size * 1.2 + pad,
      rotate: degrees(rot), color: rgb(1, 1, 1) });
  }
  // pdf-lib rotates counter-clockwise; the viewer turns the page clockwise by `rot`, so the text reads upright.
  page.drawText(text, { x: p.x, y: p.y, size, font, color: rgb(0, 0, 0), rotate: degrees(rot) });
}
```

- **Fonts:** `StandardFonts.Helvetica` when the text is WinAnsi-encodable (the usual case: digits and Latin prefixes). Otherwise the lazily loaded Liberation Sans, subset.
- **Page labels:** when `setPageLabels` is on, write `/PageLabels` so the viewer's page box shows the same value. Page numbers: one range `{ /S /D /St startAt }`. Bates (zero-padded, so a numbering style can't express it): one prefix-only range per page.

```ts
function writeBatesPageLabels(doc: PDFDocument, labels: string[]) {
  const nums: PDFObject[] = [];
  labels.forEach((label, i) => { nums.push(PDFNumber.of(i), doc.context.obj({ P: PDFHexString.fromText(label) })); });
  doc.catalog.set(PDFName.of("PageLabels"), doc.context.obj({ Nums: doc.context.obj(nums) }));
}
```

- The redaction export scrubs `PageLabels` from the source first, then the finalizer writes the fresh ones. Ours contain only the Bates numbers.
- Stamps are real (visible) text, so they are searchable. They are drawn after redaction, so they never appear in the leak-check phrase list.

**Tests:**
- A fixture page at each `/Rotate` (0/90/180/270), with and without a CropBox, and a non-zero MediaBox origin (reuse `geom-*.pdf`).
- For every position, export, then read the stamp back with pdf.js `getTextContent()` plus `viewport.transform`. Assert it lies in the expected visible corner within 2 pt and that its text direction is upright (`transform[0] > 0`, `transform[3] > 0` in viewport space).
- Redacted page plus Bates: the stamp is visible on the rasterized page and the leak check still verifies.
- ZIP with three groups: Bates continues across files, page numbers restart, and `bates-index.csv` is correct.
- `/PageLabels`: pdf.js `getPageLabels()` returns `ACME000001…`.

---

### 4.4 Don't Lose Work

#### 4.4a Leave warning (build first: small, high value)
- `editRevision` bumps on every undoable action. Successful PDF, ZIP or Flipbook exports dispatch `MARK_EXPORTED`, which sets `lastExportedRevision = editRevision`.
- Register `beforeunload` **only while dirty** (`editRevision !== lastExportedRevision` and pages exist). Remove it when clean, so the browser's back-forward cache keeps working.

```ts
useEffect(() => {
  const dirty = state.groups.length > 0 && state.editRevision !== state.lastExportedRevision;
  if (!dirty) return;
  const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
  window.addEventListener("beforeunload", onBeforeUnload);
  return () => window.removeEventListener("beforeunload", onBeforeUnload);
}, [state.groups.length, state.editRevision, state.lastExportedRevision]);
```

- Loading files counts as an edit only if the user then changes something. Dropping a PDF and closing the tab shouldn't nag.
- Browsers show their own generic text. Don't try to customise it.

#### 4.4b Opt-in autosave (`src/state/autosave.ts`)
- **Turned on** with `Tools → Keep my workspace if I close the tab`. The first time, a small confirm explains: *"Your files and edits are saved in this browser on this device only. Anyone who uses this browser profile can open them. Passwords are never saved."* Buttons: `Keep workspace` / `Cancel`. The preference lives in `localStorage["pdfdoco-autosave"]`.
- **Storage:** IndexedDB database `pdfdoco`, version 1, with two object stores:
  - `sources`: key = `SourceFile.id`, value = `{ id, name, kind, imageMime, bytes: Blob, wasEncrypted, savedAt }`. Each source is written **once**; bytes are immutable.
  - `workspace`: a single key `"current"`, value = `{ schema: 1, savedAt, groups, stamps, cleanOnExport, sourceIds }`. Groups include redactions, crops, rotations, Clean Scan specs and **OCR overlays** (expensive to recompute).
- **Not saved:**
  - Passwords.
  - `liteParsePages` and `signals` (recomputed lazily).
  - Clean Scan raster caches.
  - Undo history: a restored session starts a fresh history. Say so in the restore banner.
- **When it saves:** debounced 2 s after `editRevision` changes, inside `requestIdleCallback` (fallback `setTimeout`). Groups serialize to well under 1 MB even for 1 000 pages. Saving a new source's bytes happens once, right after it loads.
- **Restore:**
  - On startup, if a saved workspace exists and is under 7 days old, the empty state shows a calm banner above the drop zone: `Restore your last workspace? 3 files · 42 pages · saved 10 min ago` with `Restore` and `Discard`.
  - Encrypted sources ask for their password again through the existing `PasswordModal`. If the user cancels, that source's pages are dropped and a toast says so.
  - Restore rebuilds each source through the same `ingestPdfFile` / `ingestImageFile` path, keeping the saved `id`, so saved `PageRef.sourceId`s resolve. Then it dispatches `RESTORE_WORKSPACE`.
  - Saved workspaces older than 7 days are deleted on startup.
- **Quota:**
  - Call `navigator.storage.persist()` when autosave is turned on.
  - Before writing a source, check `navigator.storage.estimate()`.
  - On `QuotaExceededError`: turn autosave off, toast `Not enough browser storage to keep this workspace. Autosave is off.`, and delete partial writes.
- **More than one tab:** take `navigator.locks.request("pdfdoco-autosave", { ifAvailable: true }, …)`. A tab that doesn't get the lock doesn't autosave. Its menu item shows `Autosave is on in another tab`.
- **Clearing:** `Discard`; turning the menu item off (asks *"Delete the saved workspace too?"*); and a `Clear saved workspace` row in the About/Privacy modal next to the cached ML models (shows its size).
- **Privacy line:** in About/Privacy, add one sentence: autosave is off by default and stays on this device.
- **Tests:**
  - With `fake-indexeddb` (dev-only, MIT): save → reload → restore round-trips groups, redactions and OCR.
  - Passwords are never written: scan every stored value for the password string.
  - A 7-day-old workspace is purged.
  - A quota error turns autosave off.
  - Playwright: edit, reload, restore banner, restore, and the edits are present.

---

### 4.5 Privacy X-Ray — the metadata killer feature

**Why this can be a killer feature.** Every PDF tool can show four Info fields. Almost none answer the question people actually have before they send a file: *"What does this PDF say about me, and what's hidden in it?"* pdfDoco can answer it fully, fix it, and **prove** the fix, all locally. Nothing is uploaded, which is exactly what the topic demands. It fits the brand (privacy), reuses the Redact philosophy (*"proof, not promise"*), and connects to Compare (revision history) and Smart Crop (cropped ≠ removed).

It is built in four layers: **See → Fix → Prove → Explain the history.**

#### 1. See: the X-Ray report

- **Where:**
  - `Tools → Privacy X-Ray…` opens the side sheet for the active group, with a group picker at the top.
  - Each document header shows a quiet badge **only when there is something worth knowing**, e.g. `3 privacy notes` in amber or `Saved 4 times` in amber. Clicking it opens X-Ray for that group.
  - Badges follow the existing rule: quiet, contextual, never a modal.
- **Engine:** `src/xray/scanPdf.ts`. A pure function over the source bytes using `@cantoo/pdf-lib` (loaded with `{ updateMetadata: false }`), plus small pure parsers for XMP and JPEG segments.
  - It runs in a new `xray.worker.ts`, so a 300-page scan doesn't block the UI.
  - Raw XMP is returned as a string and parsed on the main thread with `DOMParser`, because workers don't have it.
  - LiteParse is **not** needed. Its WASM build never fills `docMeta.xmp`.
  - It scans each **source** file. The sheet then projects the findings onto the group (only sources and pages present in the group, with group page numbers), the same way Search projects.

```ts
// src/xray/types.ts
export type XRayCategory = "identity" | "time" | "location" | "hidden" | "history" | "tracking" | "publishing";
export type XRaySeverity = "high" | "medium" | "info";

export interface XRayFinding {
  id: string;                 // stable, e.g. "info.author", "image.gps", "crop.hiddenText"
  category: XRayCategory;
  severity: XRaySeverity;
  title: string;              // plain language: "Author name is stored in the file"
  evidence: string[];         // exact values, truncated to 200 chars each: ['Author: "Jane Doe"']
  sourcePages?: Array<{ sourceId: string; sourcePageIndex: number }>;
  cleanKey?: CleanKey;        // set when "Remove on download" can fix it
  fix?: "redact" | "edit" | "automatic"; // other remedies (see table)
}

export interface XRayReport {
  sourceId: string;
  info: Record<string, string>;              // raw /Info strings
  xmp?: string;                              // raw packet (parsed on main thread)
  revisions: RevisionInfo[];                 // see "History"
  signatures: SignatureInfo[];
  findings: XRayFinding[];
}
```

**What X-Ray checks** (each row is one detector function in `src/xray/detectors/`, unit-tested with its own fixture):

| Finding | How it's detected | Severity | Remedy |
| --- | --- | --- | --- |
| Author / company names | `/Info` Author, Creator, Producer; XMP `dc:creator`, `pdf:Producer`, `xmp:CreatorTool`, `photoshop:AuthorsPosition`, `xmpRights:Owner` | medium | `docInfo` + `xmp` clean, or edit |
| **File path or username leaked in Title/Subject** | regex on Info/XMP strings: `[A-Z]:\\Users\\(\w+)`, `/Users/(\w+)/`, `/home/(\w+)/`, `Microsoft Word - .*\.docx?` | **high** | edit or clean |
| Dates and time zone | `CreationDate`, `ModDate`, XMP dates; the `+05'30'` offset reveals a likely region | info | clean |
| **Edit history** | XMP `xmpMM:History` entries (each save action, software, time), `xmpMM:DerivedFrom`, `DocumentID` / `InstanceID` | medium | `xmp` clean |
| **GPS location in photos** | every `DCTDecode` image: parse APP1 Exif → GPS IFD (`0x8825`); show lat/long rounded to 3 decimals and "page 4, photo 2" | **high** | `imageMetadata` clean |
| Camera / phone model, serial number | Exif `Make`, `Model`, `BodySerialNumber` (`0xA431`), `LensSerialNumber` | medium | `imageMetadata` clean |
| Image XMP / IPTC (Photoshop) | image `/Metadata` streams; APP13 `Photoshop 3.0` segments | medium | `imageMetadata` clean |
| **Comments and reviewer names** | non-Link, non-Widget annotations: `/T` (author), `/Contents`, popups, sticky notes, markup | medium | `comments` clean |
| **Attachments** | catalog `/Names /EmbeddedFiles` and `FileAttachment` annotations: name, size, type | **high** | `attachments` clean (the export already drops catalog attachments; page annotations need the clean) |
| JavaScript | `/Names /JavaScript`, `/OpenAction`, `/AA` on catalog, pages, annotations and widgets; any action `/S /JavaScript` or `/Launch` | medium | `javascript` clean |
| Hidden app data | page and catalog `/PieceInfo` (Illustrator and others can store the **whole original editable file** here) with byte size | **high** when > 100 KB, else info | `pieceInfo` clean |
| Embedded page thumbnails | page `/Thumb` (they can show *older* content than the page) | medium | `thumbnails` clean |
| Filled form data | widget values (`/V`) with field names | info | `formValues` clean (clears values, keeps fields) |
| **Text hidden by cropping** | pdf.js `getTextContent()` items (from the cached pdf.js doc, on the main thread) whose position falls outside the page's visible area **after the user's Smart Crop** (and outside the file's own CropBox). This depends on the group's crop, so it's computed when the sheet projects the report, not in the worker | **high** | `redact`: button *"Remove with Redact"* adds a redaction box over the hidden text. A redacted page is rebuilt from what's visible, so the cropped-away text is gone from the export |
| Hidden layers | catalog `/OCProperties /D /OFF` groups with names | medium | report only (see Checkpoint #4) |
| **Earlier versions inside the file** | incremental updates (see History) | **high** when > 1 revision | `automatic`: every pdfDoco export rebuilds the file, so earlier versions are never carried over. Say so. |
| **Changed after signing** | a signature's `/ByteRange` ends before the file does (see History) | **high** | explain; offer Compare |
| Tracking links | link URIs with `utm_*`, `fbclid`, `gclid`, `mc_eid` or similar query params; also mailto addresses | info | report (a future link cleaner) |
| Document ID | trailer `/ID` (links copies of the same file together) | info | `automatic`: exports get a new ID (verify, Checkpoint #4) |
| Publishing check | missing Title, missing `/Lang`, `DisplayDocTitle` off, untagged (`/MarkInfo /Marked` absent) | info, in its own "Publishing" group | edit (Title, Language, Display title); tags: honest note |

- Every finding shows its **exact evidence**, so the user sees *what* leaks, not just that something does.
- High-severity items sort first.
- An empty report is a green state: `Nothing personal found in this file.`

**JPEG segment reader** (shared by GPS detection and the clean step; no dependency needed):

```ts
// src/xray/jpegSegments.ts
export interface JpegSegment { marker: number; start: number; end: number } // [start, end) includes marker + length

export function listJpegSegments(b: Uint8Array): JpegSegment[] {
  const out: JpegSegment[] = [];
  if (b[0] !== 0xff || b[1] !== 0xd8) return out;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda /* SOS: entropy-coded data follows */ || marker === 0xd9) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    out.push({ marker, start: i, end: i + 2 + len });
    i += 2 + len;
  }
  return out;
}

/** Lossless: drops APP1 (Exif/XMP), APP13 (IPTC/Photoshop) and COM. Keeps APP0 (JFIF), APP2 (ICC colour) and APP14 (Adobe colour transform). */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const drop = new Set([0xe1, 0xed, 0xfe]);
  const segs = listJpegSegments(b).filter((s) => drop.has(s.marker));
  if (segs.length === 0) return b;
  const parts: Uint8Array[] = [];
  let pos = 0;
  for (const s of segs) { parts.push(b.subarray(pos, s.start)); pos = s.end; }
  parts.push(b.subarray(pos));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
```

(Exif parsing: read the TIFF header in APP1 after `Exif\0\0`, handle both byte orders, follow IFD0 → `0x8825` GPS IFD, and convert the rational degrees/minutes/seconds. About 80 lines; unit-test it with a fixture JPEG carrying known GPS.)

#### 2. Fix: edit and clean

**Edit** (top of the sheet, per group: `SET_GROUP_DOCINFO`, undoable):
- Fields: Title, Author, Subject, Keywords, Language (a searchable select of common BCP 47 tags, plus free text), and `Show title instead of file name in viewers` (`DisplayDocTitle`).
- Each field shows the current source value as placeholder text and has a small `×` to remove it.
- Title suggestion: when empty or a file path, offer the group name.
- Batch: `Apply to all documents` copies Author, Language and Keywords (never Title) to every group.

**Default metadata policy for every export** (this fixes "two facts", item 1). `resolveDocInfo(group, sources)`:
- Title, Author, Subject, Keywords: the group's edits, else the **first PDF source in the group**'s values. Title falls back to the group name when the source has none.
- Language: the edit, else the first source's catalog `/Lang`.
- Creator: the first source's Creator (the app that made the original).
- **Producer: `pdfDoco`.** Never pdf-lib's URL.
- CreationDate: the first source's; ModDate: now.
- XMP: not carried over; the export writes `/Info` only. XMP would go stale and contradict the new Info. X-Ray says so: `XMP metadata is not kept in exports.`
- Redacted exports keep their current behaviour: everything blank and no source values. The redaction scrub always wins over this policy.

**Clean** (`Remove on download` section, a checklist bound to `cleanOnExport`, session-wide):
- Items: one per `CleanKey`, each with a count from the report, e.g. `Comments (7)`, `Photo location & camera data (3 images)`.
- `Remove all hidden data` ticks everything.
- While any clean option is on, the TopBar caption next to Download reads `Hidden data will be removed` (like the existing password caption), so it's never forgotten.
- What each key does inside `cleanHiddenData(outDoc, opts)`:
  - `docInfo`: leave the Info dict empty (no Title, Author, Creator, Producer or dates). `PDFDocument.create()` has already written Creator, Producer and both dates, and `setProducer("")` only writes an empty string, so **delete every key** from the trailer's Info dict: `doc.getInfoDict()` → `for (const k of dict.keys()) dict.delete(k)`.
  - `xmp`: delete catalog `/Metadata` and every page's and image's `/Metadata`.
  - `imageMetadata`: `stripJpegMetadata()` on every `DCTDecode` stream (lossless) and delete image `/Metadata`.
  - `comments`: remove non-Link, non-Widget annotations (and their `/Popup`) from every `/Annots`.
  - `attachments`: remove `FileAttachment` annotations and catalog `/Names /EmbeddedFiles`.
  - `javascript`: remove catalog `/Names /JavaScript` and `/OpenAction` when it is JS; remove `/AA` everywhere; remove `/A` actions whose `/S` is `JavaScript`, `Launch`, `SubmitForm` or `ImportData`.
  - `pieceInfo`, `thumbnails`: delete page and catalog `/PieceInfo` and page `/Thumb`.
  - `formValues`: clear `/V` on every field and regenerate appearances (`form.updateFieldAppearances()`). If a form can't be rebuilt, the existing flatten path applies.
  - Then `sweepUnreachableObjects()` makes it real.

#### 3. Prove: verify the exported file

- After an export with any clean option or doc-info edit, run `scanPdf()` on **the final downloaded bytes** (same worker).
- Compare findings with what the user asked to remove:
  - **All gone:** green toast `Verified: hidden data removed from report.pdf`.
  - **Something left:** amber toast listing it (e.g. `1 comment could not be removed`), with `Open X-Ray` to inspect. Unlike Redact, this **doesn't block** the download, because metadata leftovers are lower risk than visible redacted text. It is never silent.
- An `X-Ray this export` button in the toast reopens X-Ray on the exported bytes, as a read-only report. Users can see exactly what the recipient will be able to find.

#### 4. History: the time machine (the moment people tell friends about)

- **Revisions.** A PDF saved incrementally keeps every earlier version byte-for-byte in front of the newer one. `findRevisions(bytes)`:
  1. Find every `%%EOF` offset.
  2. For each offset, read the `startxref` value right before it. A candidate prefix is `bytes.subarray(0, endOfLineAfter(%%EOF))`.
  3. Keep a candidate only if its `startxref` is non-zero and points inside the prefix, it is not the first-page section of a linearized file (Checkpoint #4), and pdf.js opens it.
  4. `RevisionInfo = { index, byteLength, pageCount, modDate? }`.
  - Use LiteParse-free code only. `eofSectionCount` is a cross-check in tests, not a dependency.
- **UX:**
  - The History section reads: `This file was saved 4 times. Earlier versions are still inside it.`
  - Then a list: `Version 1 · 12 pages · 3 May 2026` … `Version 4 (current)`.
  - Each earlier version has `Open as a document`, which adds that prefix as a new source and group (`contract.pdf — version 2 of 4`), and **`Compare with current`**, which opens Compare with both groups loaded.
  - This reuses the whole Compare feature. Text diff shows exactly what changed between saves.
- **Signatures:**
  - For each signature field, read `/V /ByteRange [a b c d]`. The signed revision is `c + d`.
  - If the file continues past `c + d` (ignoring trailing whitespace), the report shows: **`Changed after signing`**. Detail: `Signed by "J. Smith" on 2 Jun 2026. 1 later save added or changed content.` Buttons: `Compare signed version with current`.
  - pdfDoco **does not validate certificates** (no trust store). The UI says *"pdfDoco shows what changed; it does not check whether the signature is trusted."*
- **Earlier versions never leak through pdfDoco exports**, because every export rebuilds the file. The report says this right next to the history list.

#### 5. Bulk audit

- When two or more files are loaded, the X-Ray sheet has a `All files` tab: one row per source, with high/medium counts, revisions, GPS yes/no, attachments, and author.
- `Download report (CSV)`: `file,pages,author,creator,producer,created,modified,revisions,changed_after_signing,gps_images,comments,attachments,javascript,hidden_text_pages,high_findings`.
- For compliance teams checking a folder before publishing on a website: drop 50 PDFs, get one table.
- `Clean all and download ZIP` runs the ZIP export with `Remove all hidden data` for this one export (it doesn't change the session setting).

**Tests and fixtures for 4.5** (`scripts/generate-fixtures.mjs` and `src/xray/*.test.ts`):
- `xray-everything.pdf`, with:
  - Info with a Windows path in Title
  - XMP with `xmpMM:History`
  - a JPEG with GPS + serial
  - a sticky note by "Reviewer A"
  - an attachment
  - document JavaScript
  - 150 KB `/PieceInfo`
  - a `/Thumb`
  - text outside the CropBox
  - a hidden OCG layer
  - a tracking link
- `xray-incremental-3.pdf` (3 revisions with visible text changes), `xray-signed-then-edited.pdf`, and the existing `edge-linearized.pdf` (must report **1** revision).
- Each detector finds its item. Clean removes every removable item (verified with `scanPdf` on the output **and** by grepping the uncompressed save for marker strings).
- Revisions: version 1 opens and shows the original text, and Compare finds the change.
- Default policy: exporting a titled PDF keeps its Title and Author, and Producer is `pdfDoco` (regression test for "two facts", item 1).
- Playwright: open X-Ray, tick "Remove all hidden data", download, and the green "Verified" toast appears.

---

### Phase 4 acceptance checklist

- [x] The finalizer is the only place that calls `save()` for PDF exports. The leak check and the X-Ray check run on the final bytes.
- [x] The sweep runs on every export, and a test proves removed objects are absent from the bytes.
- [x] "Smaller file" never returns a larger file, never touches text, and is remembered.
- [x] Blank-page detection passes the `blank-mixed.pdf` matrix. Deletion is one undo step.
- [x] Stamps land in the right visible corner at all four rotations, on cropped and redacted pages. Bates continues across ZIP files and has an index CSV.
- [x] The leave warning appears only when there are unexported edits. Autosave is opt-in, never stores passwords, and restores OCR and redactions.
- [x] Ordinary exports keep Title/Author and say `Producer: pdfDoco`.
- [x] X-Ray finds every item in `xray-everything.pdf`. Clean removes them, and the export is verified. History opens earlier versions and compares them.
- [x] No new runtime dependencies, and the main chunk stays under budget: the X-Ray, stamps, compress and autosave modules are lazy chunks.
- [x] Every new control is keyboard-reachable, labelled, and works in light/dark themes and on mobile (sheets become bottom sheets).

---

## Build Later Backlog

High-value features deliberately kept **out of v1** so the first releases stay small and calm. Each one reuses engines and code the plan already has. Rough order of value. (Compress, metadata, blank pages, page numbers/Bates and don't-lose-work moved into [Phase 4](#phase-4-specification--everyday-tools--privacy-x-ray).)

| # | Feature | Why it matters | How (reuses) | Effort |
| --- | --- | --- | --- | --- |
| 1 | **Fill & Sign** | One of the most-searched PDF tasks, and the strongest privacy pitch: nobody wants to upload contracts. | Fill AcroForm fields and optionally flatten (`@cantoo/pdf-lib` forms API); place a drawn, typed or image signature, plus text and date stamps, as page overlays stored in source space (`SrcRect`). | M |
| 2 | **Protect / remove password** | Common, quick task. | `@cantoo/pdf-lib` encryption on export (AES-256) as one optional field; removing a password already happens on every export, so just name it in the UI. | S |
| 3 | **Export pages as images** | Common conversion (PDF → PNG/JPG). | `pdfjs-dist` renders at 150/300 DPI → `fflate` ZIP; reuses 6d's resolution presets. | S |
| 4 | **Whole document as Markdown ("Copy for AI")** | Very common need in 2026; nearly free. | LiteParse already outputs `markdown`; one action on the group header, with an optional local PII scrubber later. | S |

Still parked from earlier planning: Auto-Bookmarks outline builder, Ink-Saver dark-slide inverter. Ideas that grew out of Phase 4 and wait for later: a tracking-link cleaner (strip `utm_*` and similar from link URLs), removing hidden-layer content, and a target-size compressor ("make it under 10 MB").

---

## Open Questions / Verification Items During Build
- **LiteParse geometry basis (Phase 1, day one) — VERIFIED (`src/pdf/coords.parity.test.ts`, v2.26.0):**
  - `textItems` / `words` and reported `lpPage.width`/`height` are measured from the **effective `CropBox`** (not raw `MediaBox`), with non-zero origin shifted to `(0, 0)` and `/Rotate` (`0 | 90 | 180 | 270`) already applied. `liteParseToSrc()` matches `pdf.js` across all 4 geometry fixtures (`Δx = 0.0000`, `Δy = 0.0025–0.0032` from font ascent/baseline rounding).
  - **Extra finding for Feature 5 (Smart Crop):** `contentBounds` is returned **unrotated** relative to the CropBox and can be **negative** when content lies outside the CropBox (`OUTSIDE_MARGIN` on `geom-cropped-rotated.pdf`: `x = -49.53, y = -48.84`). Auto-trim must undo rotation assumptions for `contentBounds` and clamp to `[0..1]`.
- **LiteParse `tex_math` spike (Checkpoint #2) — VERIFIED (`src/math/texMathSpike.test.ts`, v2.26.0):**
  - Although `tex_math` symbols exist inside `liteparse_wasm_bg.wasm`, parsing a PDF with `/CMMI10` and `/CMR10` font names emitted `markdown="*a*\n\n*E = mc* <sup>2</sup>\n\n*b*"` (`hasLatex = false`). Per Checkpoint #2, **6c Tier 1 is dropped** — all Equation Copy goes straight to Tier 2 (`pix2text-mfr-int8` via vendored `FormulaService`).
- **`ppu-paddle-ocr` exports (Checkpoint #3) — VENDORED (`src/vendor/ppu-paddle-ocr/`, v6.12.0):**
  - MIT `formula.service`, `tokenizer`, `table.service`, `structure`, and `document/image-tensor` files vendored with `LICENSE` intact. Upstream feature request drafted in [`docs/UPSTREAM_PPU_PADDLE_OCR_REQUEST.md`](docs/UPSTREAM_PPU_PADDLE_OCR_REQUEST.md) for the project owner to file.
- **AcroForm rebuild after merge (Checkpoint #3) — PARTIALLY VERIFIED (`src/pdf/exportPdf.test.ts`):**
  - Merging `forms-a.pdf` + `forms-b.pdf` cleanly rebuilds `/AcroForm` with de-duplicated field names (`agree`, `agree_2`, `full_name`, `full_name_2`, `tier`, `tier_2`) and preserves text values, checkbox state, and radio group selections. **Key pitfall caught:** `@cantoo/pdf-lib` stores `/T` as **`PDFHexString`**, not only `PDFString` — both must be decoded when renaming.
  - Still to verify later: calculated fields (`/CO`) and real-reader smoke check (Acrobat / Chrome / Preview).
- **Owner-password-only files in `@cantoo/pdf-lib` — VERIFIED (`src/pdf/exportPdf.test.ts`):**
  - Loads and re-saves unencrypted without a prompt **only when passed `password: ""` explicitly** (`password: undefined` throws *"Input document to `PDFDocument.load` is encrypted"*). Fixed in `src/pdf/exportPdf.ts`.
- **Benchmark `PP-OCRv6_tiny` latency in browser:** Measure single-threaded WASM vs. cross-origin-isolated multi-threaded WASM vs. WebGPU on a typical laptop CPU for full-page scans vs. small Magic Copy crops (tune batching/progress UX accordingly).
- **Evaluate `SLANet_plus` accuracy & memory in browser:** Compare `SLANet_plus` (~8 MB, the export `ppu-paddle-ocr` pins) side-by-side against LiteParse's heuristic `extractBlocks` on borderless/merged real-world tables to verify it earns its download slot.
- **Select model mirror host:** Pick an `InYourOwnBrowser` Hugging Face repo vs. Cloudflare R2 bucket to host pinned weights + `LICENSE` files + `sha256.json`.
- **Verify Safari `ClipboardItem` Word MathML paste:** Test `copyEquationForWord` across Chrome, Edge, Firefox, and Safari pasting into Word desktop, Word for Web, OneNote, and LibreOffice Math.
- **Verify `@cantoo/pdf-lib` operator typing for `3 Tr` — VERIFIED (`src/pdf/invisibleTextLayer.test.ts`):**
  - `@cantoo/pdf-lib@2.11.1` exports typed `PDFOperatorNames.SetFontAndSize`, `SetTextHorizontalScaling`, `SetTextMatrix`, `ShowText`, `setTextRenderingMode(TextRenderingMode.Invisible)`, `font.encodeText(): PDFHexString`, `font.getCharacterSet(): number[]`, and `page.node.newFontDictionary(font.name, font.ref): PDFName`.
  - `@cantoo/fontkit@2.0.12` cleanly subsets `LiberationSans-Regular.ttf` (OFL-1.1); both `pdf.js` and LiteParse WASM extract Latin, accented, Cyrillic, and Greek invisible text at exact aligned positions. Unsupported codepoints (e.g., emojis) are sanitized via `font.getCharacterSet()` before encoding.
- **Phase 4 export checks (Checkpoint #4) — VERIFIED (`@cantoo/pdf-lib@2.11.1`):**
  - **Hidden layers:** `copyPages()` keeps page `/Resources /Properties` OCG refs while dropping catalog `/OCProperties`, which makes off-by-default layers visible. Fixed via `preserveOcProperties()` in `exportGroupsToPdfBytes()` and `exportGroupWithRedactions()`.
  - **Accessibility tags:** `copyPages()` drops catalog `/StructTreeRoot` and `/MarkInfo`; X-Ray Publishing section notes *"Accessibility tags are not kept in exports."*
  - **Trailer `/ID`:** `@cantoo/pdf-lib@2.11.1` writes no trailer `/ID`; `finalizeAndSavePdf()` writes a fresh random 16-byte `[id, id]` pair via `crypto.getRandomValues()`.
  - **Linearized revisions:** `edge-linearized.pdf` has 1 `%%EOF`; `findRevisions()` also skips first-page linearization sections in 2-`%%EOF` linearized PDFs so both report 1 revision (and 2 when followed by an incremental update).
  - **Safari image APIs:** `compress.ts` checks `bitmap.width`/`bitmap.height` after `createImageBitmap` resize and falls back to `drawImage` scaling and detached `<canvas>` when `OffscreenCanvas` is missing.
- **Already measured for Phase 4 (main d4a5abb, `@cantoo/pdf-lib@2.11.1`):**
  - `PDFDocument.create()` writes Creator and Producer `pdf-lib (https://github.com/Hopding/pdf-lib)` plus both dates.
  - `copyPages()` drops the source's `/Info`, XMP and `/Lang`.
  - `PDFDocument.load()` rewrites Producer, Creator and ModDate unless `{ updateMetadata: false }`.
  - Deleting a dict key leaves the referenced object in the saved file until `context.delete(ref)`.
- **Optional COOP/COEP headers on deploy:** Confirm Cloudflare Pages `_headers` config for multi-threaded WASM SIMD without breaking any external links or downloads.
