// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { PDFDocument, PDFName, PDFArray, PDFDict } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { exportGroupsAsZip, exportGroupsToPdfBytes } from "./exportPdf";
import { normalizeRotation, pdfToSrc } from "./coords";
import type { DocGroup, LinkAnnotationInfo, OutlineNode, SourceFile, SourcePageGeom } from "../state/types";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

async function loadFixtureSource(
  id: string,
  name: string,
  password?: string
): Promise<SourceFile> {
  const bytes = new Uint8Array(readFileSync(join(FIXTURES_DIR, name)));
  const task = pdfjsLib.getDocument({ data: bytes.slice(), password, verbosity: 0 });
  const doc = await task.promise;

  const pages: SourcePageGeom[] = [];
  const links: LinkAnnotationInfo[][] = [];
  let hasForm = false;
  let signatureCount = 0;

  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const [x0, y0, x1, y1] = page.view;
    const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    pages.push({ box, intrinsicRotation: normalizeRotation(page.rotate) });

    const annots = await page.getAnnotations();
    const pageLinks: LinkAnnotationInfo[] = [];
    for (const a of annots) {
      if (a.subtype === "Widget") {
        hasForm = true;
        if (a.fieldType === "Sig") signatureCount++;
      }
      if (a.subtype === "Link" && Array.isArray(a.rect)) {
        const [rx0, ry0, rx1, ry1] = a.rect as number[];
        const rect = pdfToSrc(
          {
            x: Math.min(rx0, rx1),
            y: Math.min(ry0, ry1),
            width: Math.abs(rx1 - rx0),
            height: Math.abs(ry1 - ry0),
          },
          box
        );
        if (typeof a.url === "string" && a.url) {
          pageLinks.push({ rect, uri: a.url });
        } else if (a.dest && Array.isArray(a.dest)) {
          const destIdx = await doc.getPageIndex(a.dest[0] as Parameters<typeof doc.getPageIndex>[0]);
          pageLinks.push({ rect, destPageIndex: destIdx });
        }
      }
    }
    links.push(pageLinks);
    page.cleanup();
  }

  const rawOutline = await doc.getOutline();
  const outline: OutlineNode[] = [];
  if (rawOutline) {
    for (const item of rawOutline) {
      let sourcePageIndex: number | null = null;
      if (Array.isArray(item.dest) && item.dest[0]) {
        sourcePageIndex = await doc.getPageIndex(item.dest[0] as Parameters<typeof doc.getPageIndex>[0]);
      }
      outline.push({ title: item.title, sourcePageIndex, children: [] });
    }
  }

  const perms = await doc.getPermissions();
  await task.destroy();

  return {
    id,
    name,
    kind: "pdf",
    bytes,
    password,
    wasEncrypted: perms !== null || Boolean(password),
    pageCount: pages.length,
    pages,
    links,
    liteParsePages: new Map(),
    outline,
    hasForm,
    signatureCount,
  };
}

function makeGroup(id: string, name: string, source: SourceFile, pageIndices?: number[]): DocGroup {
  const indices = pageIndices ?? Array.from({ length: source.pageCount }, (_, i) => i);
  return {
    id,
    name,
    colorToken: "#2A4BD7",
    pages: indices.map((idx, n) => ({
      id: `${id}-p-${n}`,
      sourceId: source.id,
      sourcePageIndex: idx,
      rotation: 0,
      redactions: [],
    })),
  };
}

