# pdfDoco

[![License: MIT](https://img.shields.io/badge/License-MIT-9A6E22.svg)](LICENSE)
[![100% client-side](https://img.shields.io/badge/Files-never%20uploaded-1E7F57.svg)](#privacy)
[![PWA](https://img.shields.io/badge/PWA-works%20offline-16202B.svg)](#offline-and-installing)

**pdfDoco** is a free PDF toolkit that runs entirely in your browser. Merge, split, fill and sign, search, compare, redact, OCR and remove hidden personal data from PDFs, without uploading them anywhere. There is no account and no server: your files are read and written on your own device.

It is part of the **InYourOwnBrowser** family, alongside [TimeDoco](https://github.com/InYourOwnBrowser/TimeDoco) and [GitDoco](https://github.com/InYourOwnBrowser/GitDoco).

![pdfDoco's Organize view with a lease agreement and a quarterly report as page thumbnails](public/landing/screenshot-organize.jpg)

---

## What it does

Load your files once; every tool works on the same pages. No PDF handy? The app's start screen loads sample files that show off every tool.

| | |
|---|---|
| **Organize** | Merge, reorder, rotate, split and delete pages across many files by dragging thumbnails. Drop PNG, JPG or WebP images and they become pages. Collapse documents you're not working on and resize thumbnails with the slider, so two 100-page files stay manageable. |
| **Fill & Sign** | Fill interactive PDF forms (text, checkboxes, radio buttons and dropdowns), or click anywhere on any page or scan to place text, dates, initials, ticks, crosses and signatures. Draw with a stylus, finger or mouse, type a signature, or use a photo of your signature on paper with automatic background cleanup. Flattens fields on download by default, with an option to keep them editable. |
| **Search** | Search every loaded document at once, with exact phrases (`"in quotes"`) and typo-tolerant matches. Scanned pages are flagged so you know what wasn't searched. |
| **Compare** | Two documents side by side, by text or by pixels, with linked scrolling and a stepper through each change. |
| **Magic Copy** | Draw a box to copy clean text, a table as rows and columns, an equation as LaTeX or MathML for Word, or an embedded image. |
| **Smart Crop** | Trim margins with warnings before you cut into text or images. |
| **Easy Redact** | Redacted pages are rebuilt so the text is gone, not covered. The downloaded file is read back and refused if any redacted words survive. |
| **Privacy X-Ray** | Shows the names, file paths, software, GPS locations, comments, attachments, hidden layers, scripts and earlier versions inside a PDF, removes what you choose, and re-checks the download. Also flags files changed after they were signed. |
| **Make searchable** | On-device OCR adds an invisible text layer to scans. |
| **Clean Scan** | Straightens and whitens scanned pages. |
| **Tools menu** | Page tools for the selected page (Fill & Sign, Magic Copy, Smart Crop, Redact, Clean Scan), plus Remove blank pages, Page numbers & Bates stamps (continued across files, with a CSV index), and *Keep my workspace* so a closed tab doesn't lose your work. Page tools are also on each page's hover bar, its right-click menu, and the selection bar. |
| **Download** | One merged PDF or a ZIP of separate files, with an optional *Smaller file* checkbox. |
| **Flipbook** | Turn any document into a self-contained flipbook (a folder or one HTML file) you can host anywhere. Readers get two-page spreads on wide screens, zoom (buttons, double-click, Ctrl+scroll, pinch, double-tap), swipe and tap to turn pages on phones, search, a contents list from the PDF's bookmarks, page thumbnails, go-to-page, full screen, and links that work. |

### Keyboard shortcuts

| Key | Action |
|---|---|
| `/` or `Ctrl/Cmd+K` | Search across all documents |
| `Space` or `Enter` | Open the focused page in Page Studio |
| `S` | Fill & Sign on the selected page |
| `M` | Magic Copy on the selected page |
| `C` | Smart Crop on the selected page |
| `Delete` | Delete the selected pages |
| Right-click or `Shift+F10` | All actions for a page |
| `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` | Undo, redo |
| `Esc` | Close a popover, leave a tool, clear the selection |
| Arrow keys | Step pages, changes and flipbook spreads |

### Touch screens

| Gesture | Action |
|---|---|
| Tap, double-tap | Select a page, open it in Page Studio |
| Press and hold, then drag | Move a page or a document (a quick swipe scrolls) |
| Stylus or finger in Fill & Sign | Draw a signature, tap to place items, or drag handles to resize |
| One finger in Magic Copy or Redact | Draw a box (switch to **Move** to scroll with one finger instead) |
| Two fingers in Page Studio | Pinch to zoom the page, drag to move it |
| `⋯` on a page | All actions for a page |

---

## Privacy

- **No uploads.** PDFs are parsed, edited and saved inside the browser tab with WebAssembly and JavaScript. There is no pdfDoco server that receives files.
- **No tracking, no third parties.** No analytics, no cookies, no third-party fonts or scripts. The browser only ever talks to the site it was loaded from, which `public/_headers` enforces with a strict Content-Security-Policy (`connect-src 'self'`).
- **Models from the same site.** OCR, table and equation recognition use open-source models (PaddleOCR family, pix2text). The build copies them into `dist/models/` (see below); the app downloads them only after a prompt that shows their size, then caches them locally. Your documents are never part of that request.
- **Nothing kept by default.** Closing the tab discards your workspace and any signature you created unless you turn on *Keep my workspace* (which stores files and edits in this browser's IndexedDB until it is cleared, or until pdfDoco is next opened after 7 days) or tick *Remember on this device* when saving a signature (clearable anytime under *Privacy & licenses*). Passwords are never stored. A visit with those settings off stores nothing beyond the settings you change.
- **Clean downloads on request.** Photos added as pages lose their EXIF/GPS data on import. Other hidden data (metadata, attachments, scripts and more) is removed when you choose it in Privacy X-Ray.
- **Disclosures.** The site's [privacy page](privacy/index.html) and [terms](terms/index.html) describe all of this for visitors. Update the hosting section of the privacy page if you change host.

## Offline and installing

After the first visit, the app is cached by a service worker and opens without a connection. Use your browser's *Install* option to run it as a desktop or mobile app. Large WebAssembly files and OCR models are cached the first time they are used.

---

## Project layout

```
index.html              Landing page (served at /)
app/index.html          The app (served at /app/)
privacy/, terms/        Privacy policy and terms of use pages
blog/                   Blog index and posts (one folder per post; images in public/blog/)
src/
  App.tsx, components/  React UI
  pdf/                  Export, forms & signatures, redaction, compression, stamps, layers (pdf-lib)
  xray/                 Privacy X-Ray scanner, cleaner and revision history
  ml/, workers/         On-device OCR, table and equation models (onnxruntime-web)
  search/, diff/        Cross-document search and Compare
  state/                Workspace reducer and autosave (IndexedDB)
  landing/              Landing page script and styles
  styles/tokens.css     Colour tokens shared by the app and the landing page
public/                 Static files (favicon, PDF fonts, landing screenshots, _headers)
tests/e2e/, tests/fixtures/  Playwright tests and the PDF fixture corpus
scripts/                Model fetch, licence file, bundle/header checks, fixtures, stress test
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
| `npm run build` | Type-check, fetch the OCR models, production build, licence file, then bundle, header and service-worker checks |
| `npm run models` | Download and verify the OCR models into `public/models/` |
| `npm run preview` | Serve the production build locally |
| `npm run test:e2e` | Playwright end-to-end tests against the preview server (run `npm run build` first) |
| `npm run test:stress` | 200 MB file stress test |
| `npm run fixtures` | Regenerate the PDF test fixtures |

---

## Deploying

pdfDoco is a static site: `npm run build` writes everything to `dist/`.

### OCR models

`npm run build` runs `scripts/fetch-models.mjs`, which downloads the OCR, table and equation models (about 93 MiB) from the pinned commit of [snowfluke/ppu-paddle-ocr-models](https://huggingface.co/snowfluke/ppu-paddle-ocr-models), checks every file against the SHA-256 in `src/ml/modelRegistry.ts`, and stores them in `public/models/<commit>/` (git-ignored, reused by later builds; CI caches it). Visitors then download the models from your site, never from Hugging Face. The service worker does not precache them.

- `PDFDOCO_SKIP_MODELS=1 npm run build` skips the download, for quick local builds. OCR will not work in that build.
- `VITE_MODEL_MIRROR_URL=https://… npm run build` points the app at another host instead. That host must send CORS headers, and you must add it to `connect-src` in `public/_headers` and mention it on the privacy page.

### Security headers

`public/_headers` sets the Content-Security-Policy, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and the cross-origin isolation headers. `npm run preview` serves the same headers, so the e2e tests run under the real policy. Inline scripts are allowed by hash: `src/security/csp.test.ts` and the build check fail, printing the line to paste, if a page's inline script or the flipbook player changes.

### Cloudflare Pages (production)

- Build command `npm run build`, output directory `dist`.
- `public/_headers` is applied, including cross-origin isolation, which lets OCR run on several threads.
- Make sure Cloudflare Web Analytics stays **off** for the site (Cloudflare can turn it on automatically for some domains), or update the privacy page.
- `scripts/check-bundle-limits.mjs` fails the build if any file exceeds Cloudflare's 25 MiB per-file limit.

### GitHub Pages (testing)

`.github/workflows/pages.yml` builds the site with `BASE_PATH=/<repo name>/` and publishes it to GitHub Pages. It runs on every push to `main` and can also be run by hand from the Actions tab.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

The site is then at `https://<owner>.github.io/<repo>/`, with the app at `.../app/`.

GitHub Pages cannot send custom headers, so `_headers` is ignored there: there is no Content-Security-Policy, and OCR runs on one thread and is slower than on Cloudflare. Everything else works.

To build for any subfolder yourself:

```bash
BASE_PATH=/pdfDoco/ npm run build
```

---

## License

MIT, see [LICENSE](LICENSE). Third-party packages, fonts and model weights are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); all are MIT, Apache-2.0, BSD, ISC or OFL-1.1. The build writes their full licence texts to `dist/third-party-licenses.txt` (`scripts/generate-licenses.mjs`), linked from the site footer and the app's Privacy & licenses dialog.
