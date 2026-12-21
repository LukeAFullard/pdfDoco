# Test Fixture Corpus

Deterministic, synthetically generated PDFs used by Vitest unit, parity, and export tests.
All files are created locally by `scripts/generate-fixtures.mjs` (`npm run fixtures`) — **License: MIT** (same as `pdfDoco`, no third-party or copyrighted content).

| File | Purpose |
| --- | --- |
| `geom-rotations.pdf` | 4 pages with `/Rotate` 0, 90, 180, 270 and known marker words (`TOPLEFT`, `CENTER`, `BOTRIGHT`). |
| `geom-nonzero-origin.pdf` | Page with `MediaBox = [50, 100, 650, 900]` and marker words. |
| `geom-cropped.pdf` | `MediaBox = [0, 0, 612, 792]`, `CropBox = [72, 72, 540, 720]`, markers inside (`INSIDE_TL`, `INSIDE_BR`) and outside (`OUTSIDE_MARGIN`). Used for Checkpoint #1. |
| `geom-cropped-rotated.pdf` | Combines non-zero origin `MediaBox`, smaller `CropBox`, and `/Rotate 90`. Used for Checkpoint #1. |
| `geom-mixed-sizes.pdf` | 3 distinct page sizes (Letter portrait, A4 landscape, 300×400 pt card). |
| `content-multipage-headers.pdf` | 8 pages with running header/footer, body text, internal link on p. 1 → p. 5, and PDF outline bookmarks. |
| `content-scan-only.pdf` | 2 pages containing only full-page embedded raster PNGs (zero text layer). |
| `security-user-pw.pdf` | AES-256 encrypted PDF with user password `secret123`. |
| `security-owner-only.pdf` | Encrypted PDF with empty user password `""` and owner password `owner123` (restricted print/copy). |
| `forms-a.pdf`, `forms-b.pdf` | Two AcroForm PDFs with clashing field name `full_name`, checkbox `agree`, and radio group `tier` (Checkpoint #3). |
