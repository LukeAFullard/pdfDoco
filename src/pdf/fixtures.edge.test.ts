// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { zlibSync } from "fflate";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import { PDFDocument, PDFName, StandardFonts } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { convertComplexity, convertLiteParsePage } from "./liteparseConvert";
import { exportGroupsToPdfBytes } from "./exportPdf";
import { exportGroupWithRedactions } from "./exportRedacted";
import { loadUnicodeFontBytes } from "./unicodeFont";
import { extractTableFromRegion } from "../table/tableExtractor";
import { normalizeRotation } from "./coords";
import type { DocGroup, Rotation, SourceFile, SourcePageGeom } from "../state/types";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

function makeWhitePng(width = 16, height = 16): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([lenBuf, body, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width * 3; x++) raw[rowStart + 1 + x] = 255;
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlibSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ])
  );
}

function loadFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES_DIR, name)));
}

async function extractPdfJsInfo(bytes: Uint8Array) {
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 });
  try {
    const doc = await loadingTask.promise;
    const texts: string[] = [];
    const geoms: SourcePageGeom[] = [];
    let signatureCount = 0;

    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      const [x0, y0, x1, y1] = page.view;
      geoms.push({
        box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        intrinsicRotation: normalizeRotation(page.rotate) as Rotation,
      });
      const content = await page.getTextContent();
      texts.push(
        content.items
          .map((it) => ("str" in it ? it.str : ""))
          .join(" ")
      );
      const annots = await page.getAnnotations();
      for (const a of annots) {
        if (a.subtype === "Widget" && a.fieldType === "Sig") {
          signatureCount++;
        }
      }
      page.cleanup();
    }
    return { numPages: doc.numPages, texts, geoms, signatureCount };
  } finally {
    await loadingTask.destroy();
  }
}

function makeSource(
  id: string,
  name: string,
  bytes: Uint8Array,
  geoms: SourcePageGeom[],
  overrides?: Partial<SourceFile>
): SourceFile {
  return {
    id,
    name,
    kind: "pdf",
    bytes,
    pageCount: geoms.length,
    pages: geoms,
    liteParsePages: new Map(),
    outline: [],
    hasForm: false,
    signatureCount: 0,
    ...overrides,
  };
}

function makeGroup(src: SourceFile): DocGroup {
  return {
    id: `g-${src.id}`,
    name: src.name.replace(/\.pdf$/i, ""),
    colorToken: "#2A4BD7",
    pages: Array.from({ length: src.pageCount }, (_, i) => ({
      id: `${src.id}-p${i}`,
      sourceId: src.id,
      sourcePageIndex: i,
      rotation: 0,
      redactions: [],
    })),
  };
}

