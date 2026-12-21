# Draft Upstream Feature Request for `ppu-paddle-ocr`

*(For the project owner to file at `https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr/issues` — not submitted automatically.)*

**Title:** Publicly export `FormulaService`, `parseFormulaTokenizer`, and `TableService` from `ppu-paddle-ocr/web`

**Body:**
Hi! Thanks for building `ppu-paddle-ocr` — the browser OCR runtime and pre-packaged `PP-OCRv6_tiny` / `SLANet_plus` / `pix2text-mfr-int8` support are great.

We're using `ppu-paddle-ocr@6.12.0` (`ppu-paddle-ocr/web`) inside [pdfDoco](https://github.com/LukeAFullard/pdfDoco) for client-side region extraction (on-demand OCR, region table structure recovery, and equation-to-LaTeX copy). Calling `recognizeDocument()` always loads the full layout model (~130 MB), which is much too heavy when the user has already drawn a tight box around a single table or equation.

Right now, `FormulaService`, `parseFormulaTokenizer`, `TableService`, `decodeTableStructure`, `SLANET_SIZE`, and `SLANEXT_SIZE` exist inside `core/formula/*` and `core/table/*`, but aren't listed on `package.json` `exports` or re-exported from `ppu-paddle-ocr/web`.

Could you consider exporting those from `ppu-paddle-ocr/web` (or a dedicated subpath like `ppu-paddle-ocr/core`)? That would let browser apps run lightweight, on-demand table/formula recognition without vendoring internal files or pulling in the full layout model.

Until then, we've vendored those MIT-licensed files from `ppu-paddle-ocr@6.12.0` with their license notice intact. Happy to send a small PR if you'd like!
