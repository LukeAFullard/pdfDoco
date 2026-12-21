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

  it("preserves /CO calculation order and /AA action on forms-calculated.pdf", async () => {
    const bytes = loadFixture("forms-calculated.pdf");
    const info = await extractPdfJsInfo(bytes);
    const src = makeSource("calc", "forms-calculated.pdf", bytes, info.geoms, { hasForm: true });
    const out = await exportGroupsToPdfBytes([makeGroup(src)], { [src.id]: src });

    const outDoc = await PDFDocument.load(out.bytes);
    const acro = outDoc.catalog.lookup(PDFName.of("AcroForm"));
    expect(acro).toBeTruthy();
    expect(String(acro)).toContain("/CO");

    const fields = outDoc.getForm().getFields();
    const totalField = fields.find((f) => f.getName().endsWith("total"));
    expect(totalField).toBeTruthy();
    expect(totalField!.acroField.dict.get(PDFName.of("AA"))).toBeTruthy();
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