describe("Expanded PDF edge fixtures & 500-page stress tests", () => {
  beforeAll(async () => {
    const wasmBytes = readFileSync(
      join(
        process.cwd(),
        "node_modules",
        "@llamaindex",
        "liteparse-wasm",
        "pkg",
        "liteparse_wasm_bg.wasm"
      )
    );
    await initLiteParse({ module_or_path: wasmBytes });
  });

  it("detects digital signature widgets on security-signed.pdf", async () => {
    const bytes = loadFixture("security-signed.pdf");
    const info = await extractPdfJsInfo(bytes);
    expect(info.signatureCount).toBeGreaterThanOrEqual(1);
    expect(info.texts[0]).toContain("Digitally Signed Agreement");
  });

  it("reports fullPageImage + existing text layer on content-scan-with-text.pdf and preserves text on Clean Scan export", async () => {
    const bytes = loadFixture("content-scan-with-text.pdf");
    const info = await extractPdfJsInfo(bytes);
    const parser = new LiteParse({
      ocrEnabled: false,
      outputFormat: "json",
      emitWordBoxes: true,
      includeComplexity: true,
    });
    try {
      const stats = await parser.isComplex(bytes);
      expect(stats).toHaveLength(1);
      const sig = convertComplexity(stats[0]);
      expect(sig.fullPageImage).toBe(true);
      expect(sig.textLength).toBeGreaterThan(50);
      expect(sig.needsOcr).toBe(false);

      const parsed = await parser.parse(bytes);
      const converted = convertLiteParsePage(parsed.pages[0], info.geoms[0]);
      const src = makeSource("swt", "content-scan-with-text.pdf", bytes, info.geoms, {
        signals: [sig],
        liteParsePages: new Map([[0, converted.page]]),
      });
      const group = makeGroup(src);
      group.pages[0].cleanScan = { preset: "auto", deskew: true, angleDeg: 0, revision: 1 };

      const unicodeFontBytes = await loadUnicodeFontBytes();
      const out = await exportGroupsToPdfBytes([group], { [src.id]: src }, {
        renderCleanScan: async () => ({
          bytes: makeWhitePng(64, 64),
          mime: "image/png",
          angleDeg: 0,
        }),
        unicodeFontBytes,
      });
      const outInfo = await extractPdfJsInfo(out.bytes);
      expect(outInfo.texts[0]).toContain("Scanned Invoice 90210");
    } finally {
      parser.free();
    }
  });

  it("extracts CJK text in both pdf.js and LiteParse from content-cjk.pdf", async () => {
    const bytes = loadFixture("content-cjk.pdf");
    const info = await extractPdfJsInfo(bytes);
    expect(info.texts[0]).toContain("東京都の報告書");

    const parser = new LiteParse({ ocrEnabled: false, outputFormat: "json", emitWordBoxes: true });
    try {
      const parsed = await parser.parse(bytes);
      expect(parsed.pages[0].text).toContain("東京都の報告書");
    } finally {
      parser.free();
    }
  });

  it("extracts a multi-row table from content-table.pdf", async () => {
    const bytes = loadFixture("content-table.pdf");
    const info = await extractPdfJsInfo(bytes);
    const parser = new LiteParse({
      ocrEnabled: false,
      outputFormat: "json",
      emitWordBoxes: true,
      extractBlocks: true,
      extractContentBounds: true,
    });
    try {
      const parsed = await parser.parse(bytes);
      const converted = convertLiteParsePage(parsed.pages[0], info.geoms[0]);
      expect(converted.page.text).toContain("Widgets");
      expect(converted.page.text).toContain("890");
      const table = extractTableFromRegion(converted.page, undefined, {
        x: 0.05,
        y: 0.1,
        width: 0.9,
        height: 0.35,
      });
      expect(table.rows.length).toBeGreaterThanOrEqual(4);
      expect(table.rows[0].length).toBeGreaterThanOrEqual(3);
    } finally {
      parser.free();
    }
  });

  it("extracts formula lines from content-math.pdf", async () => {
    const bytes = loadFixture("content-math.pdf");
    const parser = new LiteParse({ ocrEnabled: false, outputFormat: "json" });
    try {
      const parsed = await parser.parse(bytes);
      expect(parsed.pages[0].text).toContain("E = mc^2");
      expect(parsed.pages[0].text).toContain("f(x) = (a + b) / c");
    } finally {
      parser.free();
    }
  });

  it("strips revision-1 secrets from edge-incremental.pdf when redacting", async () => {
    const bytes = loadFixture("edge-incremental.pdf");
    const raw = Buffer.from(bytes).toString("latin1");
    expect((raw.match(/%%EOF/g) ?? []).length).toBe(2);
    expect(raw).toContain("OLD_SECRET_REV1");

    const info = await extractPdfJsInfo(bytes);
    expect(info.texts[0]).toContain("PUBLIC_REV2_TEXT");

    const src = makeSource("inc", "edge-incremental.pdf", bytes, info.geoms);
    const group = makeGroup(src);
    group.pages[0].redactions = [{ x: 0.05, y: 0.05, width: 0.6, height: 0.15 }];

    const res = await exportGroupWithRedactions(
      group,
      { [src.id]: src },
      new Uint8Array(),
      async () => ({ width: 16, height: 16, getContext: () => null } as unknown as HTMLCanvasElement),
      async (outBytes) => {
        const checkInfo = await extractPdfJsInfo(outBytes);
        return { pageTexts: checkInfo.texts, metaText: "" };
      },
      undefined,
      async () => makeWhitePng(16, 16)
    );

    const outRaw = Buffer.from(res.bytes).toString("latin1");
    expect(outRaw).not.toContain("OLD_SECRET_REV1");
    expect(outRaw).not.toContain("PUBLIC_REV2_TEXT");
    expect((outRaw.match(/%%EOF/g) ?? []).length).toBe(1);
  });

  it("recovers text and re-exports cleanly from edge-broken-xref.pdf and edge-linearized.pdf", async () => {
    for (const [name, expected] of [
      ["edge-broken-xref.pdf", "Recovered after broken xref"],
      ["edge-linearized.pdf", "Linearized Document Sample"],
    ] as const) {
      const bytes = loadFixture(name);
      const info = await extractPdfJsInfo(bytes);
      expect(info.texts[0]).toContain(expected);

      const src = makeSource(name, name, bytes, info.geoms);
      const out = await exportGroupsToPdfBytes([makeGroup(src)], { [src.id]: src });
      const outInfo = await extractPdfJsInfo(out.bytes);
      expect(outInfo.numPages).toBe(1);
      expect(outInfo.texts[0]).toContain(expected);
    }
  });

  it("preserves /CO calculation order and rewrites /AA /C /JS references across single export, merge, collision, and redaction", async () => {
    const { PDFArray, PDFDict, PDFHexString, PDFString } = await import("@cantoo/pdf-lib");
    const calcBytes = loadFixture("forms-calculated.pdf");
    const formABytes = loadFixture("forms-a.pdf");
    const calcInfo = await extractPdfJsInfo(calcBytes);
    const formAInfo = await extractPdfJsInfo(formABytes);

    const calcSrc1 = makeSource("calc1", "forms-calculated.pdf", calcBytes, calcInfo.geoms, {
      hasForm: true,
    });
    const calcSrc2 = makeSource("calc2", "forms-calculated-copy.pdf", calcBytes, calcInfo.geoms, {
      hasForm: true,
    });
    const formASrc = makeSource("fa", "forms-a.pdf", formABytes, formAInfo.geoms, {
      hasForm: true,
    });

    const readCalcJs = (doc: PDFDocument, fieldName: string) => {
      const f = doc.getForm().getFields().find((x) => x.getName() === fieldName);
      const aa = f?.acroField.dict.lookupMaybe(PDFName.of("AA"), PDFDict);
      const c = aa?.lookupMaybe(PDFName.of("C"), PDFDict);
      const js = c?.get(PDFName.of("JS"));
      return js instanceof PDFString || js instanceof PDFHexString ? js.decodeText() : "";
    };
    const readCoNames = (doc: PDFDocument) => {
      const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
      const co = acro?.lookupMaybe(PDFName.of("CO"), PDFArray);
      const names: string[] = [];
      if (co) {
        for (let i = 0; i < co.size(); i++) {
          const d = doc.context.lookupMaybe(co.get(i), PDFDict);
          const t = d?.get(PDFName.of("T"));
          if (t instanceof PDFString || t instanceof PDFHexString) names.push(t.decodeText());
        }
      }
      return names;
    };

    // 1. Single export
    const singleOut = await exportGroupsToPdfBytes([makeGroup(calcSrc1)], { calc1: calcSrc1 });
    const singleDoc = await PDFDocument.load(singleOut.bytes);
    expect(readCoNames(singleDoc)).toEqual(["total"]);
    expect(readCalcJs(singleDoc, "total")).toContain('this.getField("qty")');
    expect(readCalcJs(singleDoc, "total")).toContain('this.getField("price")');

    // 2. Non-colliding merge (forms-calculated + forms-a)
    const nonCollideGroup: DocGroup = {
      id: "g-nc",
      name: "nc",
      colorToken: "#2A4BD7",
      pages: [
        { id: "nc1", sourceId: "calc1", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "nc2", sourceId: "fa", sourcePageIndex: 0, rotation: 0, redactions: [] },
      ],
    };
    const ncOut = await exportGroupsToPdfBytes([nonCollideGroup], {
      calc1: calcSrc1,
      fa: formASrc,
    });
    const ncDoc = await PDFDocument.load(ncOut.bytes);
    expect(readCoNames(ncDoc)).toEqual(["total"]);
    expect(readCalcJs(ncDoc, "total")).toContain('this.getField("qty")');

    // 3. Colliding merge (two copies of forms-calculated) -> /CO has both & JS rewritten for copy 2
    const collideGroup: DocGroup = {
      id: "g-col",
      name: "col",
      colorToken: "#2A4BD7",
      pages: [
        { id: "c1", sourceId: "calc1", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "c2", sourceId: "calc2", sourcePageIndex: 0, rotation: 0, redactions: [] },
      ],
    };
    const colOut = await exportGroupsToPdfBytes([collideGroup], {
      calc1: calcSrc1,
      calc2: calcSrc2,
    });
    const colDoc = await PDFDocument.load(colOut.bytes);
    expect(readCoNames(colDoc).sort()).toEqual(["total", "total_2"]);
    expect(readCalcJs(colDoc, "total")).toContain('"qty"');
    expect(readCalcJs(colDoc, "total_2")).toContain('"qty_2"');
    expect(readCalcJs(colDoc, "total_2")).toContain('"price_2"');

    // 4. Redacting page 1 of a 2-page group preserves /CO and /AA /C /JS on untouched page 2
    const redactGroup: DocGroup = {
      id: "g-red",
      name: "red",
      colorToken: "#2A4BD7",
      pages: [
        {
          id: "r1",
          sourceId: "fa",
          sourcePageIndex: 0,
          rotation: 0,
          redactions: [{ x: 0.05, y: 0.05, width: 0.4, height: 0.1 }],
        },
        { id: "r2", sourceId: "calc1", sourcePageIndex: 0, rotation: 0, redactions: [] },
      ],
    };
    const redOut = await exportGroupWithRedactions(
      redactGroup,
      { fa: formASrc, calc1: calcSrc1 },
      new Uint8Array(),
      async () => ({ width: 16, height: 16, getContext: () => null } as unknown as HTMLCanvasElement),
      async () => ({ pageTexts: ["", ""], metaText: "", pageExtraTexts: ["", ""] }),
      undefined,
      async () => makeWhitePng(16, 16)
    );
    const redDoc = await PDFDocument.load(redOut.bytes);
    expect(readCoNames(redDoc)).toEqual(["total"]);
    expect(readCalcJs(redDoc, "total")).toContain('"qty"');
  });

  it("keeps OCR suggestion on short page-number-only or vector-outlined pages in convertComplexity", () => {
    const base = {
      pageNumber: 1,
      textLength: 8,
      textCoverage: 0.002,
      hasSubstantialImages: false,
      imageBlockCount: 0,
      imageCoverage: 0,
      largestImageCoverage: 0,
      fullPageImage: false,
      uncoveredVectorArea: undefined as number | undefined,
      isGarbled: false,
      pageArea: 484704,
      needsOcr: true,
      reasons: ["sparse-text"],
      layout: undefined,
    };

    // Short page number only (< 40 chars) -> keep needsOcr: true
    expect(convertComplexity(base).needsOcr).toBe(true);

    // Body text drawn as vector outlines (uncoveredVectorArea > 0) -> keep needsOcr: true
    expect(
      convertComplexity({ ...base, textLength: 120, uncoveredVectorArea: 0.35 }).needsOcr
    ).toBe(true);

    // Vector/outline reason -> keep needsOcr: true
    expect(
      convertComplexity({ ...base, textLength: 120, reasons: ["vector-text"] }).needsOcr
    ).toBe(true);

    // Clean born-digital text-only page (>= 40 chars, zero images, zero uncovered vectors) -> needsOcr: false
    expect(convertComplexity({ ...base, textLength: 120 }).needsOcr).toBe(false);

    // A full page of real text with a big filled shape or figures is born-digital, not a scan
    expect(
      convertComplexity({ ...base, textLength: 1015, reasons: ["vector-text"] }).needsOcr
    ).toBe(false);
    expect(
      convertComplexity({
        ...base,
        textLength: 366,
        hasSubstantialImages: true,
        imageBlockCount: 4,
        imageCoverage: 0.08,
        reasons: ["sparse-text", "embedded-images"],
      }).needsOcr
    ).toBe(false);
    // ...but garbled text still asks for OCR
    expect(
      convertComplexity({ ...base, textLength: 1015, isGarbled: true, reasons: ["garbled"] }).needsOcr
    ).toBe(true);
  });

  it("rewrites only field-accessor arguments in rewriteCalcJsFieldNames without altering labels or operators", async () => {
    const { rewriteCalcJsFieldNames } = await import("./exportPdf");
    const renameMap = new Map([
      ["s2::qty", "qty_2"],
      ["s2::price", "price_2"],
    ]);
    const js = [
      'const label = "qty";',
      'event.value = Number(this.getField("qty").value) * Number(this.getField(\'price\').value);',
      'AFSimple_Calculate("PRD", new Array("qty", "price"));',
    ].join("\n");
    const out = rewriteCalcJsFieldNames(js, "s2", renameMap);
    expect(out).toContain('const label = "qty";');
    expect(out).toContain('this.getField("qty_2")');
    expect(out).toContain("this.getField('price_2')");
    expect(out).toContain('AFSimple_Calculate("PRD", new Array("qty_2", "price_2"))');
  });

  it("extracts non-background vectorBounds even when a full-page white background fill is present", async () => {
    const { rgb } = await import("@cantoo/pdf-lib");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    // Full-page unstroked white background fill
    page.drawRectangle({ x: 0, y: 0, width: 600, height: 800, color: rgb(1, 1, 1) });
    // Narrower vector chart drawn outside centered text
    page.drawRectangle({
      x: 40,
      y: 200,
      width: 520,
      height: 220,
      borderColor: rgb(0.1, 0.2, 0.7),
      borderWidth: 2,
    });
    page.drawLine({ start: { x: 40, y: 200 }, end: { x: 560, y: 420 }, thickness: 1.5 });
    page.drawText("Centered title", { x: 240, y: 650, size: 14, font });
    const bytes = await doc.save();

    const parser = new LiteParse({
      ocrEnabled: false,
      outputFormat: "json",
      extractBlocks: true,
      extractContentBounds: true,
      extractVectorGraphics: true,
    });
    try {
      const parsed = await parser.parse(bytes);
      const converted = convertLiteParsePage(parsed.pages[0], {
        box: { x: 0, y: 0, width: 600, height: 800 },
        intrinsicRotation: 0,
      });
      expect(converted.page.vectorBounds).toBeDefined();
      const vb = converted.page.vectorBounds!;
      // Full-page white background was excluded, chart bounds kept (~x=40..560 of 600 -> ~0.067..0.933)
      expect(vb.x).toBeGreaterThan(0.03);
      expect(vb.x).toBeLessThan(0.1);
      expect(vb.x + vb.width).toBeGreaterThan(0.9);
      expect(vb.x + vb.width).toBeLessThan(0.97);
    } finally {
      parser.free();
    }
  });

  it(
    "handles a programmatic 500-page PDF via batched export and LiteParse openBatchSession",
    async () => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (let i = 0; i < 500; i++) {
        const page = doc.addPage([612, 792]);
        page.drawText(`Stress test page ${i + 1} of 500`, { x: 72, y: 720, size: 12, font });
      }
      const bytes = await doc.save();

      // 1. Batched export keeps font shared (no 500x font bloat)
      const geoms: SourcePageGeom[] = Array.from({ length: 500 }, () => ({
        box: { x: 0, y: 0, width: 612, height: 792 },
        intrinsicRotation: 0,
      }));
      const src = makeSource("s500", "stress-500.pdf", bytes, geoms);
      const exported = await exportGroupsToPdfBytes([makeGroup(src)], { [src.id]: src });
      expect(exported.bytes.byteLength).toBeLessThan(bytes.byteLength * 2.5);

      const exportedDoc = await PDFDocument.load(exported.bytes);
      expect(exportedDoc.getPageCount()).toBe(500);

      // 2. LiteParse openBatchSession(bytes, 25) parses all 500 pages cleanly across 20 batches
      const parser = new LiteParse({ ocrEnabled: false, outputFormat: "json" });
      try {
        const session = await parser.openBatchSession(bytes, 25);
        let parsedPages = 0;
        let batches = 0;
        try {
          while (true) {
            const batch = await session.nextBatch();
            if (!batch) break;
            batches++;
            parsedPages += batch.result.pages.length;
          }
        } finally {
          session.free();
        }
        expect(parsedPages).toBe(500);
        expect(batches).toBe(20);
      } finally {
        parser.free();
      }
    },
    30_000
  );
});
