import { toExactArrayBuffer } from "../util/bytes";
import type { InkColor, SignatureStroke } from "../state/types";

export type TypedSignatureStyle = "script" | "serif" | "sans";

const HEX_TO_RGB: Record<InkColor, [number, number, number]> = {
  "#111827": [17, 24, 39],
  "#163E9C": [22, 62, 156],
  "#0F2942": [15, 41, 66],
};

export function hexToRgbBytes(color: InkColor): [number, number, number] {
  return HEX_TO_RGB[color] ?? HEX_TO_RGB["#111827"];
}

/**
 * Normalizes raw drawn strokes into tight [0..1] x [0..1] bounds with a small stroke margin.
 * Returns null if the strokes contain no points.
 */
export function trimSignatureStrokes(
  rawStrokes: SignatureStroke[],
  padNorm = 0.04
): { strokes: SignatureStroke[]; aspectRatio: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let pointCount = 0;

  for (const s of rawStrokes) {
    for (const pt of s.points) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      pointCount++;
    }
  }
  if (pointCount === 0) return null;

  const spanW = Math.max(0.02, maxX - minX);
  const spanH = Math.max(0.02, maxY - minY);
  const padX = Math.max(spanW, spanH) * padNorm;
  const padY = Math.max(spanW, spanH) * padNorm;
  const x0 = minX - padX;
  const y0 = minY - padY;
  const boxW = Math.max(1e-4, spanW + padX * 2);
  const boxH = Math.max(1e-4, spanH + padY * 2);

  const strokes: SignatureStroke[] = rawStrokes
    .filter((s) => s.points.length > 0)
    .map((s) => ({
      points: s.points.map((pt) => ({
        x: Math.max(0, Math.min(1, (pt.x - x0) / boxW)),
        y: Math.max(0, Math.min(1, (pt.y - y0) / boxH)),
        p: Math.max(0.08, Math.min(1, Number.isFinite(pt.p) ? pt.p : 0.5)),
      })),
    }));

  const aspectRatio = Math.max(0.2, Math.min(12, boxW / boxH));
  return { strokes, aspectRatio };
}

export interface CleanSignatureOptions {
  removeBackground: boolean;
  /** Cutoff sensitivity from 15 (aggressive removal) to 90 (keep faint ink). Default 55. */
  threshold: number;
  tintColor: InkColor | "original";
}

export interface CleanedSignatureRgba {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  aspectRatio: number;
  hadTransparency: boolean;
}

/**
 * Pure deterministic RGBA signature processor:
 * - Detects pre-existing transparency (>= 2% of pixels with alpha < 240).
 * - Optionally removes white/gray paper backgrounds with a feathered cutoff & halo cleanup.
 * - Optionally tints surviving ink pixels to a chosen signing color.
 * - Tightly trims empty transparent margins with a 4 px pad.
 */
export function cleanSignatureRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: CleanSignatureOptions
): CleanedSignatureRgba {
  const totalPixels = Math.max(1, width * height);
  let transparentCount = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 240) transparentCount++;
  }
  const hadTransparency = transparentCount / totalPixels >= 0.02;

  const out = new Uint8ClampedArray(rgba);
  const clampedThresh = Math.max(15, Math.min(90, opts.threshold));
  // Higher threshold keeps lighter strokes (higher cutoff luminance).
  const cutoff = Math.round(135 + clampedThresh * 1.25);
  const featherLow = Math.max(0, cutoff - 36);
  const featherSpan = Math.max(1, cutoff - featherLow);
  const tint = opts.tintColor !== "original" ? hexToRgbBytes(opts.tintColor) : null;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = out[idx];
      let g = out[idx + 1];
      let b = out[idx + 2];
      let a = out[idx + 3];

      if (opts.removeBackground && a > 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum >= cutoff) {
          a = 0;
        } else if (lum > featherLow) {
          const factor = (cutoff - lum) / featherSpan;
          const nextA = Math.round(a * factor);
          // Un-premultiply white paper halo along feathered edges.
          if (nextA > 0 && factor < 1) {
            r = Math.max(0, Math.min(255, Math.round((r - 255 * (1 - factor)) / factor)));
            g = Math.max(0, Math.min(255, Math.round((g - 255 * (1 - factor)) / factor)));
            b = Math.max(0, Math.min(255, Math.round((b - 255 * (1 - factor)) / factor)));
          }
          a = nextA;
        }
      }

      if (tint && a > 0) {
        r = tint[0];
        g = tint[1];
        b = tint[2];
      }

      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = a;

      if (a > 12) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Nothing visible left — return original dimensions without crashing.
  if (maxX < minX || maxY < minY) {
    return {
      data: out,
      width,
      height,
      aspectRatio: width / Math.max(1, height),
      hadTransparency,
    };
  }

  const pad = 4;
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(width - 1, maxX + pad);
  const y1 = Math.min(height - 1, maxY + pad);
  const cropW = x1 - x0 + 1;
  const cropH = y1 - y0 + 1;

  if (cropW === width && cropH === height) {
    return {
      data: out,
      width,
      height,
      aspectRatio: width / Math.max(1, height),
      hadTransparency,
    };
  }

  const cropped = new Uint8ClampedArray(cropW * cropH * 4);
  for (let row = 0; row < cropH; row++) {
    const srcStart = ((y0 + row) * width + x0) * 4;
    const dstStart = row * cropW * 4;
    cropped.set(out.subarray(srcStart, srcStart + cropW * 4), dstStart);
  }

  return {
    data: cropped,
    width: cropW,
    height: cropH,
    aspectRatio: cropW / Math.max(1, cropH),
    hadTransparency,
  };
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode signature PNG"))),
      "image/png"
    )
  );
  return new Uint8Array(await blob.arrayBuffer());
}

