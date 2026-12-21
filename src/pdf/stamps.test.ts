import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { defaultStampSpec, drawStamp, writeBatesPageLabels } from "./stamps";
import { exportGroupsAsZip } from "./exportPdf";
import { exportAndVerifyRedactedPdf } from "./exportRedacted";
import type { DocGroup, SourceFile, StampSpec } from "../state/types";

const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures", name)));

function makeSource(id: string, name: string, bytes: Uint8Array, pageCount: number, w = 612, h = 792): SourceFile {
  return {
    id,
    name,
    kind: "pdf",
    bytes,
    pageCount,
    pages: Array.from({ length: pageCount }, () => ({
      box: { x: 0, y: 0, width: w, height: h },
      intrinsicRotation: 0 as const,
    })),
    liteParsePages: new Map(),
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };
}

function mulMat(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

describe("stamps (4.3 Page Numbers & Bates Stamps)", () => {
  it("places upright stamps in the exact visible corner across rotations, CropBox, and non-zero MediaBox", async () => {
    const cases: Array<{ file: string; pos: StampSpec["position"] }> = [
      { file: "geom-rotations.pdf", pos: "bottom-right" },
      { file: "geom-rotations.pdf", pos: "top-left" },
      { file: "geom-cropped.pdf", pos: "bottom-center" },
      { file: "geom-cropped-rotated.pdf", pos: "top-right" },
      { file: "geom-nonzero-origin.pdf", pos: "bottom-left" },
    ];

    for (const c of cases) {
      const doc = await PDFDocument.load(fixtureBytes(c.file), { updateMetadata: false });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const spec: StampSpec = {
        ...defaultStampSpec("bates"),
        enabled: true,
        position: c.pos,
        marginPt: 24,
        fontSizePt: 10,
      };
      const marker = `STAMP_${c.pos.replace("-", "_").toUpperCase()}`;
      for (const page of doc.getPages()) {
        drawStamp(page, marker, font, spec, c.pos);
      }
      const bytes = await doc.save();

      const pdfJs = await pdfjsLib.getDocument({ data: bytes, verbosity: 0 }).promise;
      for (let i = 1; i <= pdfJs.numPages; i++) {
        const page = await pdfJs.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const hit = tc.items.find((it) => "str" in it && it.str.includes(marker)) as
          | { str: string; transform: number[]; width: number }
          | undefined;
        expect(hit, `${c.file} p${i} ${c.pos}`).toBeDefined();

        // Transform text matrix into pdf.js viewport space (top-left origin, y down)
        const vt = mulMat(vp.transform, hit!.transform);
        // Upright horizontal text in viewport space: dx > 0, baseline vertical flip (d < 0 in y-down viewport)
        expect(vt[0], `${c.file} p${i} ${c.pos} vt[0]`).toBeGreaterThan(0);
        expect(Math.abs(vt[1]), `${c.file} p${i} ${c.pos} vt[1]`).toBeLessThan(0.5);

        const [vert, horiz] = c.pos.split("-") as ["top" | "bottom", "left" | "center" | "right"];
        const x = vt[4];
        const y = vt[5]; // baseline from visible top
        if (vert === "top") {
          expect(Math.abs(y - (24 + 10))).toBeLessThan(3);
        } else {
          expect(Math.abs(y - (vp.height - 24))).toBeLessThan(3);
        }
        if (horiz === "left") {
          expect(Math.abs(x - 24)).toBeLessThan(3);
        } else if (horiz === "right") {
          expect(Math.abs(x + hit!.width - (vp.width - 24))).toBeLessThan(3);
        } else {
          expect(Math.abs(x + hit!.width / 2 - vp.width / 2)).toBeLessThan(3);
        }
        page.cleanup();
      }
      await pdfJs.loadingTask?.destroy();
    }
  });

  it("writes /PageLabels readable via pdf.js getPageLabels()", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.addPage([612, 792]);
    writeBatesPageLabels(doc, ["ACME000001", "ACME000002"]);
    const bytes = await doc.save();

    const pdfJs = await pdfjsLib.getDocument({ data: bytes, verbosity: 0 }).promise;
    const labels = await pdfJs.getPageLabels();
    expect(labels).toEqual(["ACME000001", "ACME000002"]);
    await pdfJs.loadingTask?.destroy();
  });

  it("continues Bates across 3 groups in ZIP with bates-index.csv, and restarts page numbers per file", async () => {
    const baseDoc = await PDFDocument.create();
    baseDoc.addPage([400, 400]);
    baseDoc.addPage([400, 400]);
    const baseBytes = await baseDoc.save();
    const sources: Record<string, SourceFile> = {
      s1: makeSource("s1", "a.pdf", baseBytes, 2, 400, 400),
    };
    const groups: DocGroup[] = [
      { id: "g1", name: "First", colorToken: "#2A4BD7", pages: [
        { id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "p2", sourceId: "s1", sourcePageIndex: 1, rotation: 0, redactions: [] },
      ]},
      { id: "g2", name: "Second", colorToken: "#1E7F57", pages: [
        { id: "p3", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
      ]},
      { id: "g3", name: "Third", colorToken: "#9A6E22", pages: [
        { id: "p4", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "p5", sourceId: "s1", sourcePageIndex: 1, rotation: 0, redactions: [] },
      ]},
    ];

    // Bates ZIP
    const batesSpec: StampSpec = {
      ...defaultStampSpec("bates"),
      enabled: true,
      batesPrefix: "ACME",
      batesStart: 1,
      batesDigits: 6,
    };
    const batesZip = await exportGroupsAsZip(groups, sources, { stamps: batesSpec });
    const unpacked = unzipSync(batesZip.bytes);
    expect(unpacked["bates-index.csv"]).toBeDefined();
    const csv = new TextDecoder("utf-8").decode(unpacked["bates-index.csv"]);
    expect(csv).toContain("file,first,last,pages");
    expect(csv).toContain("First.pdf,ACME000001,ACME000002,2");
    expect(csv).toContain("Second.pdf,ACME000003,ACME000003,1");
    expect(csv).toContain("Third.pdf,ACME000004,ACME000005,2");

    // Page numbers ZIP restarts per file
    const pnSpec: StampSpec = {
      ...defaultStampSpec("pageNumbers"),
      enabled: true,
      format: "page-n",
    };
    const pnZip = await exportGroupsAsZip(groups, sources, { stamps: pnSpec });
    const pnUnpacked = unzipSync(pnZip.bytes);
    expect(pnUnpacked["bates-index.csv"]).toBeUndefined();
    const thirdJs = await pdfjsLib.getDocument({ data: pnUnpacked["Third.pdf"].slice(), verbosity: 0 }).promise;
    const p1Text = (await (await thirdJs.getPage(1)).getTextContent()).items
      .map((it) => ("str" in it ? it.str : ""))
      .join(" ");
    expect(p1Text).toContain("Page 1");
    await thirdJs.loadingTask?.destroy();
  });

  it("draws Bates stamp on top of redacted page without tripping the leak check", async () => {
    const fontBytes = new Uint8Array(
      readFileSync(join(process.cwd(), "public/fonts/LiberationSans-Regular.ttf"))
    );
    const res = await exportAndVerifyRedactedPdf(
      [
        {
          renderToCanvas: async () =>
            ({
              width: 300,
              height: 400,
              getContext: () => ({ fillStyle: "", fillRect: () => {} }),
            }) as unknown as HTMLCanvasElement,
          encodeCanvas: async () =>
            new Uint8Array(
              Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
                "base64"
              )
            ),
          copyUntouchedInto: async () => {},
          visibleWidthPt: 612,
          visibleHeightPt: 792,
          boxes: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.05 }],
          words: [{ text: "SECRET", rect: { x: 0.12, y: 0.11, width: 0.1, height: 0.02 } }],
          photographic: false,
        },
      ],
      [],
      fontBytes,
      async () => ({ pageTexts: ["ACME000001"], metaText: "" }),
      undefined,
      {
        stamps: { ...defaultStampSpec("bates"), enabled: true, batesPrefix: "ACME", batesStart: 1, batesDigits: 6 },
      }
    );

    expect(res.check.status).toBe("verified");
    expect(res.finalizeReport.batesRange).toEqual({ first: "ACME000001", last: "ACME000001" });
    const checkDoc = await pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 }).promise;
    const text = (await (await checkDoc.getPage(1)).getTextContent()).items
      .map((it) => ("str" in it ? it.str : ""))
      .join(" ");
    expect(text).toContain("ACME000001");
    await checkDoc.loadingTask?.destroy();
  });

  it("allows Bates legend matching a redacted phrase when clean, but still refuses a genuine leak", async () => {
    const fontBytes = new Uint8Array(
      readFileSync(join(process.cwd(), "public/fonts/LiberationSans-Regular.ttf"))
    );
    const makeJob = () => [
      {
        renderToCanvas: async () =>
          ({
            width: 300,
            height: 400,
            getContext: () => ({ fillStyle: "", fillRect: () => {} }),
          }) as unknown as HTMLCanvasElement,
        encodeCanvas: async () =>
          new Uint8Array(
            Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
              "base64"
            )
          ),
        copyUntouchedInto: async () => {},
        visibleWidthPt: 612,
        visibleHeightPt: 792,
        boxes: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.05 }],
        words: [{ text: "CONFIDENTIAL", rect: { x: 0.12, y: 0.11, width: 0.15, height: 0.02 } }],
        photographic: false,
      },
    ];
    const stampOpts = {
      stamps: {
        ...defaultStampSpec("bates"),
        enabled: true,
        batesPrefix: "ACME",
        batesStart: 1,
        batesDigits: 6,
        legend: "CONFIDENTIAL",
      },
    };

    // Clean redaction: only the drawn Bates legend "CONFIDENTIAL" appears once
    const cleanRes = await exportAndVerifyRedactedPdf(
      makeJob(),
      [],
      fontBytes,
      async () => ({ pageTexts: ["ACME000001 CONFIDENTIAL"], metaText: "" }),
      undefined,
      stampOpts
    );
    expect(cleanRes.check.status).toBe("verified");
    expect(cleanRes.finalizeReport.stampedTextsByPage).toEqual([["ACME000001", "CONFIDENTIAL"]]);

    // Genuine leak: "CONFIDENTIAL" appears twice (once from stamp, once leaked underneath)
    await expect(
      exportAndVerifyRedactedPdf(
        makeJob(),
        [],
        fontBytes,
        async () => ({ pageTexts: ["CONFIDENTIAL ACME000001 CONFIDENTIAL"], metaText: "" }),
        undefined,
        stampOpts
      )
    ).rejects.toThrow(/Redaction leak/);
  });
});
