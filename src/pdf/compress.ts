import { unzlibSync, zlibSync } from "fflate";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFObject,
} from "@cantoo/pdf-lib";

const TARGET_DPI = 150;
const JPEG_QUALITY = 0.75;
const MAX_IMAGE_PIXELS = 40_000_000;

export interface CompressOptions {
  onProgress?: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
  /** Optional test hook for Node/Vitest environments lacking createImageBitmap / OffscreenCanvas. */
  encodeImageOverride?: (job: ImageJob) => Promise<EncodedImageResult | null>;
}

export interface CompressResult {
  imagesReencoded: number;
  deduplicatedStreams: number;
  bytesSavedEstimate: number;
  warnings: string[];
}

export interface ImageJob {
  ref: PDFRef;
  stream: PDFRawStream;
  width: number;
  height: number;
  maxPageInW: number;
  maxPageInH: number;
  isGray: boolean;
}

export interface EncodedImageResult {
  bytes: Uint8Array;
  w: number;
  h: number;
  mime: "jpeg" | "flate";
  isGray?: boolean;
}

function getFilterNames(dict: PDFDict): string[] {
  const f = dict.get(PDFName.of("Filter"));
  if (!f) return [];
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) {
    const out: string[] = [];
    for (let i = 0; i < f.size(); i++) {
      const item = f.get(i);
      if (item instanceof PDFName) out.push(item.decodeText());
    }
    return out;
  }
  return [];
}

