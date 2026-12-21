import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "@cantoo/pdf-lib";
import { unzlibSync, zlibSync } from "fflate";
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

  it("leaves JBIG2 byte-for-byte unchanged and losslessly Flate-compresses unfiltered CMYK with identical pixels", async () => {
    // JBIG2 remains untouched
    const jbigRaw = fixtureBytes("compress-jbig2.pdf");
    const jbigDoc = await PDFDocument.load(jbigRaw, { updateMetadata: false });
    const jbigBefore = listImageStreams(jbigDoc)[0].stream.contents.slice();
    const jbigRes = await compressDocument(jbigDoc, {
      encodeImageOverride: async () => {
        throw new Error("Should never attempt to re-encode JBIG2!");
      },
    });
    expect(jbigRes.imagesReencoded).toBe(0);
    expect(Array.from(listImageStreams(jbigDoc)[0].stream.contents)).toEqual(Array.from(jbigBefore));

    // Unfiltered CMYK shrinks losslessly with /ColorSpace /DeviceCMYK and identical inflated pixels
    const cmykRaw = fixtureBytes("compress-cmyk.pdf");
    const cmykDoc = await PDFDocument.load(cmykRaw, { updateMetadata: false });
    const cmykBefore = listImageStreams(cmykDoc)[0].stream.contents.slice();
    const cmykRes = await compressDocument(cmykDoc, {
      encodeImageOverride: async () => {
        throw new Error("Should never attempt to lossy re-encode CMYK!");
      },
    });
    expect(cmykRes.imagesReencoded).toBe(0);
    const cmykAfter = listImageStreams(cmykDoc)[0].stream;
    expect(cmykAfter.dict.get(PDFName.of("ColorSpace"))).toBe(PDFName.of("DeviceCMYK"));
    expect(cmykAfter.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    expect(cmykAfter.contents.byteLength).toBeLessThan(cmykBefore.byteLength);
    expect(Array.from(unzlibSync(cmykAfter.contents))).toEqual(Array.from(cmykBefore));
  });

  it("leaves already-Flate CMYK image streams untouched", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const rawPixels = new Uint8Array(64 * 64 * 4).fill(120);
    const deflated = zlibSync(rawPixels, { level: 6 });
    const imgRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: PDFNumber.of(64),
          Height: PDFNumber.of(64),
          BitsPerComponent: PDFNumber.of(8),
          ColorSpace: PDFName.of("DeviceCMYK"),
          Filter: PDFName.of("FlateDecode"),
        }),
        deflated
      )
    );
    page.node.set(
      PDFName.of("Resources"),
      doc.context.obj({ XObject: doc.context.obj({ Im1: imgRef }) })
    );

    const res = await compressDocument(doc, {
      encodeImageOverride: async () => {
        throw new Error("Should never re-encode already-Flate CMYK!");
      },
    });
    expect(res.imagesReencoded).toBe(0);
    const after = listImageStreams(doc)[0].stream;
    expect(Array.from(after.contents)).toEqual(Array.from(deflated));
  });

  it("preserves original /ICCBased ColorSpace when re-encoding an N=3 image", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const iccRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ N: PDFNumber.of(3) }),
        new Uint8Array([0, 1, 2, 3])
      )
    );
    const csArr = doc.context.obj([PDFName.of("ICCBased"), iccRef]);
    const bigRaw = new Uint8Array(400 * 400 * 3).fill(128);
    const imgRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: PDFName.of("XObject"),
          Subtype: PDFName.of("Image"),
          Width: PDFNumber.of(400),
          Height: PDFNumber.of(400),
          BitsPerComponent: PDFNumber.of(8),
          ColorSpace: csArr,
        }),
        bigRaw
      )
    );
    page.node.set(
      PDFName.of("Resources"),
      doc.context.obj({ XObject: doc.context.obj({ Im1: imgRef }) })
    );

    const res = await compressDocument(doc, {
      encodeImageOverride: async () => ({
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9, ...new Uint8Array(100)]),
        w: 200,
        h: 200,
        mime: "jpeg",
        isGray: false,
      }),
    });
    expect(res.imagesReencoded).toBe(1);
    const after = listImageStreams(doc)[0].stream;
    const afterCs = doc.context.lookup(after.dict.get(PDFName.of("ColorSpace")));
    expect(afterCs).toBeInstanceOf(PDFArray);
    expect((afterCs as PDFArray).get(0)).toBe(PDFName.of("ICCBased"));
    expect((afterCs as PDFArray).get(1)).toBe(iccRef);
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