describe("exportPdf", () => {
  it("merges multiple PDFs, applies rotation and crop, and outputs valid page count", async () => {
    const rot = await loadFixtureSource("rot", "geom-rotations.pdf");
    const mixed = await loadFixtureSource("mixed", "geom-mixed-sizes.pdf");
    const g1 = makeGroup("g1", "Merged", rot, [0, 1]);
    g1.pages[0].rotation = 90;
    g1.pages[1].crop = { top: 20, right: 20, bottom: 20, left: 20 };
    const g2 = makeGroup("g2", "Mixed", mixed, [2]);

    const res = await exportGroupsToPdfBytes([g1, g2], { rot, mixed });
    const loaded = await PDFDocument.load(res.bytes);
    expect(loaded.getPageCount()).toBe(3);
    expect(loaded.getPage(0).getRotation().angle).toBe(90);
    // Page 2 had intrinsic /Rotate 90 + user 0
    expect(loaded.getPage(1).getRotation().angle).toBe(90);
    const cb = loaded.getPage(1).getCropBox();
    expect(cb.width).toBeCloseTo(560, 1);
    expect(cb.height).toBeCloseTo(760, 1);
  });

  it("preserves surviving outlines and remaps internal links when pages are deleted", async () => {
    const multi = await loadFixtureSource("multi", "content-multipage-headers.pdf");
    // Keep only pages 0, 4, 7 (originally p1, p5, p8 -> now p0, p1, p2)
    const g = makeGroup("g1", "Report", multi, [0, 4, 7]);
    const res = await exportGroupsToPdfBytes([g], { multi });

    const out = await PDFDocument.load(res.bytes);
    expect(out.getPageCount()).toBe(3);

    // Verify outlines survived
    const task = pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 });
    const pj = await task.promise;
    const outOutline = await pj.getOutline();
    expect(outOutline?.map((o) => o.title)).toEqual([
      "Introduction (Section 1)",
      "Financials (Section 5)",
      "Appendix (Section 8)",
    ]);

    // Verify internal link on page 1 now points to new page index 1 (old p5)
    const p1 = await pj.getPage(1);
    const annots = await p1.getAnnotations();
    const internalLink = annots.find((a) => a.subtype === "Link" && a.dest);
    expect(internalLink).toBeDefined();
    const newTargetIdx = await pj.getPageIndex(
      (internalLink!.dest as unknown[])[0] as Parameters<typeof pj.getPageIndex>[0]
    );
    expect(newTargetIdx).toBe(1);
    p1.cleanup();
    await task.destroy();
  });

  it("bundles multiple groups into a valid ZIP via fflate", async () => {
    const a = await loadFixtureSource("a", "geom-mixed-sizes.pdf");
    const g1 = makeGroup("g1", "Part One", a, [0]);
    const g2 = makeGroup("g2", "Part Two", a, [1, 2]);
    const zip = await exportGroupsAsZip([g1, g2], { a });
    const files = unzipSync(zip.bytes);
    expect(Object.keys(files).sort()).toEqual(["Part One.pdf", "Part Two.pdf"]);
    const p2 = await PDFDocument.load(files["Part Two.pdf"]);
    expect(p2.getPageCount()).toBe(2);
  });

  it("decrypts user-password PDFs when password is supplied", async () => {
    const enc = await loadFixtureSource("enc", "security-user-pw.pdf", "secret123");
    const g = makeGroup("g1", "Decrypted", enc);
    const res = await exportGroupsToPdfBytes([g], { enc });
    expect(res.hasEncryptedInput).toBe(true);
    const plain = await PDFDocument.load(res.bytes); // no password needed
    expect(plain.getPageCount()).toBe(1);
  });

  it("Checkpoint: owner-password-only PDF loads and re-saves without a password prompt", async () => {
    const ownerOnly = await loadFixtureSource("own", "security-owner-only.pdf");
    const g = makeGroup("g1", "OwnerOnly", ownerOnly);
    const res = await exportGroupsToPdfBytes([g], { own: ownerOnly });
    const plain = await PDFDocument.load(res.bytes);
    expect(plain.getPageCount()).toBe(1);
  });

  it("Checkpoint #3: merges two AcroForm PDFs with clashing field names into distinct fillable fields", async () => {
    const fa = await loadFixtureSource("fa", "forms-a.pdf");
    const fb = await loadFixtureSource("fb", "forms-b.pdf");
    const merged = makeGroup("g1", "MergedForms", fa);
    merged.pages.push({
      id: "fb-p0",
      sourceId: fb.id,
      sourcePageIndex: 0,
      rotation: 0,
      redactions: [],
    });

    const res = await exportGroupsToPdfBytes([merged], { fa, fb });
    expect(res.formsFlattened).toBe(false);

    const out = await PDFDocument.load(res.bytes);
    const form = out.getForm();
    const fieldNames = form.getFields().map((f) => f.getName()).sort();
    console.log("Checkpoint #3 merged AcroForm fields:", fieldNames);

    expect(fieldNames).toContain("full_name");
    expect(fieldNames).toContain("full_name_2");
    expect(fieldNames).toContain("agree");
    expect(fieldNames).toContain("agree_2");
    expect(fieldNames).toContain("tier");
    expect(fieldNames).toContain("tier_2");

    // Verify field values remain readable and distinct
    expect(form.getTextField("full_name").getText()).toBe("Alice Smith");
    expect(form.getTextField("full_name_2").getText()).toBe("Bob Jones");
    expect(form.getCheckBox("agree").isChecked()).toBe(true);
    expect(form.getRadioGroup("tier").getSelected()).toBe("pro");
    expect(form.getRadioGroup("tier_2").getSelected()).toBe("pro");

    // Confirm /AcroForm dict exists on catalog
    const acro = out.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    expect(acro).toBeDefined();
    expect(acro!.lookupMaybe(PDFName.of("Fields"), PDFArray)?.size()).toBeGreaterThanOrEqual(6);
  });

  it("embeds fresh ocrOverlay as an invisible searchable text layer extractable by pdf.js", async () => {
    const src = await loadFixtureSource("scan", "geom-mixed-sizes.pdf");
    const fontBytes = new Uint8Array(
      readFileSync(join(process.cwd(), "public", "fonts", "LiberationSans-Regular.ttf"))
    );
    const g = makeGroup("g-ocr", "OcrDoc", src, [0]);
    g.pages[0].ocrOverlay = [
      {
        text: "PDFDOCO_INVISIBLE_OCR_SENTINEL",
        bbox: { x: 0.1, y: 0.2, width: 0.5, height: 0.04 },
        confidence: 0.99,
      },
    ];
    g.pages[0].ocrStale = false;

    const res = await exportGroupsToPdfBytes([g], { scan: src }, { unicodeFontBytes: fontBytes });
    const task = pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 });
    const pj = await task.promise;
    const p1 = await pj.getPage(1);
    const content = await p1.getTextContent();
    const extracted = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    p1.cleanup();
    await task.destroy();

    expect(extracted).toContain("PDFDOCO_INVISIBLE_OCR_SENTINEL");

    // Stale OCR overlay must not be embedded
    g.pages[0].ocrStale = true;
    const staleRes = await exportGroupsToPdfBytes([g], { scan: src }, { unicodeFontBytes: fontBytes });
    const staleTask = pdfjsLib.getDocument({ data: staleRes.bytes.slice(), verbosity: 0 });
    const stalePj = await staleTask.promise;
    const staleP1 = await stalePj.getPage(1);
    const staleContent = await staleP1.getTextContent();
    const staleExtracted = staleContent.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    staleP1.cleanup();
    await staleTask.destroy();

    expect(staleExtracted).not.toContain("PDFDOCO_INVISIBLE_OCR_SENTINEL");
  });

  it("batches copyPages so shared fonts are not duplicated per page", async () => {
    const { StandardFonts } = await import("@cantoo/pdf-lib");
    const big = await PDFDocument.create();
    // Embed real LiberationSans TTF (~400 KB) shared across all 20 pages
    const fontBytes = new Uint8Array(
      readFileSync(join(process.cwd(), "public", "fonts", "LiberationSans-Regular.ttf"))
    );
    const { default: fk } = await import("@cantoo/fontkit");
    big.registerFontkit(fk);
    const embeddedFont = await big.embedFont(fontBytes, { subset: true });
    for (let i = 0; i < 20; i++) {
      const p = big.addPage([600, 800]);
      p.drawText(`Page ${i + 1} sharing one embedded TTF font across twenty pages`, {
        x: 50,
        y: 700,
        size: 14,
        font: embeddedFont,
      });
    }
    const bigBytes = await big.save({ useObjectStreams: true });
    const src: SourceFile = {
      id: "big",
      name: "big.pdf",
      kind: "pdf",
      bytes: bigBytes,
      pageCount: 20,
      pages: Array.from({ length: 20 }, () => ({
        box: { x: 0, y: 0, width: 600, height: 800 },
        intrinsicRotation: 0,
      })),
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };
    const g = makeGroup("g-big", "Big", src);
    const res = await exportGroupsToPdfBytes([g], { big: src });
    // Batched copyPages keeps exported size near original instead of duplicating font 20x
    expect(res.bytes.byteLength).toBeLessThan(bigBytes.byteLength * 2.5);
    expect(StandardFonts.Helvetica).toBeDefined();
  });

  it("preserves /DA, /DR, and multi-level nested /Parent form fields when merging", async () => {
    const fa = await loadFixtureSource("fa", "forms-a.pdf");
    const fb = await loadFixtureSource("fb", "forms-b.pdf");
    const merged = makeGroup("g1", "MergedForms", fa);
    merged.pages.push({
      id: "fb-p0",
      sourceId: fb.id,
      sourcePageIndex: 0,
      rotation: 0,
      redactions: [],
    });

    const res = await exportGroupsToPdfBytes([merged], { fa, fb });
    const out = await PDFDocument.load(res.bytes);
    const acro = out.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
    expect(acro).toBeDefined();
    expect(acro!.has(PDFName.of("DA"))).toBe(true);
    expect(acro!.has(PDFName.of("DR"))).toBe(true);

    // Explicit 2-level nested /Parent hierarchy: root -> mid -> leaf widget
    const makeNested = async (val: string) => {
      const { PDFString } = await import("@cantoo/pdf-lib");
      const d = await PDFDocument.create();
      const pg = d.addPage([600, 800]);
      const root = d.context.obj({ T: PDFString.of("section"), Kids: [] });
      const rootRef = d.context.register(root);
      const mid = d.context.obj({ T: PDFString.of("group"), Parent: rootRef, Kids: [] });
      const midRef = d.context.register(mid);
      const leaf = d.context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Tx",
        T: PDFString.of("leaf"),
        V: PDFString.of(val),
        Rect: [50, 700, 200, 724],
        Parent: midRef,
      });
      const leafRef = d.context.register(leaf);
      mid.set(PDFName.of("Kids"), d.context.obj([leafRef]));
      root.set(PDFName.of("Kids"), d.context.obj([midRef]));
      pg.node.set(PDFName.of("Annots"), d.context.obj([leafRef]));
      d.catalog.set(
        PDFName.of("AcroForm"),
        d.context.register(d.context.obj({ Fields: [rootRef] }))
      );
      return await d.save();
    };
    const naBytes = await makeNested("one");
    const nbBytes = await makeNested("two");
    const mkSrc = (id: string, bytes: Uint8Array): SourceFile => ({
      id,
      name: `${id}.pdf`,
      kind: "pdf",
      bytes,
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: true,
      signatureCount: 0,
    });
    const na = mkSrc("na", naBytes);
    const nb = mkSrc("nb", nbBytes);
    const nestedGroup: DocGroup = {
      id: "gn",
      name: "Nested",
      colorToken: "#2A4BD7",
      pages: [
        { id: "n1", sourceId: "na", sourcePageIndex: 0, rotation: 0, redactions: [] },
        { id: "n2", sourceId: "nb", sourcePageIndex: 0, rotation: 0, redactions: [] },
      ],
    };
    const nRes = await exportGroupsToPdfBytes([nestedGroup], { na, nb });
    const nOut = await PDFDocument.load(nRes.bytes);
    const names = nOut.getForm().getFields().map((f) => f.getName()).sort();
    expect(names).toEqual(["section.group.leaf", "section_2.group.leaf"]);
  });

  it("embeds CJK, Arabic, Devanagari, and Korean OCR text losslessly via glyphless Type0 ToUnicode CMap", async () => {
    const src = await loadFixtureSource("uni", "geom-mixed-sizes.pdf");
    const fontBytes = new Uint8Array(
      readFileSync(join(process.cwd(), "public", "fonts", "LiberationSans-Regular.ttf"))
    );
    const g = makeGroup("g-uni", "UnicodeOcr", src, [0]);
    g.pages[0].ocrOverlay = [
      { text: "東京都の報告書", bbox: { x: 0.1, y: 0.15, width: 0.4, height: 0.04 }, confidence: 0.99 },
      { text: "فاتورة", bbox: { x: 0.1, y: 0.25, width: 0.3, height: 0.04 }, confidence: 0.99 },
      { text: "नमस्ते", bbox: { x: 0.1, y: 0.35, width: 0.3, height: 0.04 }, confidence: 0.99 },
      { text: "영수증", bbox: { x: 0.1, y: 0.45, width: 0.3, height: 0.04 }, confidence: 0.99 },
    ];
    g.pages[0].ocrStale = false;

    const res = await exportGroupsToPdfBytes([g], { uni: src }, { unicodeFontBytes: fontBytes });
    const task = pdfjsLib.getDocument({ data: res.bytes.slice(), verbosity: 0 });
    const pj = await task.promise;
    const p1 = await pj.getPage(1);
    const content = await p1.getTextContent();
    const extracted = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    p1.cleanup();
    await task.destroy();

    expect(extracted).toContain("東京都の報告書");
    expect(extracted).toContain("فاتورة");
    expect(extracted).toContain("नमस्ते");
    expect(extracted).toContain("영수증");
  });

  it("toExactArrayBuffer returns only the subarray slice bytes", async () => {
    const { toExactArrayBuffer } = await import("../util/bytes");
    const full = new Uint8Array(24);
    for (let i = 0; i < full.length; i++) full[i] = i + 1;
    const sub = full.subarray(4, 12);
    const exact = toExactArrayBuffer(sub);
    expect(exact.byteLength).toBe(8);
    expect([...new Uint8Array(exact)]).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    // Full-buffer view returns the same backing buffer without copying
    expect(toExactArrayBuffer(full)).toBe(full.buffer);
  });
});
