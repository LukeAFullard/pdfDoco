import type { SourceFile } from "../state/types";
import { makeId } from "../state/workspaceReducer";
import { stripJpegMetadata } from "../xray/jpegSegments";

const MAX_PAGE_WIDTH_PT = 595.28; // A4 width in points

/** iOS Safari fails to allocate 2D canvases above ~16.7 MP (e.g. 24 MP / 48 MP phone photos). */
export const MAX_IMAGE_CANVAS_PIXELS = 16_000_000;

export function capCanvasDimensions(
  width: number,
  height: number,
  maxPixels = MAX_IMAGE_CANVAS_PIXELS
): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w * h <= maxPixels) return { width: w, height: h };
  const k = Math.sqrt(maxPixels / (w * h));
  return {
    width: Math.max(1, Math.floor(w * k)),
    height: Math.max(1, Math.floor(h * k)),
  };
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STRIPPABLE_PNG_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

/**
 * Losslessly strips metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME) from a PNG byte array
 * while leaving image, color-profile, transparency, and DPI chunks intact.
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) return bytes;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return bytes;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Array<{ start: number; end: number }> = [];
  let dropped = false;
  let sawIhdr = false;
  let sawIend = false;
  let pos = 8;

  while (pos < bytes.length) {
    if (pos + 12 > bytes.length) return bytes;
    const len = view.getUint32(pos, false);
    const end = pos + 12 + len;
    if (end > bytes.length) return bytes;
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7]
    );
    if (type === "IHDR") sawIhdr = true;
    if (STRIPPABLE_PNG_CHUNKS.has(type)) {
      dropped = true;
    } else {
      kept.push({ start: pos, end });
    }
    pos = end;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }

  if (!dropped || !sawIhdr || !sawIend) return bytes;

  let total = 8;
  for (const c of kept) total += c.end - c.start;
  const out = new Uint8Array(total);
  out.set(PNG_SIGNATURE, 0);
  let outPos = 8;
  for (const c of kept) {
    out.set(bytes.subarray(c.start, c.end), outPos);
    outPos += c.end - c.start;
  }
  return out;
}

/**
 * Minimal JPEG EXIF orientation reader (APP1/0xFFE1 TIFF IFD tag 0x0112).
 * Returns 1 when upright or when no EXIF orientation tag is present.
 */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 < bytes.length) {
    if (view.getUint8(offset) !== 0xff) return 1;
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffda || marker === 0xffd9) break;
    if (offset + 2 > bytes.length) break;
    const segLen = view.getUint16(offset, false);

    if (marker === 0xffe1 && segLen >= 14 && offset + 8 <= bytes.length) {
      // Check "Exif\0\0"
      const isExif =
        view.getUint8(offset + 2) === 0x45 &&
        view.getUint8(offset + 3) === 0x78 &&
        view.getUint8(offset + 4) === 0x69 &&
        view.getUint8(offset + 5) === 0x66 &&
        view.getUint8(offset + 6) === 0x00 &&
        view.getUint8(offset + 7) === 0x00;

      if (isExif) {
        const tiffStart = offset + 8;
        if (tiffStart + 8 > bytes.length) return 1;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const dirStart = tiffStart + ifdOffset;
        if (dirStart + 2 > bytes.length) return 1;
        const entries = view.getUint16(dirStart, littleEndian);
        for (let i = 0; i < entries; i++) {
          const entryPos = dirStart + 2 + i * 12;
          if (entryPos + 12 > bytes.length) break;
          const tag = view.getUint16(entryPos, littleEndian);
          if (tag === 0x0112) {
            return view.getUint16(entryPos + 8, littleEndian);
          }
        }
        return 1;
      }
    }
    offset += segLen;
  }
  return 1;
}

function bitmapHasTransparency(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): boolean {
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}

function computePageSizePt(pixelW: number, pixelH: number): { width: number; height: number } {
  const safeW = Math.max(1, pixelW);
  const safeH = Math.max(1, pixelH);
  // Fit oversized phone photos onto an A4-width page while keeping smaller images natural at 72 DPI
  const width = Math.min(MAX_PAGE_WIDTH_PT, safeW);
  const height = (safeH / safeW) * width;
  return { width, height };
}

function canvasToBytes(canvas: HTMLCanvasElement, mime: "image/png" | "image/jpeg"): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error(`Failed to encode image as ${mime}`));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      mime,
      mime === "image/jpeg" ? 0.92 : undefined
    );
  });
}

