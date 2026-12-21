// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { zlibSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import {
  exportAndVerifyRedactedPdf,
  findRepeatMatchesForBox,
  type RedactExportPage,
  type VerifyBytesFn,
} from "./exportRedacted";
import { loadUnicodeFontBytes } from "./unicodeFont";
import type { DocGroup, SourceFile } from "../state/types";

/** Tiny valid solid white PNG bytes for Node tests (no DOM canvas needed). */
function makeWhitePng(width = 64, height = 64): Uint8Array {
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

async function createLiteParseVerifier(): Promise<VerifyBytesFn> {
  const wasmBytes = readFileSync(
    join(process.cwd(), "node_modules", "@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm")
  );
  await initLiteParse({ module_or_path: wasmBytes });
  const parser = new LiteParse({
    ocrEnabled: false,
    outputFormat: "json",
    extractAnnotations: true,
    extractFormFields: true,
    extractDocumentMetadata: true,
  });
  return async (bytes) => {
    const parsed = await parser.parse(bytes);
    return {
      pageTexts: parsed.pages.map((p) => p.text ?? ""),
      metaText: [parsed.creator ?? "", parsed.producer ?? "", JSON.stringify(parsed.docMeta ?? {})].join("\n"),
    };
  };
}

function makeFakeCanvas() {
  return {
    width: 64,
    height: 64,
    getContext: () => ({
      fillStyle: "",
      fillRect: () => {},
    }),
  } as unknown as HTMLCanvasElement;
}

describe("exportRedacted", () => {
  it("removes redacted phrase, keeps untouched words searchable, strips matching bookmarks, and verifies clean", async () => {
    const fontBytes = await loadUnicodeFontBytes();
    const verifyBytes = await createLiteParseVerifier();
    const pngBytes = makeWhitePng();

    const page: RedactExportPage = {
      visibleWidthPt: 600,
      visibleHeightPt: 800,
      boxes: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      words: [
        { text: "PublicHeader", rect: { x: 0.1, y: 0.05, width: 0.2, height: 0.04 } },
        { text: "SecretSSN", rect: { x: 0.12, y: 0.21, width: 0.2, height: 0.03 } },
        { text: "SafeFooter", rect: { x: 0.1, y: 0.85, width: 0.2, height: 0.04 } },
      ],
      photographic: false,
      renderToCanvas: async () => makeFakeCanvas(),
      encodeCanvas: async () => pngBytes,
      copyUntouchedInto: async () => {},
    };

    const res = await exportAndVerifyRedactedPdf(
      [page],
      ["Public Summary", "SecretSSN Appendix"],
      fontBytes,
      verifyBytes,
      [
        { title: "Public Summary", targetPageIndex: 0 },
        { title: "SecretSSN Appendix", targetPageIndex: 0 },
      ]
    );

    expect(res.check).toEqual({ status: "verified" });
    const parsed = await verifyBytes(res.bytes);
    expect(parsed.pageTexts[0]).toContain("PublicHeader");
    expect(parsed.pageTexts[0]).toContain("SafeFooter");
    expect(parsed.pageTexts[0]).not.toContain("SecretSSN");
  });

  it("reports 'elsewhere' when the redacted phrase still exists unredacted on page 2", async () => {
    const fontBytes = await loadUnicodeFontBytes();
    const verifyBytes = await createLiteParseVerifier();
    const pngBytes = makeWhitePng();

    // Build a real page 2 PDF containing the secret phrase
    const src2 = await PDFDocument.create();
    const helv = await src2.embedFont(StandardFonts.Helvetica);
    const p2 = src2.addPage([600, 800]);
    p2.drawText("Still mentions SecretName here.", { x: 60, y: 700, size: 14, font: helv, color: rgb(0, 0, 0) });
    const src2Bytes = await src2.save();

    const pages: RedactExportPage[] = [
      {
        visibleWidthPt: 600,
        visibleHeightPt: 800,
        boxes: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
        words: [{ text: "SecretName", rect: { x: 0.12, y: 0.21, width: 0.2, height: 0.03 } }],
        photographic: false,
        renderToCanvas: async () => makeFakeCanvas(),
        encodeCanvas: async () => pngBytes,
        copyUntouchedInto: async () => {},
      },
      {
        visibleWidthPt: 600,
        visibleHeightPt: 800,
        boxes: [],
        words: [],
        photographic: false,
        renderToCanvas: async () => makeFakeCanvas(),
        copyUntouchedInto: async (outDoc) => {
          const loaded = await PDFDocument.load(src2Bytes);
          const [copied] = await outDoc.copyPages(loaded, [0]);
          outDoc.addPage(copied);
        },
      },
    ];

    const res = await exportAndVerifyRedactedPdf(pages, [], fontBytes, verifyBytes);
    expect(res.check.status).toBe("elsewhere");
    if (res.check.status === "elsewhere") {
      expect(res.check.matches[0].text).toBe("SecretName");
      expect(res.check.matches[0].pages).toEqual([2]);
    }
  });

  it("reports 'unverifiable' when a redaction box covers no readable text", async () => {
    const fontBytes = await loadUnicodeFontBytes();
    const verifyBytes = await createLiteParseVerifier();
    const pngBytes = makeWhitePng();

    const page: RedactExportPage = {
      visibleWidthPt: 600,
      visibleHeightPt: 800,
      boxes: [{ x: 0.1, y: 0.2, width: 0.2, height: 0.05 }],
      words: [],
      photographic: false,
      renderToCanvas: async () => makeFakeCanvas(),
      encodeCanvas: async () => pngBytes,
      copyUntouchedInto: async () => {},
    };

    const res = await exportAndVerifyRedactedPdf([page], [], fontBytes, verifyBytes);
    expect(res.check).toEqual({ status: "unverifiable" });
  });

  it("throws and refuses export if redacted text leaks on its own page or metadata", async () => {
    const fontBytes = await loadUnicodeFontBytes();
    const pngBytes = makeWhitePng();

    const page: RedactExportPage = {
      visibleWidthPt: 600,
      visibleHeightPt: 800,
      boxes: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      words: [{ text: "TopSecret", rect: { x: 0.12, y: 0.21, width: 0.2, height: 0.03 } }],
      photographic: false,
      renderToCanvas: async () => makeFakeCanvas(),
      encodeCanvas: async () => pngBytes,
      copyUntouchedInto: async () => {},
    };

    const leakyVerifier: VerifyBytesFn = async () => ({
      pageTexts: ["TopSecret still here"],
      metaText: "",
    });

    await expect(
      exportAndVerifyRedactedPdf([page], [], fontBytes, leakyVerifier)
    ).rejects.toThrow(/refusing to export/i);
  });

  it("finds repeat unredacted matches across pages for 'Also redact N other matches'", () => {
    const liteParsePages = new Map();
    liteParsePages.set(0, {
      pageIndex: 0,
      width: 600,
      height: 800,
      text: "Jane Doe signed.",
      markdown: "",
      words: [
        { text: "Jane", rect: { x: 0.1, y: 0.2, width: 0.1, height: 0.03 }, lineIndex: 0 },
        { text: "Doe", rect: { x: 0.21, y: 0.2, width: 0.1, height: 0.03 }, lineIndex: 0 },
        { text: "signed.", rect: { x: 0.32, y: 0.2, width: 0.1, height: 0.03 }, lineIndex: 0 },
      ],
      lines: [],
      blocks: [],
      figureBoxes: [],
    });
    liteParsePages.set(1, {
      pageIndex: 1,
      width: 600,
      height: 800,
      text: "Copy for Jane Doe",
      markdown: "",
      words: [
        { text: "Copy", rect: { x: 0.1, y: 0.4, width: 0.1, height: 0.03 }, lineIndex: 0 },
        { text: "for", rect: { x: 0.21, y: 0.4, width: 0.08, height: 0.03 }, lineIndex: 0 },
        { text: "Jane", rect: { x: 0.3, y: 0.4, width: 0.1, height: 0.03 }, lineIndex: 0 },
        { text: "Doe", rect: { x: 0.41, y: 0.4, width: 0.1, height: 0.03 }, lineIndex: 0 },
      ],
      lines: [],
      blocks: [],
      figureBoxes: [],
    });

    const src: SourceFile = {
      id: "s1",
      name: "doc.pdf",
      kind: "pdf",
      bytes: new Uint8Array(),
      pageCount: 2,
      pages: [
        { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
        { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
      ],
      liteParsePages,
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };
    const group: DocGroup = {
      id: "g1",
      name: "doc",
      colorToken: "#2A4BD7",
      pages: [
        { id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "p2", sourceId: "s1", sourcePageIndex: 1, rotation: 0, redactions: [] },
      ],
    };

    const res = findRepeatMatchesForBox(
      { x: 0.09, y: 0.19, width: 0.22, height: 0.05 },
      group.pages[0],
      group,
      { s1: src }
    );
    expect(res.canSearch).toBe(true);
    expect(res.phrase).toBe("Jane Doe");
    expect(res.matches).toHaveLength(1);
    expect(res.matches[0].pageId).toBe("p2");
    expect(res.matches[0].pageNumber).toBe(2);
  });
});
