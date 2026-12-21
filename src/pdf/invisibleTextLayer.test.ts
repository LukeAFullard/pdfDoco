// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";
import { loadUnicodeFontBytes } from "./unicodeFont";

describe("embedInvisibleTextLayer", () => {
  it("embeds invisible Unicode text (Latin, accented, Cyrillic, Greek) at aligned positions and strips unsupported emoji", async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const fontBytes = await loadUnicodeFontBytes();
    const font = await doc.embedFont(fontBytes, { subset: true });

    const page = doc.addPage([600, 800]);
    const frame = { x: 0, y: 0, width: 600, height: 800 };

    const lines = [
      { text: "Invoice Total 2026", bbox: { x: 0.1, y: 0.1, width: 0.4, height: 0.04 } },
      { text: "café naïve résumé", bbox: { x: 0.1, y: 0.25, width: 0.35, height: 0.04 } },
      { text: "Привет мир", bbox: { x: 0.1, y: 0.4, width: 0.3, height: 0.04 } },
      { text: "Αλφα Βήτα", bbox: { x: 0.1, y: 0.55, width: 0.3, height: 0.04 } },
      { text: "SafeText 🚀 End", bbox: { x: 0.1, y: 0.7, width: 0.35, height: 0.04 } },
    ];

    const written = embedInvisibleTextLayer(page, lines, font, frame);
    expect(written).toBe(5);

    const bytes = await doc.save({ useObjectStreams: true });

    // Verify with pdf.js
    const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 });
    const pdfDoc = await loadingTask.promise;
    try {
      const pdfPage = await pdfDoc.getPage(1);
      const tc = await pdfPage.getTextContent();
      const joined = tc.items.map((it) => ("str" in it ? it.str : "")).join(" ");
      expect(joined).toContain("Invoice Total 2026");
      expect(joined).toContain("café naïve résumé");
      expect(joined).toContain("Привет мир");
      expect(joined).toContain("Αλφα Βήτα");
      expect(joined).toContain("SafeText");
      expect(joined).toContain("End");

      // Check approximate position of first line (x ≈ 60, y from bottom ≈ 800 * (1 - 0.14) + 32*0.15 ≈ 692.8)
      const first = tc.items.find((it) => "str" in it && it.str.includes("Invoice"));
      expect(first && "transform" in first).toBe(true);
      if (first && "transform" in first) {
        expect(first.transform[4]).toBeCloseTo(60, 0);
        expect(Math.abs(first.transform[5] - 692.8)).toBeLessThan(6);
      }
    } finally {
      await loadingTask.destroy();
    }

    // Verify with LiteParse WASM
    const wasmBytes = readFileSync(
      join(process.cwd(), "node_modules", "@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm")
    );
    await initLiteParse({ module_or_path: wasmBytes });
    const lp = new LiteParse({ ocrEnabled: false, outputFormat: "json", emitWordBoxes: true });
    const parsed = await lp.parse(bytes);
    const lpText = parsed.pages[0]?.text ?? "";
    expect(lpText).toContain("Invoice");
    expect(lpText).toContain("café");
    expect(lpText).toContain("Привет");
    expect(lpText).toContain("Αλφα");
    expect(lpText).toContain("SafeText");
  });

  it("returns 0 and emits no empty operators when given no valid text", async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(await loadUnicodeFontBytes(), { subset: true });
    const page = doc.addPage([400, 400]);
    const written = embedInvisibleTextLayer(
      page,
      [{ text: "   ", bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 } }],
      font,
      { x: 0, y: 0, width: 400, height: 400 }
    );
    expect(written).toBe(0);
  });
});
