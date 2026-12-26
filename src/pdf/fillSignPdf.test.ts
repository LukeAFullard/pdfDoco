import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFDict, degrees } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { exportGroupsToPdfBytes } from "./exportPdf";
import { exportGroupWithRedactions } from "./exportRedacted";
import { srcToView } from "./coords";
import type { DocGroup, FillSignItem, Rotation, SourceFile } from "../state/types";

const fontBytes = new Uint8Array(
  readFileSync(join(process.cwd(), "public/fonts/LiberationSans-Regular.ttf"))
);

// 1x1 blue PNG for signature-image tests
const TINY_PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==",
    "base64"
  )
);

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

async function createFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const form = doc.getForm();
  const tf = form.createTextField("applicant_name");
  tf.addToPage(page, { x: 50, y: 650, width: 250, height: 24 });
  const cb = form.createCheckBox("agree");
  cb.addToPage(page, { x: 50, y: 600, width: 18, height: 18 });
  const rg = form.createRadioGroup("plan");
  rg.addOptionToPage("pro", page, { x: 50, y: 550, width: 18, height: 18 });
  rg.addOptionToPage("free", page, { x: 110, y: 550, width: 18, height: 18 });
  const dd = form.createDropdown("country");
  dd.addOptions(["NZ", "AU", "UK"]);
  dd.addToPage(page, { x: 50, y: 500, width: 120, height: 24 });
  return doc.save();
}