export type ImageIngestResult =
  | { status: "ok"; source: SourceFile }
  | { status: "error"; message: string };

/**
 * Ingests PNG, JPG, WebP, or HEIC (Safari only) files into a single-page SourceFile.
 * Handles EXIF rotation for JPEG, transparent-safe WebP conversion, and clear HEIC errors.
 */
export async function ingestImageFile(file: File): Promise<ImageIngestResult> {
  const lower = file.name.toLowerCase();
  const isHeic =
    file.type === "image/heic" ||
    file.type === "image/heif" ||
    lower.endsWith(".heic") ||
    lower.endsWith(".heif");
  const isWebp = file.type === "image/webp" || lower.endsWith(".webp");
  const isPng = file.type === "image/png" || lower.endsWith(".png");
  const isJpeg =
    file.type === "image/jpeg" || lower.endsWith(".jpg") || lower.endsWith(".jpeg");

  const rawBytes = new Uint8Array(await file.arrayBuffer());

  if (isHeic) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const capped = capCanvasDimensions(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = capped.width;
      canvas.height = capped.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close();
        throw new Error("Canvas context unavailable");
      }
      ctx.drawImage(bitmap, 0, 0, capped.width, capped.height);
      bitmap.close();
      const outBytes = await canvasToBytes(canvas, "image/jpeg");
      const size = computePageSizePt(capped.width, capped.height);
      canvas.width = 0;
      canvas.height = 0;
      return {
        status: "ok",
        source: makeImageSource(
          file.name,
          outBytes,
          "image/jpeg",
          size.width,
          size.height,
          capped.width,
          capped.height
        ),
      };
    } catch {
      return {
        status: "error",
        message: "HEIC photos can't be opened in this browser. Export them as JPEG first.",
      };
    }
  }

  try {
    const orientation = isJpeg ? readJpegExifOrientation(rawBytes) : 1;
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    let outPixelW = bitmap.width;
    let outPixelH = bitmap.height;

    let outBytes: Uint8Array = rawBytes;
    let outMime: "image/png" | "image/jpeg" = isPng ? "image/png" : "image/jpeg";

    // Re-encode when WebP (unsupported by pdf-lib) or when JPEG carries non-1 EXIF orientation.
    if (isWebp || (isJpeg && orientation !== 1)) {
      const capped = capCanvasDimensions(bitmap.width, bitmap.height);
      outPixelW = capped.width;
      outPixelH = capped.height;
      const canvas = document.createElement("canvas");
      canvas.width = capped.width;
      canvas.height = capped.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close();
        throw new Error("Canvas context unavailable");
      }
      ctx.drawImage(bitmap, 0, 0, capped.width, capped.height);
      outMime = isWebp && bitmapHasTransparency(canvas, ctx) ? "image/png" : "image/jpeg";
      outBytes = await canvasToBytes(canvas, outMime);
      canvas.width = 0;
      canvas.height = 0;
    }

    bitmap.close();
    // Photos carry camera make, time and often GPS position in EXIF/XMP/IPTC segments.
    // Drop them losslessly so they never reach a download (orientation was applied above).
    if (isJpeg && outBytes === rawBytes) outBytes = stripJpegMetadata(rawBytes);
    if (isPng && outBytes === rawBytes) outBytes = stripPngMetadata(rawBytes);
    const size = computePageSizePt(outPixelW, outPixelH);
    return {
      status: "ok",
      source: makeImageSource(
        file.name,
        outBytes,
        outMime,
        size.width,
        size.height,
        outPixelW,
        outPixelH
      ),
    };
  } catch (err: unknown) {
    return {
      status: "error",
      message: `Could not read image "${file.name}": ${(err as Error)?.message ?? "Unsupported format."}`,
    };
  }
}

function makeImageSource(
  name: string,
  bytes: Uint8Array,
  imageMime: "image/png" | "image/jpeg",
  widthPt: number,
  heightPt: number,
  nativePixelWidth: number,
  nativePixelHeight: number
): SourceFile {
  return {
    id: makeId("src"),
    name,
    kind: "image",
    bytes,
    imageMime,
    pageCount: 1,
    pages: [
      {
        box: { x: 0, y: 0, width: widthPt, height: heightPt },
        intrinsicRotation: 0,
        nativePixelWidth,
        nativePixelHeight,
      },
    ],
    liteParsePages: new Map(),
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };
}
