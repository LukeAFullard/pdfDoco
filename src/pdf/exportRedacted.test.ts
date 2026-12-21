// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { zlibSync } from "fflate";
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from "@cantoo/pdf-lib";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import {
  exportAndVerifyRedactedPdf,
  findBoxesForElsewhereMatches,
  findRepeatMatchesForBox,
  type RedactExportPage,
  type VerifyBytesFn,
} from "./exportRedacted";
import { extractVerificationTextFromParseResult } from "./redactionVerifyExtract";
import { rotateRectAroundCenter } from "./cleanScan";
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

  it("removes the entire OCR line when a redaction box touches part of it and ignores stale OCR", async () => {
    const { exportGroupWithRedactions } = await import("./exportRedacted");
    const fontBytes = await loadUnicodeFontBytes();
    const verifyBytes = await createLiteParseVerifier();
    const pngBytes = makeWhitePng();

    const baseDoc = await PDFDocument.create();
    baseDoc.addPage([600, 800]);
    const baseBytes = await baseDoc.save();

    const src: SourceFile = {
      id: "ocr-s1",
      name: "scan.pdf",
      kind: "pdf",
      bytes: baseBytes,
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 }],
      signals: [{ needsOcr: true, fullPageImage: false, textLength: 0, reasons: ["scan"] }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };

    // Box only touches the LEFT edge of the 4-word OCR line
    const group: DocGroup = {
      id: "g-ocr-red",
      name: "scan",
      colorToken: "#2A4BD7",
      pages: [
        {
          id: "p1",
          sourceId: "ocr-s1",
          sourcePageIndex: 0,
          rotation: 0,
          redactions: [{ x: 0.1, y: 0.2, width: 0.08, height: 0.04 }],
          ocrOverlay: [
            { text: "Alpha SecretWord Gamma Delta", bbox: { x: 0.1, y: 0.2, width: 0.6, height: 0.04 }, confidence: 0.95 },
            { text: "Keep this line visible", bbox: { x: 0.1, y: 0.5, width: 0.5, height: 0.04 }, confidence: 0.95 },
          ],
          ocrStale: false,
        },
      ],
    };

    const res = await exportGroupWithRedactions(
      group,
      { "ocr-s1": src },
      fontBytes,
      async () => makeFakeCanvas(),
      verifyBytes,
      undefined,
      async () => pngBytes
    );
    expect(res.check.status).toBe("verified");
    const parsed = await verifyBytes(res.bytes);
    expect(parsed.pageTexts[0]).not.toContain("SecretWord");
    expect(parsed.pageTexts[0]).not.toContain("Delta");
    expect(parsed.pageTexts[0]).toContain("Keep this line visible");

    // Stale OCR must never be used or embedded
    group.pages[0].ocrStale = true;
    const staleRes = await exportGroupWithRedactions(
      group,
      { "ocr-s1": src },
      fontBytes,
      async () => makeFakeCanvas(),
      verifyBytes,
      undefined,
      async () => pngBytes
    );
    expect(staleRes.check.status).toBe("unverifiable");
    const staleParsed = await verifyBytes(staleRes.bytes);
    expect(staleParsed.pageTexts[0]).not.toContain("Keep this line visible");
  });

  it("preserves untouched AcroForm, internal links, and nested bookmark tree on redacted export", async () => {
    const { exportGroupWithRedactions } = await import("./exportRedacted");
    const { PDFName, PDFDict } = await import("@cantoo/pdf-lib");
    const fontBytes = await loadUnicodeFontBytes();
    const verifyBytes = await createLiteParseVerifier();
    const pngBytes = makeWhitePng();

    // Create a 2-page PDF with a form field on page 2 and text on page 1
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([600, 800]);
    p1.drawText("ConfidentialAlpha", { x: 60, y: 630, size: 14, font: helv });
    const p2 = doc.addPage([600, 800]);
    p2.drawText("Public destination page", { x: 60, y: 700, size: 14, font: helv });
    const form = doc.getForm();
    const field = form.createTextField("applicant_name");
    field.setText("Alice");
    field.addToPage(p2, { x: 60, y: 600, width: 200, height: 24 });
    const pdfBytes = await doc.save();

    const src: SourceFile = {
      id: "mix",
      name: "mix.pdf",
      kind: "pdf",
      bytes: pdfBytes,
      pageCount: 2,
      pages: [
        { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
        { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
      ],
      links: [
        [],
        [{ rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 }, destPageIndex: 1 }],
      ],
      liteParsePages: new Map([
        [
          0,
          {
            pageIndex: 0,
            width: 600,
            height: 800,
            text: "ConfidentialAlpha",
            markdown: "ConfidentialAlpha",
            words: [
              { text: "ConfidentialAlpha", rect: { x: 0.1, y: 0.19, width: 0.3, height: 0.04 }, lineIndex: 0 },
            ],
            lines: [],
            blocks: [],
            figureBoxes: [],
          },
        ],
      ]),
      outline: [
        {
          title: "Chapter 1",
          sourcePageIndex: 0,
          children: [
            { title: "ConfidentialAlpha Details", sourcePageIndex: 0, children: [] },
            { title: "Section 1.2 Form", sourcePageIndex: 1, children: [] },
          ],
        },
      ],
      hasForm: true,
      signatureCount: 0,
    };

    const group: DocGroup = {
      id: "g-mix",
      name: "mix",
      colorToken: "#2A4BD7",
      pages: [
        {
          id: "m1",
          sourceId: "mix",
          sourcePageIndex: 0,
          rotation: 0,
          redactions: [{ x: 0.08, y: 0.17, width: 0.35, height: 0.08 }],
        },
        {
          id: "m2",
          sourceId: "mix",
          sourcePageIndex: 1,
          rotation: 0,
          redactions: [],
        },
      ],
    };

    const res = await exportGroupWithRedactions(
      group,
      { mix: src },
      fontBytes,
      async () => makeFakeCanvas(),
      verifyBytes,
      undefined,
      async () => pngBytes
    );
    expect(res.check.status).toBe("verified");

    const out = await PDFDocument.load(res.bytes);
    expect(out.getPageCount()).toBe(2);
    // Untouched form field survived with /DA and /DR
    const acro = out.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    expect(acro).toBeDefined();
    expect(acro!.has(PDFName.of("DA"))).toBe(true);
    expect(acro!.has(PDFName.of("DR"))).toBe(true);
    expect(out.getForm().getTextField("applicant_name").getText()).toBe("Alice");

    // Nested bookmark survived (Chapter 1 -> Section 1.2 Form), redacted title pruned
    const outlines = out.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict);
    expect(outlines).toBeDefined();
    const first = out.context.lookupMaybe(outlines!.get(PDFName.of("First")), PDFDict);
    expect(first?.has(PDFName.of("First"))).toBe(true);
    const childTitle = out.context
      .lookupMaybe(first!.get(PDFName.of("First")), PDFDict)
      ?.get(PDFName.of("Title"))
      ?.toString();
    expect(childTitle).toContain("Section 1.2 Form");
  });

  it("does not falsely refuse redacting metadata keywords, dates, or file sizes using LiteParse docMeta extraction", async () => {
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
    const fontBytes = await loadUnicodeFontBytes();
    const pngBytes = makeWhitePng(16, 16);

    const verifyWithExtractor: VerifyBytesFn = async (bytes) => {
      const lp = new LiteParse({
        ocrEnabled: false,
        outputFormat: "json",
        extractAnnotations: true,
        extractFormFields: true,
        extractDocumentMetadata: true,
      });
      try {
        const parsed = await lp.parse(bytes);
        return extractVerificationTextFromParseResult(parsed);
      } finally {
        lp.free();
      }
    };

    const phrases = ["2026", "Date", "Version", "Encrypted", "false", "123"];
    const pages: RedactExportPage[] = [
      {
        visibleWidthPt: 400,
        visibleHeightPt: 400,
        words: phrases.map((text, i) => ({
          text,
          rect: { x: 0.1, y: 0.1 + i * 0.1, width: 0.3, height: 0.05 },
        })),
        boxes: phrases.map((_, i) => ({
          x: 0.08,
          y: 0.09 + i * 0.1,
          width: 0.34,
          height: 0.07,
        })),
        photographic: false,
        renderToCanvas: async () => makeFakeCanvas(),
        encodeCanvas: async () => pngBytes,
        copyUntouchedInto: async () => {},
      },
    ];

    const res = await exportAndVerifyRedactedPdf(pages, [], fontBytes, verifyWithExtractor);
    expect(res.check.status).toBe("verified");
  });

  it("ignores untouched form field names, reports untouched link URIs/form values as elsewhere, and still blocks real /Info leaks", async () => {
    const fontBytes = await loadUnicodeFontBytes();
    const pngBytes = makeWhitePng(16, 16);

    // 1. Form field named "Date" on untouched page 2 must NOT trigger refusal or elsewhere
    const resNameOnly = await exportAndVerifyRedactedPdf(
      [
        {
          visibleWidthPt: 400,
          visibleHeightPt: 400,
          words: [{ text: "Date", rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 } }],
          boxes: [{ x: 0.08, y: 0.08, width: 0.25, height: 0.09 }],
          photographic: false,
          renderToCanvas: async () => makeFakeCanvas(),
          encodeCanvas: async () => pngBytes,
          copyUntouchedInto: async () => {},
        },
        {
          visibleWidthPt: 400,
          visibleHeightPt: 400,
          words: [],
          boxes: [],
          photographic: false,
          renderToCanvas: async () => makeFakeCanvas(),
          copyUntouchedInto: async (outDoc) => {
            const p = outDoc.addPage([400, 400]);
            const tf = outDoc.getForm().createTextField("Date");
            tf.setText("");
            tf.addToPage(p, { x: 50, y: 300, width: 120, height: 24 });
          },
        },
      ],
      [],
      fontBytes,
      async (bytes) => {
        const lp = new LiteParse({
          ocrEnabled: false,
          outputFormat: "json",
          extractAnnotations: true,
          extractFormFields: true,
          extractDocumentMetadata: true,
        });
        try {
          return extractVerificationTextFromParseResult(await lp.parse(bytes));
        } finally {
          lp.free();
        }
      }
    );
    expect(resNameOnly.check.status).toBe("verified");

    // 2. Link URI or form field VALUE matching redacted email on untouched page 2 -> "elsewhere" (not refused)
    const resLinkElsewhere = await exportAndVerifyRedactedPdf(
      [
        {
          visibleWidthPt: 400,
          visibleHeightPt: 400,
          words: [
            { text: "alice@example.com", rect: { x: 0.1, y: 0.1, width: 0.4, height: 0.05 } },
          ],
          boxes: [{ x: 0.08, y: 0.08, width: 0.45, height: 0.09 }],
          photographic: false,
          renderToCanvas: async () => makeFakeCanvas(),
          encodeCanvas: async () => pngBytes,
          copyUntouchedInto: async () => {},
        },
        {
          visibleWidthPt: 400,
          visibleHeightPt: 400,
          words: [],
          boxes: [],
          photographic: false,
          renderToCanvas: async () => makeFakeCanvas(),
          copyUntouchedInto: async (outDoc) => {
            const p = outDoc.addPage([400, 400]);
            const linkRef = outDoc.context.register(
              outDoc.context.obj({
                Type: "Annot",
                Subtype: "Link",
                Rect: [50, 300, 200, 320],
                Border: [0, 0, 0],
                A: { S: "URI", URI: PDFString.of("mailto:alice@example.com") },
              })
            );
            p.node.set(PDFName.of("Annots"), outDoc.context.obj([linkRef]));
          },
        },
      ],
      [],
      fontBytes,
      async (bytes) => {
        const lp = new LiteParse({
          ocrEnabled: false,
          outputFormat: "json",
          extractAnnotations: true,
          extractFormFields: true,
          extractDocumentMetadata: true,
        });
        try {
          return extractVerificationTextFromParseResult(await lp.parse(bytes));
        } finally {
          lp.free();
        }
      }
    );
    expect(resLinkElsewhere.check.status).toBe("elsewhere");
    if (resLinkElsewhere.check.status === "elsewhere") {
      expect(resLinkElsewhere.check.matches).toEqual([
        { text: "alice@example.com", pages: [2] },
      ]);
    }

    // 3. Real leak in /Info metadata (e.g. Title) still throws and refuses export
    await expect(
      exportAndVerifyRedactedPdf(
        [
          {
            visibleWidthPt: 400,
            visibleHeightPt: 400,
            words: [{ text: "TopSecret", rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } }],
            boxes: [{ x: 0.08, y: 0.08, width: 0.35, height: 0.09 }],
            photographic: false,
            renderToCanvas: async () => makeFakeCanvas(),
            encodeCanvas: async () => pngBytes,
            copyUntouchedInto: async () => {},
          },
        ],
        [],
        fontBytes,
        async () => ({ pageTexts: [""], metaText: "Title: TopSecret memo", pageExtraTexts: [""] })
      )
    ).rejects.toThrow(/Redaction leak/i);
  });

  it("matches punctuation variants and applies Clean Scan deskew rotation in findBoxesForElsewhereMatches", () => {
    const rawRect = { x: 0.2, y: 0.2, width: 0.12, height: 0.04 };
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
      liteParsePages: new Map([
        [
          1,
          {
            pageIndex: 1,
            width: 600,
            height: 800,
            text: "Dear Smith, please sign (Smith).",
            markdown: "",
            words: [
              { text: "Dear", rect: { x: 0.1, y: 0.2, width: 0.08, height: 0.04 }, lineIndex: 0 },
              { text: "Smith,", rect: rawRect, lineIndex: 0 },
              { text: "please", rect: { x: 0.35, y: 0.2, width: 0.1, height: 0.04 }, lineIndex: 0 },
              {
                text: "(Smith)",
                rect: { x: 0.5, y: 0.2, width: 0.12, height: 0.04 },
                lineIndex: 0,
              },
            ],
            lines: [],
            blocks: [],
            figureBoxes: [],
          },
        ],
      ]),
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
        {
          id: "p2",
          sourceId: "s1",
          sourcePageIndex: 1,
          rotation: 0,
          redactions: [],
          cleanScan: { preset: "auto", deskew: true, angleDeg: 3, revision: 1 },
        },
      ],
    };

    const boxes = findBoxesForElsewhereMatches(
      [{ text: "Smith", pages: [2] }],
      group,
      { s1: src }
    );
    expect(boxes).toHaveLength(2);
    const expectedFirst = rotateRectAroundCenter(rawRect, 3);
    expect(boxes[0].rect.x).toBeCloseTo(expectedFirst.x, 5);
    expect(boxes[0].rect.y).toBeCloseTo(expectedFirst.y, 5);
    expect(boxes[0].rect.width).toBeCloseTo(expectedFirst.width, 5);
    expect(boxes[0].rect.height).toBeCloseTo(expectedFirst.height, 5);
  });

  it("locates redaction boxes for matching link URIs and form field values on untouched pages", () => {
    const linkRect = { x: 0.1, y: 0.3, width: 0.35, height: 0.04 };
    const formRect = { x: 0.15, y: 0.5, width: 0.3, height: 0.05 };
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
      links: [[], [{ rect: linkRect, uri: "mailto:alice@example.com" }]],
      formWidgets: [[], [{ rect: formRect, value: "Alice Smith" }]],
      liteParsePages: new Map(),
      outline: [],
      hasForm: true,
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

    const boxes = findBoxesForElsewhereMatches(
      [
        { text: "alice@example.com", pages: [2] },
        { text: "Alice Smith", pages: [2] },
      ],
      group,
      { s1: src }
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual({ pageId: "p2", rect: linkRect });
    expect(boxes[1]).toEqual({ pageId: "p2", rect: formRect });
  });
});
