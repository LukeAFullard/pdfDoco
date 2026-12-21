// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import { convertExtractedImage } from "./liteparseConvert";
import { extractRegionTextAndMarkdown } from "./magicCopy";
import type { ParsedLitePage } from "../state/types";

describe("magicCopy", () => {
  beforeAll(async () => {
    const wasmBytes = readFileSync(
      join(process.cwd(), "node_modules", "@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm")
    );
    await initLiteParse({ module_or_path: wasmBytes });
  });

  it("extracts headings, lists, tables, and links as Markdown inside a region", () => {
    const page: ParsedLitePage = {
      pageIndex: 0,
      width: 600,
      height: 800,
      text: "Summary\nFirst item\nVisit Docs",
      markdown: "",
      words: [
        { text: "Visit", rect: { x: 0.1, y: 0.5, width: 0.08, height: 0.02 }, lineIndex: 2 },
        { text: "Docs", rect: { x: 0.19, y: 0.5, width: 0.08, height: 0.02 }, lineIndex: 2 },
      ],
      lines: [
        { text: "Summary", rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.04 }, isRunningBand: false },
        { text: "First item", rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.03 }, isRunningBand: false },
        { text: "Visit Docs", rect: { x: 0.1, y: 0.5, width: 0.2, height: 0.02 }, isRunningBand: false },
        { text: "Outside footer", rect: { x: 0.1, y: 0.92, width: 0.3, height: 0.02 }, isRunningBand: true },
      ],
      blocks: [
        {
          kind: "heading",
          level: 2,
          text: "Summary",
          rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.04 },
        },
        {
          kind: "list_item",
          level: 1,
          ordered: false,
          text: "First item",
          rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.03 },
        },
        {
          kind: "table",
          header: [{ text: "Name" }, { text: "Score" }],
          rows: [[{ text: "A|B" }, { text: "42" }]],
          rect: { x: 0.1, y: 0.3, width: 0.5, height: 0.12 },
        },
        {
          kind: "paragraph",
          text: "Visit Docs",
          rect: { x: 0.1, y: 0.5, width: 0.2, height: 0.02 },
        },
      ],
      figureBoxes: [],
    };

    const res = extractRegionTextAndMarkdown(
      page,
      { x: 0.05, y: 0.05, width: 0.7, height: 0.6 },
      [{ rect: { x: 0.1, y: 0.5, width: 0.18, height: 0.02 }, uri: "https://example.com" }]
    );

    expect(res.isSparse).toBe(false);
    expect(res.plainText).toContain("Summary");
    expect(res.plainText).not.toContain("Outside footer");
    expect(res.markdown).toContain("## Summary");
    expect(res.markdown).toContain("- First item");
    expect(res.markdown).toContain("| Name | Score |");
    expect(res.markdown).toContain("| A\\|B | 42 |");
    expect(res.markdown).toContain("[Visit Docs](https://example.com)");
  });

  it("flags empty/scanned regions as sparse", () => {
    const empty: ParsedLitePage = {
      pageIndex: 0,
      width: 600,
      height: 800,
      text: "",
      markdown: "",
      words: [],
      lines: [],
      blocks: [],
      figureBoxes: [],
    };
    const res = extractRegionTextAndMarkdown(empty, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
    expect(res.isSparse).toBe(true);
    expect(res.wordCount).toBe(0);
  });

  it("extracts raw lossless PNG bytes for an inline embedded image via LiteParse WASM", async () => {
    const { PDFDocument } = await import("@cantoo/pdf-lib");
    const { zlibSync } = await import("fflate");
    const w = 180;
    const h = 120;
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
      const out = new Uint8Array(12 + data.length);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, data.length, false);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(data, 8);
      dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
      return out;
    };
    const ihdr = new Uint8Array(13);
    const idv = new DataView(ihdr.buffer);
    idv.setUint32(0, w, false);
    idv.setUint32(4, h, false);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const raw = new Uint8Array((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      const start = y * (w * 3 + 1);
      for (let x = 0; x < w; x++) {
        raw[start + 1 + x * 3] = 42;
        raw[start + 2 + x * 3] = 75;
        raw[start + 3 + x * 3] = 215;
      }
    }
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const idat = chunk("IDAT", zlibSync(raw));
    const pngParts = [sig, chunk("IHDR", ihdr), idat, chunk("IEND", new Uint8Array(0))];
    const png = new Uint8Array(pngParts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of pngParts) {
      png.set(p, off);
      off += p.length;
    }

    const doc = await PDFDocument.create();
    const img = await doc.embedPng(png);
    const page = doc.addPage([600, 800]);
    page.drawImage(img, { x: 60, y: 400, width: 180, height: 120 });
    const pdfBytes = await doc.save();

    const parser = new LiteParse({
      ocrEnabled: false,
      extractImages: true,
      targetPages: "1",
    });
    const result = await parser.parse(pdfBytes);
    expect(result.images.length).toBe(1);

    const lpPage = result.pages[0];
    const converted = convertExtractedImage(result.images[0], lpPage.width, lpPage.height, 0, 0);
    expect(converted.pixelWidth).toBe(180);
    expect(converted.pixelHeight).toBe(120);
    expect(converted.bytes.byteLength).toBeGreaterThan(100);
    expect(converted.rect.x).toBeCloseTo(0.1, 2);
    expect(converted.rect.y).toBeCloseTo(0.35, 2);
    expect(converted.rect.width).toBeCloseTo(0.3, 2);
    expect(converted.rect.height).toBeCloseTo(0.15, 2);
  });

  it("reports fullPageImage: true on content-scan-only.pdf (background excluded from extractImages)", async () => {
    const bytes = new Uint8Array(
      readFileSync(join(process.cwd(), "tests", "fixtures", "content-scan-only.pdf"))
    );
    const parser = new LiteParse({
      ocrEnabled: false,
      extractImages: true,
      includeComplexity: true,
      targetPages: "1",
    });
    const result = await parser.parse(bytes);
    expect(result.pages[0]?.complexity?.fullPageImage).toBe(true);
    expect(result.pages[0]?.complexity?.needsOcr).toBe(true);
    expect(result.images.length).toBe(0);
  });
});
