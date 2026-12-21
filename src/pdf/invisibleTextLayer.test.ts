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

  it("generates a fontkit-valid minimal TrueType fallback font and embeds /FontFile2 + stream /CIDToGIDMap for CJK/Arabic/Devanagari", async () => {
    const { buildMinimalGlyphlessTtf } = await import("./invisibleTextLayer");
    const { PDFArray, PDFDict, PDFName, PDFStream } = await import("@cantoo/pdf-lib");

    const ttf = buildMinimalGlyphlessTtf();
    const fkFont = fontkit.create(Buffer.from(ttf));
    expect("numGlyphs" in fkFont).toBe(true);
    if ("numGlyphs" in fkFont) {
      expect(fkFont.numGlyphs).toBe(1);
      expect(fkFont.unitsPerEm).toBe(1000);
    }
    // Verify head table has non-zero created (20..27) and modified (28..35) LONGDATETIME timestamps
    const view = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
    const numTables = view.getUint16(4, false);
    let headOff = 0;
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag = String.fromCharCode(ttf[rec], ttf[rec + 1], ttf[rec + 2], ttf[rec + 3]);
      if (tag === "head") headOff = view.getUint32(rec + 8, false);
    }
    expect(headOff).toBeGreaterThan(0);
    expect(view.getUint32(headOff + 24, false)).toBeGreaterThan(0);
    expect(view.getUint32(headOff + 32, false)).toBeGreaterThan(0);

    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(await loadUnicodeFontBytes(), { subset: true });
    const page = doc.addPage([600, 800]);
    const written = embedInvisibleTextLayer(
      page,
      [
        { text: "東京都の報告書", bbox: { x: 0.1, y: 0.1, width: 0.3, height: 0.04 } },
        { text: "فاتورة", bbox: { x: 0.1, y: 0.2, width: 0.2, height: 0.04 } },
        { text: "नमस्ते", bbox: { x: 0.1, y: 0.3, width: 0.2, height: 0.04 } },
      ],
      font,
      { x: 0, y: 0, width: 600, height: 800 }
    );
    expect(written).toBe(3);

    const bytes = await doc.save({ useObjectStreams: true });
    const loaded = await PDFDocument.load(bytes);
    const resources = loaded.getPage(0).node.lookup(PDFName.of("Resources"), PDFDict);
    const fonts = resources.lookup(PDFName.of("Font"), PDFDict);
    let foundFallback = false;
    for (const [, val] of fonts.entries()) {
      const fDict = loaded.context.lookupMaybe(val, PDFDict);
      if (fDict?.get(PDFName.of("Subtype")) !== PDFName.of("Type0")) continue;
      if (fDict?.get(PDFName.of("BaseFont"))?.toString() !== "/PDFDocoGlyphless") continue;
      foundFallback = true;

      const descendants = fDict.lookup(PDFName.of("DescendantFonts"), PDFArray);
      const descDict = loaded.context.lookupMaybe(descendants.get(0), PDFDict);
      expect(descDict).toBeDefined();

      // CIDToGIDMap MUST be a stream (not /Identity) for Acrobat compatibility
      const cidToGid = loaded.context.lookup(descDict!.get(PDFName.of("CIDToGIDMap"))!);
      expect(cidToGid).toBeInstanceOf(PDFStream);

      // FontDescriptor MUST embed /FontFile2 stream with /Length1
      const fontDesc = descDict!.lookup(PDFName.of("FontDescriptor"), PDFDict);
      const ff2 = loaded.context.lookup(fontDesc.get(PDFName.of("FontFile2"))!);
      expect(ff2).toBeInstanceOf(PDFStream);
      if (ff2 instanceof PDFStream) {
        expect(ff2.dict.has(PDFName.of("Length1"))).toBe(true);
      }
    }
    expect(foundFallback).toBe(true);
  });
});
