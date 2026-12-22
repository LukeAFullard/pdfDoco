import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import { finalizeAndSavePdf } from "./finalizeExport";
import { stripJpegMetadata } from "../xray/jpegSegments";

// 8x8 white baseline JPEG with no metadata
const BASE_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0CiiigD//2Q==";

const MARKER = "GPS-TEST-MARKER";

/** The base JPEG with an APP1 Exif segment (as a phone photo would carry) right after SOI. */
function jpegWithExif(): Uint8Array {
  const base = Uint8Array.from(Buffer.from(BASE_JPEG_B64, "base64"));
  const payload = new TextEncoder().encode(`Exif\0\0${MARKER}`);
  const len = payload.length + 2;
  const app1 = new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
  return new Uint8Array([...base.slice(0, 2), ...app1, ...base.slice(2)]);
}

const contains = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text);

async function photoPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(jpegWithExif());
  doc.addPage([100, 100]).drawImage(img, { x: 0, y: 0, width: 100, height: 100 });
  return doc;
}

describe("photo metadata", () => {
  it("strips EXIF from a JPEG losslessly", () => {
    const input = jpegWithExif();
    expect(contains(input, MARKER)).toBe(true);
    const out = stripJpegMetadata(input);
    expect(contains(out, MARKER)).toBe(false);
    expect(out.length).toBe(Uint8Array.from(Buffer.from(BASE_JPEG_B64, "base64")).length);
  });

  it("removes EXIF from images added to the document when image metadata cleaning is on", async () => {
    // pdf-lib writes embedded images only at save(); cleaning must still see them.
    const res = await finalizeAndSavePdf(await photoPdf(), {
      docInfo: {},
      clean: { imageMetadata: true },
      smallerFile: false,
    });
    expect(contains(res.bytes, MARKER)).toBe(false);
    expect(res.report.cleaned).toContain("imageMetadata");
    const reloaded = await PDFDocument.load(res.bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });

  it("keeps image bytes untouched when cleaning is off", async () => {
    const res = await finalizeAndSavePdf(await photoPdf(), {
      docInfo: {},
      clean: {},
      smallerFile: false,
    });
    expect(contains(res.bytes, MARKER)).toBe(true);
  });
});
