import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFRawStream } from "@cantoo/pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { compressDocument, looksLikeFlatGraphic } from "./compress";
import { finalizeAndSavePdf } from "./finalizeExport";

const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures", name)));

function listImageStreams(doc: PDFDocument): Array<{ ref: string; stream: PDFRawStream }> {
  const out: Array<{ ref: string; stream: PDFRawStream }> = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")) {
      out.push({ ref: ref.toString(), stream: obj });
    }
  }
  return out;
}

describe("compressDocument (4.1 Smaller File)", () => {
  it("downsamples and shrinks compress-photo-600dpi.pdf by > 60% within 1275x1650 while keeping text extractable", async () => {
    const raw = fixtureBytes("compress-photo-600dpi.pdf");
    const doc = await PDFDocument.load(raw, { updateMetadata: false });
    const res = await compressDocument(doc, {
      encodeImageOverride: async (job) => {
        const scale = Math.min(1, (job.maxPageInW * 150) / job.width, (job.maxPageInH * 150) / job.height);
        const w = Math.max(1, Math.round(job.width * scale));
        const h = Math.max(1, Math.round(job.height * scale));
        // Synthetic JPEG placeholder representing 0.75 quality photo encode
        const fakeJpeg = new Uint8Array(Math.min(120_000, Math.round(job.stream.contents.length * 0.12)));
        fakeJpeg[0] = 0xff;
        fakeJpeg[1] = 0xd8;
        return { bytes: fakeJpeg, w, h, mime: "jpeg", isGray: false };
      },
    });
    expect(res.imagesReencoded).toBe(1);
    const out = await doc.save({ useObjectStreams: true });
    expect(out.byteLength).toBeLessThan(raw.byteLength * 0.4);

    const checkDoc = await PDFDocument.load(out, { updateMetadata: false });
    const imgs = listImageStreams(checkDoc);
    expect(imgs.length).toBe(1);
    const width = imgs[0].stream.dict.get(PDFName.of("Width"))?.toString();
    const height = imgs[0].stream.dict.get(PDFName.of("Height"))?.toString();
    expect(Number(width)).toBeLessThanOrEqual(1275);
    expect(Number(height)).toBeLessThanOrEqual(1650);

    // Text must remain extractable via pdf.js
    const pdfJsDoc = await pdfjsLib.getDocument({ data: out.slice(), verbosity: 0 }).promise;
    const page = await pdfJsDoc.getPage(1);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => ("str" in it ? it.str : "")).join(" ");
    expect(text).toContain("Photo caption remains searchable");
    await pdfJsDoc.loadingTask?.destroy();
  });

  it("classifies flat UI screenshot pixels as flat graphic (stays Flate, not JPEG)", () => {
    const w = 100, h = 100;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      const band = i % 3;
      data[o] = band === 0 ? 30 : band === 1 ? 42 : 246;
      data[o + 1] = band === 0 ? 41 : band === 1 ? 75 : 248;
      data[o + 2] = band === 0 ? 59 : band === 1 ? 215 : 250;
      data[o + 3] = 255;
    }
    expect(looksLikeFlatGraphic(data, w * h)).toBe(true);
  });

  it("deduplicates shared logo image streams when merging compress-shared-logo-x2.pdf with itself", async () => {
    const raw = fixtureBytes("compress-shared-logo-x2.pdf");
    const srcA = await PDFDocument.load(raw, { updateMetadata: false });
    const srcB = await PDFDocument.load(raw, { updateMetadata: false });
    const merged = await PDFDocument.create();
    const [pA] = await merged.copyPages(srcA, [0]);
    const [pB] = await merged.copyPages(srcB, [0]);
    merged.addPage(pA);
    merged.addPage(pB);

    const beforeImgs = listImageStreams(merged);
    expect(beforeImgs.length).toBe(2);

    const res = await compressDocument(merged);
    expect(res.deduplicatedStreams).toBeGreaterThanOrEqual(1);

    const { sweepUnreachableObjects } = await import("./pdfObjectWalk");
    sweepUnreachableObjects(merged);
    const afterImgs = listImageStreams(merged);
    expect(afterImgs.length).toBe(1);
  });

  it("leaves CMYK and JBIG2 image streams byte-for-byte unchanged", async () => {
    for (const fixture of ["compress-cmyk.pdf", "compress-jbig2.pdf"]) {
      const raw = fixtureBytes(fixture);
      const doc = await PDFDocument.load(raw, { updateMetadata: false });
      const before = listImageStreams(doc)[0].stream.contents.slice();

      const res = await compressDocument(doc, {
        encodeImageOverride: async () => {
          throw new Error("Should never attempt to re-encode CMYK or JBIG2!");
        },
      });
      expect(res.imagesReencoded).toBe(0);
      const after = listImageStreams(doc)[0].stream.contents;
      expect(Array.from(after)).toEqual(Array.from(before));
    }
  });

  it("keeps original bytes when an already-compact PDF saves less than 5%", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.drawText("Small crisp text PDF", { x: 72, y: 700, size: 14 });
    const res = await finalizeAndSavePdf(doc, {
      docInfo: { title: "Compact", producer: "pdfDoco" },
      clean: {},
      smallerFile: true,
    });
    expect(res.report.compression?.keptOriginal).toBe(true);
    expect(res.report.compression?.afterBytes).toBe(res.report.compression?.beforeBytes);
  });
});
