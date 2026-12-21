# pdfDoco

[![License: MIT](https://img.shields.io/badge/License-MIT-9A6E22.svg)](LICENSE)
[![100% client-side](https://img.shields.io/badge/Files-never%20uploaded-1E7F57.svg)](#privacy)
[![PWA](https://img.shields.io/badge/PWA-works%20offline-16202B.svg)](#offline-and-installing)

**pdfDoco** is a free PDF toolkit that runs entirely in your browser. Merge, split, search, compare, redact, OCR and remove hidden personal data from PDFs, without uploading them anywhere. There is no account and no server: your files are read and written on your own device.

It is part of the **InYourOwnBrowser** family, alongside [TimeDoco](https://github.com/InYourOwnBrowser/TimeDoco) and [GitDoco](https://github.com/InYourOwnBrowser/GitDoco).

![pdfDoco's Organize view with a lease agreement and a quarterly report as page thumbnails](public/landing/screenshot-organize.jpg)

---

## What it does

Load your files once; every tool works on the same pages. No PDF handy? The app's start screen loads sample files that show off every tool.

| | |
|---|---|
| **Organize** | Merge, reorder, rotate, split and delete pages across many files by dragging thumbnails. Drop PNG, JPG or WebP images and they become pages. Collapse documents you're not working on and resize thumbnails with the slider, so two 100-page files stay manageable. |
| **Search** | Search every loaded document at once, with exact phrases (`"in quotes"`) and typo-tolerant matches. Scanned pages are flagged so you know what wasn't searched. |
| **Compare** | Two documents side by side, by text or by pixels, with linked scrolling and a stepper through each change. |
| **Magic Copy** | Draw a box to copy clean text, a table as rows and columns, an equation as LaTeX or MathML for Word, or an embedded image. |
| **Smart Crop** | Trim margins with warnings before you cut into text or images. |
| **Easy Redact** | Redacted pages are rebuilt so the text is gone, not covered. The downloaded file is read back and refused if any redacted words survive. |
| **Privacy X-Ray** | Shows the names, file paths, software, GPS locations, comments, attachments, hidden layers, scripts and earlier versions inside a PDF, removes what you choose, and re-checks the download. Also flags files changed after they were signed. |
| **Make searchable** | On-device OCR adds an invisible text layer to scans. |
| **Clean Scan** | Straightens and whitens scanned pages. |
| **Tools menu** | Page tools for the selected page (Magic Copy, Smart Crop, Redact, Clean Scan), plus Remove blank pages, Page numbers & Bates stamps (continued across files, with a CSV index), and *Keep my workspace* so a closed tab doesn't lose your work. Page tools are also on each page's hover bar, its right-click menu, and the selection bar. |
| **Download** | One merged PDF or a ZIP of separate files, with an optional *Smaller file* checkbox. |
| **Flipbook** | Turn any document into a self-contained flipbook (a folder or one HTML file) you can host anywhere. Readers get two-page spreads on wide screens, zoom (buttons, double-click, Ctrl+scroll, pinch, double-tap), swipe and tap to turn pages on phones, search, a contents list from the PDF's bookmarks, page thumbnails, go-to-page, full screen, and links that work. |

### Keyboard shortcuts

| Key | Action |
|---|---|
| `/` or `Ctrl/Cmd+K` | Search across all documents |
| `Space` or `Enter` | Open the focused page in Page Studio |
| `M` | Magic Copy on the selected page |
| `C` | Smart Crop on the selected page |
| `Delete` | Delete the selected pages |
| Right-click or `Shift+F10` | All actions for a page |
| `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` | Undo, redo |
| `Esc` | Close a popover, leave a tool, clear the selection |
| Arrow keys | Step pages, changes and flipbook spreads |

---

## Privacy

- **No uploads.** PDFs are parsed, edited and saved inside the browser tab with WebAssembly and JavaScript. There is no pdfDoco server that receives files.
- **No tracking inside the app.** No analytics, no third-party fonts, no external calls.
- **One opt-in download.** OCR, table and equation recognition use open-source models (PaddleOCR family, pix2text). They are fetched the first time you use those features, after a prompt that shows their size, then cached locally. Your documents are never part of that request. Set `VITE_MODEL_MIRROR_URL` at build time to serve the models from your own host.
- **Nothing kept by default.** Closing the tab discards your workspace unless you turn on *Keep my workspace*, which stores files and edits in this browser's IndexedDB for up to 7 days. Passwords are never stored.

## Offline and installing

After the first visit, the app is cached by a service worker and opens without a connection. Use your browser's *Install* option to run it as a desktop or mobile app. Large WebAssembly files and OCR models are cached the first time they are used.

---

## Project layout

```
index.html              Landing page (served at /)
app/index.html          The app (served at /app/)
src/
  App.tsx, components/  React UI
  pdf/                  Export, redaction, compression, stamps, layers (pdf-lib)
  xray/                 Privacy X-Ray scanner, cleaner and revision history
  ml/, workers/         On-device OCR, table and equation models (onnxruntime-web)
  search/, diff/        Cross-document search and Compare
  state/                Workspace reducer and autosave (IndexedDB)
  landing/              Landing page script and styles
  styles/tokens.css     Colour tokens shared by the app and the landing page
public/                 Static files (favicon, PDF fonts, landing screenshots, _headers)
tests/e2e/, tests/fixtures/  Playwright tests and the PDF fixture corpus
scripts/                Bundle-size checks, fixture generator, 200 MB stress test
PLAN.md                 Product and architecture plan
```

## Tech stack

- **App:** React 19, TypeScript, Vite, Tailwind CSS, IBM Plex (self-hosted)
- **PDF engines:** [`pdfjs-dist`](https://github.com/mozilla/pdf.js) for rendering, [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) for writing, [`@llamaindex/liteparse-wasm`](https://github.com/run-llama/liteparse) for text layout (loaded on first need)
- **On-device ML:** `onnxruntime-web` with PaddleOCR models via `ppu-paddle-ocr`
- **Other:** MiniSearch, diff-match-patch, fflate, dnd-kit, temml, page-flip
- **Testing:** Vitest + Testing Library, Playwright

---

## Development

Requires Node.js 20 or newer (CI uses 22).

```bash
npm install
```

```bash
npm run dev
```

The landing page is at http://localhost:5173/ and the app at http://localhost:5173/app/.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with cross-origin isolation headers |
| `npm run typecheck` | TypeScript project check |
| `npm test` | Unit and component tests (Vitest) |
| `npm run build` | Type-check, production build, then bundle-size and service-worker checks |
| `npm run preview` | Serve the production build locally |
| `npm run test:e2e` | Playwright end-to-end tests against the preview server (run `npm run build` first) |
| `npm run test:stress` | 200 MB file stress test |
| `npm run fixtures` | Regenerate the PDF test fixtures |

---

## Deploying

pdfDoco is a static site: `npm run build` writes everything to `dist/`.

### Cloudflare Pages (production)

- Build command `npm run build`, output directory `dist`.
- `public/_headers` sets `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`. That makes the page cross-origin isolated, which lets OCR run on several threads.
- `scripts/check-bundle-limits.mjs` fails the build if any file exceeds Cloudflare's 25 MiB per-file limit.

### GitHub Pages (testing)

`.github/workflows/pages.yml` builds the site with `BASE_PATH=/<repo name>/` and publishes it to GitHub Pages. It runs on every push to `main` and can also be run by hand from the Actions tab.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

The site is then at `https://<owner>.github.io/<repo>/`, with the app at `.../app/`.

GitHub Pages cannot send custom headers, so `_headers` is ignored there. Everything works; OCR runs on one thread and is slower than on Cloudflare.

To build for any subfolder yourself:

```bash
BASE_PATH=/pdfDoco/ npm run build
```

---

## License

MIT, see [LICENSE](LICENSE). Third-party packages, fonts and model weights are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); all are MIT, Apache-2.0, BSD, ISC or OFL-1.1.