describe("fillSignPdf", () => {
  it("fills Unicode AcroForm fields and flattens by default, or keeps fields editable when requested", async () => {
    const bytes = await createFormPdf();
    const src: SourceFile = {
      id: "form-src",
      name: "form.pdf",
      kind: "pdf",
      bytes,
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: true,
      signatureCount: 0,
    };

    const formValues = {
      applicant_name: "Łukasz Āpirana",
      agree: true,
      plan: "pro",
      country: "NZ",
    };

    // Default export flattens widgets into page content
    const flatGroup: DocGroup = {
      id: "g-flat",
      name: "Signed",
      colorToken: "#2A4BD7",
      pages: [{ id: "p1", sourceId: src.id, sourcePageIndex: 0, rotation: 0, redactions: [], formValues }],
    };
    const flatRes = await exportGroupsToPdfBytes([flatGroup], { [src.id]: src }, { unicodeFontBytes: fontBytes });
    expect(flatRes.formsFlattened).toBe(true);

    const flatJs = await pdfjsLib.getDocument({ data: flatRes.bytes.slice(), verbosity: 0 }).promise;
    const flatPage = await flatJs.getPage(1);
    const flatText = (await flatPage.getTextContent()).items
      .map((i) => ("str" in i ? i.str : ""))
      .join(" ");
    expect(flatText).toContain("Łukasz Āpirana");
    expect(flatText).toContain("NZ");
    expect(await flatPage.getAnnotations()).toHaveLength(0);
    await flatJs.loadingTask?.destroy();

    // Keep fields editable keeps AcroForm intact with updated values
    const editGroup: DocGroup = {
      ...flatGroup,
      id: "g-edit",
      keepFormFieldsEditable: true,
    };
    const editRes = await exportGroupsToPdfBytes([editGroup], { [src.id]: src }, { unicodeFontBytes: fontBytes });
    expect(editRes.formsFlattened).toBe(false);

    const reloaded = await PDFDocument.load(editRes.bytes);
    const acro = reloaded.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    expect(acro).toBeDefined();
    expect(reloaded.getForm().getTextField("applicant_name").getText()).toBe("Łukasz Āpirana");
    expect(reloaded.getForm().getCheckBox("agree").isChecked()).toBe(true);
    expect(reloaded.getForm().getRadioGroup("plan").getSelected()).toBe("pro");
    expect(reloaded.getForm().getDropdown("country").getSelected()).toEqual(["NZ"]);
  });

  it("places upright text, check, cross, and vector/image signatures across 0/90/180/270 rotations & crops and deduplicates reused PNG XObjects", async () => {
    const rotations: Rotation[] = [0, 90, 180, 270];
    const base = await PDFDocument.create();
    for (const rot of rotations) {
      const p = base.addPage([600, 800]);
      p.setCropBox(40, 60, 520, 680);
      p.setRotation(degrees(rot));
    }
    const baseBytes = await base.save();

    const sharedSigBytes = TINY_PNG.slice();
    const src: SourceFile = {
      id: "rot-src",
      name: "rotated.pdf",
      kind: "pdf",
      bytes: baseBytes,
      pageCount: 4,
      pages: rotations.map((rot) => ({
        box: { x: 40, y: 60, width: 520, height: 680 },
        intrinsicRotation: rot,
      })),
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };

    const makeItems = (tag: string): FillSignItem[] => [
      {
        id: `txt-${tag}`,
        kind: "text",
        rect: { x: 0.15, y: 0.2, width: 0.3, height: 0.05 },
        text: `SIGN_${tag}`,
        fontSizePt: 12,
        color: "#111827",
      },
      {
        id: `chk-${tag}`,
        kind: "check",
        rect: { x: 0.5, y: 0.2, width: 0.04, height: 0.03 },
        color: "#163E9C",
      },
      {
        id: `crs-${tag}`,
        kind: "cross",
        rect: { x: 0.6, y: 0.2, width: 0.04, height: 0.03 },
        color: "#0F2942",
      },
      {
        id: `vec-${tag}`,
        kind: "signature-vector",
        rect: { x: 0.15, y: 0.4, width: 0.25, height: 0.08 },
        color: "#163E9C",
        strokes: [
          {
            points: [
              { x: 0.05, y: 0.8, p: 0.3 },
              { x: 0.5, y: 0.2, p: 0.9 },
              { x: 0.95, y: 0.7, p: 0.4 },
            ],
          },
          { points: [{ x: 0.5, y: 0.5, p: 0.6 }] },
        ],
        aspectRatio: 3,
      },
      {
        id: `img-${tag}`,
        kind: "signature-image",
        rect: { x: 0.5, y: 0.4, width: 0.25, height: 0.08 },
        pngBytes: sharedSigBytes,
        aspectRatio: 3,
      },
    ];

    const group: DocGroup = {
      id: "g-rot",
      name: "Rotated",
      colorToken: "#1E7F57",
      pages: rotations.map((_, i) => ({
        id: `rp-${i}`,
        sourceId: src.id,
        sourcePageIndex: i,
        rotation: 0,
        redactions: [],
        fillItems: makeItems(`R${rotations[i]}`),
      })),
    };

    const res = await exportGroupsToPdfBytes([group], { [src.id]: src }, { unicodeFontBytes: fontBytes });

    // Confirm shared signature PNG was embedded only once as an Image XObject
    const outDoc = await PDFDocument.load(res.bytes);
    let imageXObjCount = 0;
    for (const [, obj] of outDoc.context.enumerateIndirectObjects()) {
      const dict = (obj as { dict?: PDFDict }).dict;
      if (dict?.get(PDFName.of("Subtype")) === PDFName.of("Image")) {
        imageXObjCount++;
      }
    }
    expect(imageXObjCount).toBe(1);

    // Verify text items are upright and positioned accurately in pdf.js viewport space
    const jsDoc = await pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 }).promise;
    for (let i = 0; i < 4; i++) {
      const page = await jsDoc.getPage(i + 1);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const marker = `SIGN_R${rotations[i]}`;
      const hit = tc.items.find((it) => "str" in it && it.str.includes(marker)) as
        | { str: string; transform: number[] }
        | undefined;
      expect(hit, marker).toBeDefined();

      const vt = mulMat(vp.transform, hit!.transform);
      expect(vt[0], `${marker} upright dx`).toBeGreaterThan(0);
      expect(Math.abs(vt[1]), `${marker} horizontal`).toBeLessThan(0.5);

      const expectedView = srcToView(
        { x: 0.15, y: 0.2, width: 0.3, height: 0.05 },
        src.pages[i].box,
        undefined,
        rotations[i]
      );
      expect(Math.abs(vt[4] - expectedView.x * vp.width), `${marker} x`).toBeLessThan(4);
      expect(Math.abs(vt[5] - (expectedView.y * vp.height + 12 * 0.88)), `${marker} y`).toBeLessThan(4);
      page.cleanup();
    }
    await jsDoc.loadingTask?.destroy();
  });

  it("keeps signatures on untouched pages when exporting a group that also contains a redacted page", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]);
    doc.addPage([400, 600]);
    const pdfBytes = await doc.save();

    const src: SourceFile = {
      id: "mix-src",
      name: "mixed.pdf",
      kind: "pdf",
      bytes: pdfBytes,
      pageCount: 2,
      pages: [
        { box: { x: 0, y: 0, width: 400, height: 600 }, intrinsicRotation: 0 },
        { box: { x: 0, y: 0, width: 400, height: 600 }, intrinsicRotation: 0 },
      ],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };

    const group: DocGroup = {
      id: "g-mix",
      name: "Mixed",
      colorToken: "#B93A2B",
      pages: [
        {
          id: "mp1",
          sourceId: src.id,
          sourcePageIndex: 0,
          rotation: 0,
          redactions: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.05 }],
        },
        {
          id: "mp2",
          sourceId: src.id,
          sourcePageIndex: 1,
          rotation: 0,
          redactions: [],
          fillItems: [
            {
              id: "sig-untouched",
              kind: "text",
              rect: { x: 0.2, y: 0.7, width: 0.4, height: 0.05 },
              text: "Signed on page 2",
              fontSizePt: 12,
              color: "#111827",
            },
          ],
        },
      ],
    };

    const res = await exportGroupWithRedactions(
      group,
      { [src.id]: src },
      fontBytes,
      async () =>
        ({
          width: 200,
          height: 300,
          getContext: () => ({ fillStyle: "", fillRect: () => {} }),
        }) as unknown as HTMLCanvasElement,
      async () => ({ pageTexts: ["", "Signed on page 2"], metaText: "" }),
      undefined,
      async () => TINY_PNG
    );

    const jsDoc = await pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 }).promise;
    const p2Text = (await (await jsDoc.getPage(2)).getTextContent()).items
      .map((i) => ("str" in i ? i.str : ""))
      .join(" ");
    expect(p2Text).toContain("Signed on page 2");
    await jsDoc.loadingTask?.destroy();
  });
});