function getNumeric(dict: PDFDict, key: string): number | undefined {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

function isUnsupportedImage(doc: PDFDocument, dict: PDFDict): {
  skip: boolean;
  isGray: boolean;
} {
  if (dict.get(PDFName.of("ImageMask"))?.toString() === "true") {
    return { skip: true, isGray: false };
  }
  const bpc = getNumeric(dict, "BitsPerComponent");
  if (bpc !== undefined && bpc !== 8) {
    return { skip: true, isGray: false };
  }
  if (dict.has(PDFName.of("Decode"))) {
    return { skip: true, isGray: false };
  }

  const filters = getFilterNames(dict);
  if (filters.length > 1) return { skip: true, isGray: false };
  const f = filters[0];
  if (
    f === "JBIG2Decode" ||
    f === "CCITTFaxDecode" ||
    f === "JPXDecode" ||
    f === "RunLengthDecode" ||
    f === "LZWDecode" ||
    f === "ASCIIHexDecode" ||
    f === "ASCII85Decode"
  ) {
    return { skip: true, isGray: false };
  }

  const cs = doc.context.lookup(dict.get(PDFName.of("ColorSpace")));
  if (!cs) return { skip: true, isGray: false };

  if (cs instanceof PDFName) {
    const name = cs.decodeText();
    if (name === "DeviceCMYK" || name === "Pattern") return { skip: true, isGray: false };
    if (name === "DeviceGray") return { skip: false, isGray: true };
    if (name === "DeviceRGB") return { skip: false, isGray: false };
    return { skip: true, isGray: false };
  }

  if (cs instanceof PDFArray && cs.size() > 0) {
    const kind = cs.get(0);
    if (kind instanceof PDFName) {
      const kName = kind.decodeText();
      if (kName === "Indexed" || kName === "DeviceN" || kName === "Separation") {
        return { skip: true, isGray: false };
      }
      if (kName === "ICCBased" && cs.size() >= 2) {
        const iccStream = doc.context.lookup(cs.get(1));
        if (iccStream instanceof PDFRawStream) {
          const n = getNumeric(iccStream.dict, "N");
          if (n === 4) return { skip: true, isGray: false };
          if (n === 1) return { skip: false, isGray: true };
          if (n === 3) return { skip: false, isGray: false };
        }
        return { skip: true, isGray: false };
      }
      if (kName === "CalGray") return { skip: false, isGray: true };
      if (kName === "CalRGB") return { skip: false, isGray: false };
    }
  }

  return { skip: true, isGray: false };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function undoPngPredictor(
  raw: Uint8Array,
  width: number,
  height: number,
  bpp: number
): Uint8Array | null {
  const rowBytes = width * bpp;
  const stride = rowBytes + 1;
  if (raw.length < stride * height) return null;
  const out = new Uint8Array(rowBytes * height);

  for (let y = 0; y < height; y++) {
    const filterType = raw[y * stride];
    const srcOff = y * stride + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcOff + x];
      const left = x >= bpp ? out[dstOff + x - bpp] : 0;
      const up = y > 0 ? out[prevOff + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[prevOff + x - bpp] : 0;
      let res = val;
      switch (filterType) {
        case 0:
          res = val;
          break;
        case 1:
          res = (val + left) & 0xff;
          break;
        case 2:
          res = (val + up) & 0xff;
          break;
        case 3:
          res = (val + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          res = (val + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          return null;
      }
      out[dstOff + x] = res;
    }
  }
  return out;
}

export function decodeFlateImageToRgba(
  doc: PDFDocument,
  stream: PDFRawStream,
  width: number,
  height: number,
  isGray: boolean
): Uint8Array | null {
  const filters = getFilterNames(stream.dict);
  let raw: Uint8Array;
  if (filters.length === 0) {
    raw = stream.contents;
  } else if (filters.length === 1 && filters[0] === "FlateDecode") {
    try {
      raw = unzlibSync(stream.contents);
    } catch {
      return null;
    }
  } else {
    return null;
  }

  const channels = isGray ? 1 : 3;
  const decodeParms = doc.context.lookupMaybe(stream.dict.get(PDFName.of("DecodeParms")), PDFDict);
  const predictor = decodeParms ? getNumeric(decodeParms, "Predictor") ?? 1 : 1;

  if (predictor >= 10 && predictor <= 15) {
    const colors = decodeParms ? getNumeric(decodeParms, "Colors") ?? channels : channels;
    const cols = decodeParms ? getNumeric(decodeParms, "Columns") ?? width : width;
    if (colors !== channels || cols !== width) return null;
    const unpred = undoPngPredictor(raw, width, height, channels);
    if (!unpred) return null;
    raw = unpred;
  } else if (predictor !== 1) {
    return null;
  }

  const expected = width * height * channels;
  if (raw.length < expected) return null;

  const rgba = new Uint8Array(width * height * 4);
  if (isGray) {
    for (let i = 0; i < width * height; i++) {
      const g = raw[i];
      const o = i * 4;
      rgba[o] = g;
      rgba[o + 1] = g;
      rgba[o + 2] = g;
      rgba[o + 3] = 255;
    }
  } else {
    for (let i = 0; i < width * height; i++) {
      const s = i * 3;
      const o = i * 4;
      rgba[o] = raw[s];
      rgba[o + 1] = raw[s + 1];
      rgba[o + 2] = raw[s + 2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

export function looksLikeFlatGraphic(data: Uint8ClampedArray | Uint8Array, pixelCount: number): boolean {
  if (pixelCount <= 0) return false;
  const sampleTarget = Math.min(4096, pixelCount);
  const step = Math.max(1, Math.floor(pixelCount / sampleTarget));
  const seen = new Set<number>();
  for (let p = 0; p < pixelCount; p += step) {
    const i = p * 4;
    // Quantize slightly (5 bits/channel) to ignore trivial anti-aliasing noise
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    seen.add(key);
    if (seen.size > 64) return false;
  }
  return true;
}

function rgbaToRgb(data: Uint8ClampedArray | Uint8Array, pixelCount: number): Uint8Array {
  const out = new Uint8Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    const s = i * 4;
    const d = i * 3;
    out[d] = data[s];
    out[d + 1] = data[s + 1];
    out[d + 2] = data[s + 2];
  }
  return out;
}

function rgbaToGray(data: Uint8ClampedArray | Uint8Array, pixelCount: number): Uint8Array {
  const out = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const s = i * 4;
    out[i] = (data[s] * 77 + data[s + 1] * 150 + data[s + 2] * 29) >> 8;
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array, prefix: string): Promise<string> {
  const enc = new TextEncoder().encode(prefix);
  const combined = new Uint8Array(enc.length + bytes.length);
  combined.set(enc, 0);
  combined.set(bytes, enc.length);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", combined);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Minimal deterministic fallback (should not execute in modern browsers or Node 22)
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    h ^= combined[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16)}-${combined.length}`;
}

function dictFingerprintWithoutLength(dict: PDFDict): string {
  const entries: string[] = [];
  for (const [k, v] of dict.entries()) {
    const name = k.decodeText();
    if (name === "Length") continue;
    entries.push(`${name}=${v.toString()}`);
  }
  entries.sort();
  return entries.join("|");
}

function repointRefs(doc: PDFDocument, remap: Map<string, PDFRef>): void {
  if (remap.size === 0) return;

  const visit = (obj: PDFObject): void => {
    if (obj instanceof PDFDict) {
      for (const [k, v] of [...obj.entries()]) {
        if (v instanceof PDFRef) {
          const target = remap.get(v.toString());
          if (target) obj.set(k, target);
        } else if (v instanceof PDFDict || v instanceof PDFArray) {
          visit(v);
        }
      }
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const v = obj.get(i);
        if (v instanceof PDFRef) {
          const target = remap.get(v.toString());
          if (target) obj.set(i, target);
        } else if (v instanceof PDFDict || v instanceof PDFArray) {
          visit(v);
        }
      }
    }
  };

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      visit(obj.dict);
    } else {
      visit(obj);
    }
  }
}

async function deduplicateStreams(doc: PDFDocument): Promise<{ deduped: number; saved: number }> {
  const canonicalByHash = new Map<string, PDFRef>();
  const remap = new Map<string, PDFRef>();
  let saved = 0;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.contents.length < 64) continue;
    const fp = dictFingerprintWithoutLength(obj.dict);
    const hash = await sha256Hex(obj.contents, fp);
    const existing = canonicalByHash.get(hash);
    if (existing) {
      if (existing.toString() !== ref.toString()) {
        remap.set(ref.toString(), existing);
        saved += obj.contents.length;
      }
    } else {
      canonicalByHash.set(hash, ref);
    }
  }

  repointRefs(doc, remap);
  return { deduped: remap.size, saved };
}

function recompressUnfilteredStreams(doc: PDFDocument): number {
  let saved = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const filters = getFilterNames(obj.dict);
    if (filters.length > 0) continue;
    // Skip XMP metadata streams or tiny streams
    if (obj.dict.get(PDFName.of("Type")) === PDFName.of("Metadata")) continue;
    if (obj.contents.length < 128) continue;

    try {
      const deflated = zlibSync(obj.contents, { level: 9 });
      if (deflated.length < obj.contents.length) {
        const nextDict = obj.dict.clone(doc.context);
        nextDict.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
        nextDict.delete(PDFName.of("Length"));
        doc.context.assign(ref, PDFRawStream.of(nextDict, deflated));
        saved += obj.contents.length - deflated.length;
      }
    } catch {
      // Leave stream untouched on compression error
    }
  }
  return saved;
}

function collectImageJobs(doc: PDFDocument): Map<string, ImageJob> {
  const jobs = new Map<string, ImageJob>();

  const walkResources = (
    resDict: PDFDict | undefined,
    pageInW: number,
    pageInH: number,
    visitedForms: Set<string>
  ): void => {
    if (!resDict) return;
    const xobjs = resDict.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (!xobjs) return;

    for (const [, rawRef] of xobjs.entries()) {
      if (!(rawRef instanceof PDFRef)) continue;
      const key = rawRef.toString();
      const target = doc.context.lookup(rawRef);
      if (!(target instanceof PDFRawStream)) continue;
      const subtype = target.dict.get(PDFName.of("Subtype"));
      if (subtype === PDFName.of("Form")) {
        if (visitedForms.has(key)) continue;
        visitedForms.add(key);
        const formRes = target.dict.lookupMaybe(PDFName.of("Resources"), PDFDict);
        walkResources(formRes, pageInW, pageInH, visitedForms);
        continue;
      }
      if (subtype !== PDFName.of("Image")) continue;

      const width = getNumeric(target.dict, "Width") ?? 0;
      const height = getNumeric(target.dict, "Height") ?? 0;
      if (width <= 0 || height <= 0) continue;

      const check = isUnsupportedImage(doc, target.dict);
      if (check.skip) continue;

      const existing = jobs.get(key);
      if (existing) {
        existing.maxPageInW = Math.max(existing.maxPageInW, pageInW);
        existing.maxPageInH = Math.max(existing.maxPageInH, pageInH);
      } else {
        jobs.set(key, {
          ref: rawRef,
          stream: target,
          width,
          height,
          maxPageInW: pageInW,
          maxPageInH: pageInH,
          isGray: check.isGray,
        });
      }
    }
  };

  for (const page of doc.getPages()) {
    const box = page.getCropBox();
    const rot = (((Math.round(page.getRotation().angle) % 360) + 360) % 360);
    const visW = rot % 180 === 0 ? box.width : box.height;
    const visH = rot % 180 === 0 ? box.height : box.width;
    const pageInW = Math.max(0.5, visW / 72);
    const pageInH = Math.max(0.5, visH / 72);
    const res = page.node.lookupMaybe(PDFName.of("Resources"), PDFDict);
    walkResources(res, pageInW, pageInH, new Set());
  }

  return jobs;
}

async function defaultReencodeImage(
  doc: PDFDocument,
  job: ImageJob
): Promise<EncodedImageResult | null> {
  if (typeof createImageBitmap !== "function") return null;

  const filters = getFilterNames(job.stream.dict);
  const f = filters[0];
  const scale = Math.min(
    1,
    (job.maxPageInW * TARGET_DPI) / job.width,
    (job.maxPageInH * TARGET_DPI) / job.height
  );
  const w = Math.max(1, Math.round(job.width * scale));
  const h = Math.max(1, Math.round(job.height * scale));

  let bitmap: ImageBitmap;
  if (f === "DCTDecode") {
    const blob = new Blob([job.stream.contents.buffer.slice(
      job.stream.contents.byteOffset,
      job.stream.contents.byteOffset + job.stream.contents.byteLength
    ) as ArrayBuffer], { type: "image/jpeg" });
    try {
      bitmap = await createImageBitmap(blob, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: "high",
      });
    } catch {
      bitmap = await createImageBitmap(blob);
    }
  } else {
    const rgba = decodeFlateImageToRgba(doc, job.stream, job.width, job.height, job.isGray);
    if (!rgba) return null;
    const imgData = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), job.width, job.height);
    try {
      bitmap = await createImageBitmap(imgData, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: "high",
      });
    } catch {
      bitmap = await createImageBitmap(imgData);
    }
  }

  // Fallback when OffscreenCanvas is missing (older Safari)
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  let offscreen: OffscreenCanvas | null = null;
  let domCanvas: HTMLCanvasElement | null = null;

  if (typeof OffscreenCanvas !== "undefined") {
    offscreen = new OffscreenCanvas(w, h);
    ctx = offscreen.getContext("2d");
  } else if (typeof document !== "undefined") {
    domCanvas = document.createElement("canvas");
    domCanvas.width = w;
    domCanvas.height = h;
    ctx = domCanvas.getContext("2d");
  }

  if (!ctx) {
    bitmap.close();
    return null;
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  // Always draw to (w, h) in case Safari ignored resizeWidth/resizeHeight
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const pixels = ctx.getImageData(0, 0, w, h);
  if (looksLikeFlatGraphic(pixels.data, w * h)) {
    const raw = job.isGray ? rgbaToGray(pixels.data, w * h) : rgbaToRgb(pixels.data, w * h);
    return {
      bytes: zlibSync(raw, { level: 9 }),
      w,
      h,
      mime: "flate",
      isGray: job.isGray,
    };
  }

  if (offscreen) {
    const blob = await offscreen.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h, mime: "jpeg", isGray: false };
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    domCanvas!.toBlob((b) => resolve(b), "image/jpeg", JPEG_QUALITY)
  );
  domCanvas!.width = 0;
  domCanvas!.height = 0;
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h, mime: "jpeg", isGray: false };
}

/**
 * Compresses a PDF in place:
 * - Lossless: Flate level-9 on unfiltered streams, SHA-256 stream dedupe, drop /Thumb & /PieceInfo.
 * - Lossy (images only): downsample above 150 DPI and JPEG 0.75 for photos (Flate for flat graphics).
 * Text, fonts, vector graphics, CMYK, JBIG2, CCITT, JPX, Indexed, ImageMask, and /SMask stay untouched.
 */
export async function compressDocument(
  doc: PDFDocument,
  opts: CompressOptions = {}
): Promise<CompressResult> {
  const warnings: string[] = [];
  let bytesSavedEstimate = 0;

  // 1. Always drop /Thumb and /PieceInfo (invisible app-private data)
  if (doc.catalog.has(PDFName.of("PieceInfo"))) {
    doc.catalog.delete(PDFName.of("PieceInfo"));
  }
  for (const page of doc.getPages()) {
    if (page.node.has(PDFName.of("Thumb"))) page.node.delete(PDFName.of("Thumb"));
    if (page.node.has(PDFName.of("PieceInfo"))) page.node.delete(PDFName.of("PieceInfo"));
  }

  // 2. Image pass (downsample > 150 DPI / re-encode photos as JPEG)
  const jobs = [...collectImageJobs(doc).values()];
  let imagesReencoded = 0;
  let skippedHuge = 0;

  for (let i = 0; i < jobs.length; i++) {
    if (opts.signal?.aborted) break;
    const job = jobs[i];
    opts.onProgress?.(`Shrinking images… ${i + 1}/${jobs.length}`, i + 1, jobs.length);

    if (job.width * job.height > MAX_IMAGE_PIXELS) {
      skippedHuge++;
      continue;
    }

    const filters = getFilterNames(job.stream.dict);
    const isJpeg = filters[0] === "DCTDecode";
    const targetW = job.maxPageInW * TARGET_DPI;
    const targetH = job.maxPageInH * TARGET_DPI;
    const overRatio = Math.max(job.width / targetW, job.height / targetH);
    const isUncompressedOrFlate = filters.length === 0 || filters[0] === "FlateDecode";

    if (isJpeg && overRatio < 1.5) continue;
    if (!isJpeg && !isUncompressedOrFlate) continue;

    try {
      const encoded = opts.encodeImageOverride
        ? await opts.encodeImageOverride(job)
        : await defaultReencodeImage(doc, job);
      if (!encoded) continue;

      if (encoded.bytes.byteLength < job.stream.contents.byteLength * 0.9) {
        const nextDict = job.stream.dict.clone(doc.context);
        const outGray = encoded.isGray ?? false;
        let outColorSpace = PDFName.of(outGray ? "DeviceGray" : "DeviceRGB") as
          | PDFName
          | PDFArray
          | PDFRef;
        const rawCs = job.stream.dict.get(PDFName.of("ColorSpace"));
        const resolvedCs = doc.context.lookup(rawCs);
        if (
          rawCs &&
          resolvedCs instanceof PDFArray &&
          resolvedCs.size() >= 2 &&
          resolvedCs.get(0) === PDFName.of("ICCBased")
        ) {
          const iccStream = doc.context.lookup(resolvedCs.get(1));
          if (iccStream instanceof PDFRawStream) {
            const n = getNumeric(iccStream.dict, "N");
            if ((outGray && n === 1) || (!outGray && n === 3)) {
              outColorSpace = rawCs as PDFArray | PDFRef;
            }
          }
        }
        nextDict.set(PDFName.of("Type"), PDFName.of("XObject"));
        nextDict.set(PDFName.of("Subtype"), PDFName.of("Image"));
        nextDict.set(PDFName.of("Width"), PDFNumber.of(encoded.w));
        nextDict.set(PDFName.of("Height"), PDFNumber.of(encoded.h));
        nextDict.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
        nextDict.set(PDFName.of("ColorSpace"), outColorSpace);
        nextDict.set(
          PDFName.of("Filter"),
          PDFName.of(encoded.mime === "jpeg" ? "DCTDecode" : "FlateDecode")
        );
        nextDict.delete(PDFName.of("DecodeParms"));
        nextDict.delete(PDFName.of("Length"));
        nextDict.delete(PDFName.of("Metadata"));
        // /SMask is preserved on nextDict automatically

        bytesSavedEstimate += job.stream.contents.byteLength - encoded.bytes.byteLength;
        doc.context.assign(job.ref, PDFRawStream.of(nextDict, encoded.bytes));
        imagesReencoded++;
      }
    } catch {
      // Leave image untouched on decode/encode errors
    }
  }

  if (skippedHuge > 0) {
    warnings.push(
      skippedHuge === 1
        ? "1 very large image was left as is."
        : `${skippedHuge} very large images were left as is.`
    );
  }

  // 3. Lossless Flate level-9 recompression on remaining unfiltered streams (including skipped uncompressed images)
  bytesSavedEstimate += recompressUnfilteredStreams(doc);

  // 4. SHA-256 deduplicate identical streams (runs after image pass so identical re-encoded images also dedupe!)
  const dedupe = await deduplicateStreams(doc);
  bytesSavedEstimate += dedupe.saved;

  return {
    imagesReencoded,
    deduplicatedStreams: dedupe.deduped,
    bytesSavedEstimate,
    warnings,
  };
}