export async function inspectSignatureTransparency(
  bytes: Uint8Array,
  mime: string
): Promise<boolean> {
  const img = await loadImageFromBytes(bytes, mime);
  const maxDim = 400;
  const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 240) transparent++;
  }
  canvas.width = 0;
  canvas.height = 0;
  return transparent / Math.max(1, w * h) >= 0.02;
}

async function loadImageFromBytes(bytes: Uint8Array, mime: string): Promise<HTMLImageElement> {
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not decode signature image"));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes an uploaded signature photo/image (capped to 1200 px max dimension),
 * optionally strips white/gray paper background & recolors ink, trims margins,
 * and returns transparent PNG bytes + aspect ratio.
 */
export async function processUploadedSignatureImage(
  bytes: Uint8Array,
  mime: string,
  opts: CleanSignatureOptions
): Promise<{ pngBytes: Uint8Array; aspectRatio: number; hadTransparency: boolean }> {
  const img = await loadImageFromBytes(bytes, mime);
  const maxDim = 1200;
  const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) throw new Error("Canvas 2D is unavailable");
  srcCtx.drawImage(img, 0, 0, w, h);
  const imgData = srcCtx.getImageData(0, 0, w, h);
  srcCanvas.width = 0;
  srcCanvas.height = 0;

  const cleaned = cleanSignatureRgba(imgData.data, w, h, opts);
  const outCanvas = document.createElement("canvas");
  outCanvas.width = cleaned.width;
  outCanvas.height = cleaned.height;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) throw new Error("Canvas 2D is unavailable");
  outCtx.putImageData(
    new ImageData(new Uint8ClampedArray(cleaned.data), cleaned.width, cleaned.height),
    0,
    0
  );
  const pngBytes = await canvasToPngBytes(outCanvas);
  outCanvas.width = 0;
  outCanvas.height = 0;

  return {
    pngBytes,
    aspectRatio: cleaned.aspectRatio,
    hadTransparency: cleaned.hadTransparency,
  };
}

export function typedSignatureFont(style: TypedSignatureStyle, sizePx: number): string {
  switch (style) {
    case "script":
      return `${sizePx}px "Snell Roundhand", "Apple Chancery", "Segoe Script", "Bradley Hand", "URW Chancery L", cursive`;
    case "serif":
      return `italic ${sizePx}px "Georgia", "Times New Roman", serif`;
    case "sans":
      return `600 ${sizePx}px "IBM Plex Sans", system-ui, -apple-system, sans-serif`;
  }
}

/**
 * Renders a typed signature to a trimmed transparent PNG at high resolution.
 */
export async function renderTypedSignatureToPng(
  text: string,
  style: TypedSignatureStyle,
  color: InkColor
): Promise<{ pngBytes: Uint8Array; aspectRatio: number }> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Type your signature first");

  const fontSize = 110;
  const font = typedSignatureFont(style, fontSize);
  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) throw new Error("Canvas 2D is unavailable");
  mCtx.font = font;
  const metrics = mCtx.measureText(trimmed);
  const padX = 48;
  const padY = 48;
  const w = Math.max(160, Math.min(2200, Math.ceil(metrics.width + padX * 2)));
  const h = Math.max(120, Math.ceil(fontSize * 1.9 + padY * 2));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(trimmed, padX, h / 2);

  const imgData = ctx.getImageData(0, 0, w, h);
  const cleaned = cleanSignatureRgba(imgData.data, w, h, {
    removeBackground: false,
    threshold: 55,
    tintColor: "original",
  });
  canvas.width = cleaned.width;
  canvas.height = cleaned.height;
  ctx.putImageData(
    new ImageData(new Uint8ClampedArray(cleaned.data), cleaned.width, cleaned.height),
    0,
    0
  );
  const pngBytes = await canvasToPngBytes(canvas);
  canvas.width = 0;
  canvas.height = 0;

  return { pngBytes, aspectRatio: cleaned.aspectRatio };
}
