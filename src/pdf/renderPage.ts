import { getCachedPdfDoc, startRenderPdfPage } from "./pdfjs";
import { insetsToCropBox, srcToView, totalRotation, visiblePageSize } from "./coords";
import { getCachedCleanScan, runCleanScanAsync, setCachedCleanScan } from "./cleanScanCache";
import { drawFillSignOnCanvas } from "./fillSignCanvas";
import { toExactArrayBuffer } from "../util/bytes";
import type { PageRef, SourceFile } from "../state/types";

export const MAX_CANVAS_PIXELS = 16_000_000;

export interface WorkspaceRenderOptions {
  /** Target display width in CSS px (mutually exclusive with dpi). */
  targetWidth?: number;
  /** Exact export DPI (capped automatically to MAX_CANVAS_PIXELS). */
  dpi?: number;
  background?: string;
  /** When true, burn solid opaque #000000 redaction boxes directly into the rendered pixels. */
  burnRedactions?: boolean;
  /** When false, skip painting Fill & Sign items/form values (used behind interactive editor overlays). Default true. */
  burnFillSign?: boolean;
  /** Skip Clean Scan even if page.cleanScan is set (used for "Before" side of split slider). */
  ignoreCleanScan?: boolean;
}

async function loadImageElement(bytes: Uint8Array, mime: string): Promise<HTMLImageElement> {
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to decode image"));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Computes a safe DPI keeping the visible canvas within Safari's 16 MP limit.
 */
export function safeDpiForSize(widthPt: number, heightPt: number, desiredDpi = 300): number {
  const areaIn2 = Math.max(0.01, (widthPt / 72) * (heightPt / 72));
  return Math.max(72, Math.min(desiredDpi, Math.floor(Math.sqrt(MAX_CANVAS_PIXELS / areaIn2))));
}

/**
 * Estimates a scan's native DPI from stored image dimensions or PDF paintImageXObject ops,
 * clamped to [150, 600] and capped within Safari's 16 MP canvas ceiling.
 */
export async function estimateCleanScanExportDpi(
  page: PageRef,
  source: SourceFile
): Promise<number> {
  const geom = source.pages[page.sourcePageIndex];
  const widthIn = Math.max(0.1, geom.box.width / 72);
  let pixelWidth = geom.nativePixelWidth ?? 0;

  if (!pixelWidth && source.kind === "pdf") {
    try {
      const doc = getCachedPdfDoc(source.id);
      if (doc) {
        const pdfPage = await doc.getPage(page.sourcePageIndex + 1);
        try {
          const ops = await pdfPage.getOperatorList();
          // OPS.paintImageXObject === 85 in pdf.js
          for (let i = 0; i < ops.fnArray.length; i++) {
            if (ops.fnArray[i] === 85) {
              const name = ops.argsArray[i]?.[0];
              if (typeof name === "string" && pdfPage.objs.has(name)) {
                const img = pdfPage.objs.get(name) as { width?: number } | undefined;
                if (img?.width && img.width > pixelWidth) {
                  pixelWidth = img.width;
                }
              }
            }
          }
        } finally {
          pdfPage.cleanup();
        }
      }
    } catch {
      // Fallback below
    }
  }

  const rawDpi = pixelWidth > 0 ? Math.round(pixelWidth / widthIn) : 300;
  const clamped = Math.max(150, Math.min(600, rawDpi));
  return safeDpiForSize(geom.box.width, geom.box.height, clamped);
}

/**
 * Renders an unrotated, uncropped source raster (used as input for Clean Scan caching).
 */
async function renderRawSourceToCanvas(
  page: PageRef,
  source: SourceFile,
  pixelWidth: number,
  background = "#ffffff"
): Promise<HTMLCanvasElement> {
  const geom = source.pages[page.sourcePageIndex];
  const aspect = geom.box.height / Math.max(1, geom.box.width);
  const w = Math.max(16, Math.round(pixelWidth));
  const h = Math.max(16, Math.round(w * aspect));

  const rawCanvas = document.createElement("canvas");
  if (source.kind === "image") {
    const img = await loadImageElement(source.bytes, source.imageMime ?? "image/jpeg");
    rawCanvas.width = w;
    rawCanvas.height = h;
    const ctx = rawCanvas.getContext("2d")!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return rawCanvas;
  }

  const doc = getCachedPdfDoc(source.id);
  if (!doc) throw new Error(`PDF document not loaded: ${source.name}`);
  // Render in unrotated source space so Clean Scan stays canonical across rotations & crops
  const pdfPage = await doc.getPage(page.sourcePageIndex + 1);
  try {
    const [x0, y0, x1, y1] = pdfPage.view;
    const viewBox: [number, number, number, number] = [x0, y0, x1, y1];
    const scale = Math.max(0.1, w / Math.max(1, x1 - x0));
    const viewport = pdfPage.getViewport({ scale, rotation: 0, viewBox } as Parameters<
      typeof pdfPage.getViewport
    >[0]);
    rawCanvas.width = Math.max(1, Math.floor(viewport.width));
    rawCanvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = rawCanvas.getContext("2d")!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
    const task = pdfPage.render({
      canvas: rawCanvas,
      canvasContext: ctx,
      viewport,
      background,
    });
    await task.promise;
    return rawCanvas;
  } finally {
    pdfPage.cleanup();
  }
}

/**
 * Ensures the unrotated Clean Scan canvas is computed and cached by (page.id, cleanScan.revision).
 * Returns the cleaned canvas and detected deskew angle.
 */
export async function ensureCleanedSourceCanvas(
  page: PageRef,
  source: SourceFile,
  desiredWidth: number
): Promise<{ canvas: HTMLCanvasElement; angleDeg: number }> {
  const spec = page.cleanScan;
  if (!spec) {
    return { canvas: await renderRawSourceToCanvas(page, source, desiredWidth), angleDeg: 0 };
  }

  const cached = getCachedCleanScan(page.id, spec.revision, desiredWidth);
  if (cached) {
    return { canvas: cached.canvas, angleDeg: cached.angleDeg };
  }

  const rawCanvas = await renderRawSourceToCanvas(page, source, desiredWidth);
  const ctx = rawCanvas.getContext("2d")!;
  const imgData = ctx.getImageData(0, 0, rawCanvas.width, rawCanvas.height);
  const cleaned = await runCleanScanAsync(imgData.data, rawCanvas.width, rawCanvas.height, {
    preset: spec.preset,
    deskew: spec.deskew,
    angleDeg: spec.angleDeg,
  });

  const outCanvas = document.createElement("canvas");
  outCanvas.width = cleaned.width;
  outCanvas.height = cleaned.height;
  const outCtx = outCanvas.getContext("2d")!;
  outCtx.putImageData(
    new ImageData(
      new Uint8ClampedArray(cleaned.data),
      cleaned.width,
      cleaned.height
    ),
    0,
    0
  );
  rawCanvas.width = 0;
  rawCanvas.height = 0;

  let bitmap: ImageBitmap | undefined;
  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(outCanvas);
    } catch {
      bitmap = undefined;
    }
  }
  setCachedCleanScan(page.id, spec.revision, outCanvas, cleaned.angleDeg, bitmap);
  return { canvas: outCanvas, angleDeg: cleaned.angleDeg };
}

/**
 * Unified rendering pipeline: applies Clean Scan (cached in source space), then
 * Smart Crop, then total rotation (intrinsic + user), and optionally burns #000000
 * redaction boxes directly into the pixels.
 */
/** Largest on-screen canvas: under iOS Safari's limit of 16,777,216 pixels per canvas. */
const MAX_SCREEN_CANVAS_PIXELS = 16_000_000;

/** Thrown to a render call that a newer render of the same canvas replaced before it began. */
export class RenderSupersededError extends Error {
  constructor() {
    super("Render superseded by a newer render of the same canvas");
    this.name = "RenderSupersededError";
  }
}

interface CanvasSlot {
  seq: number;
  busy: Promise<void>;
  cancel: (() => void) | null;
}
const canvasSlots = new WeakMap<HTMLCanvasElement, CanvasSlot>();

/**
 * Renders a workspace page (crop, rotation, Clean Scan, optional burned redactions) into
 * `canvas`. Renders of one canvas take turns: pdf.js refuses two at once ("Cannot use the
 * same canvas during multiple render() operations"), which left previews blank whenever a
 * view re-rendered mid-way (React's development double effects, zooming, a preset change,
 * page data arriving). The newest call wins: it cancels the render in progress, waits for
 * it to release the canvas, then draws. Calls overtaken while waiting reject with
 * RenderSupersededError.
 */
export async function renderWorkspacePageToCanvas(
  page: PageRef,
  source: SourceFile,
  canvas: HTMLCanvasElement,
  options: WorkspaceRenderOptions = {}
): Promise<{ angleDeg: number }> {
  let slot = canvasSlots.get(canvas);
  if (!slot) {
    slot = { seq: 0, busy: Promise.resolve(), cancel: null };
    canvasSlots.set(canvas, slot);
  }
  const mySeq = ++slot.seq;
  slot.cancel?.();
  await slot.busy.catch(() => undefined);
  if (slot.seq !== mySeq) throw new RenderSupersededError();

  let release!: () => void;
  slot.busy = new Promise<void>((resolve) => {
    release = resolve;
  });
  const activeSlot = slot;
  try {
    return await renderUnqueued(page, source, canvas, options, (cancel) => {
      activeSlot.cancel = cancel;
    });
  } finally {
    activeSlot.cancel = null;
    release();
  }
}

async function renderUnqueued(
  page: PageRef,
  source: SourceFile,
  canvas: HTMLCanvasElement,
  options: WorkspaceRenderOptions,
  setCancel: (cancel: () => void) => void
): Promise<{ angleDeg: number }> {
  const geom = source.pages[page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effRot);
  const bg = options.background ?? "#ffffff";

  let outWidth: number;
  let outHeight: number;
  if (options.dpi !== undefined) {
    const safeDpi = safeDpiForSize(vis.width, vis.height, options.dpi);
    outWidth = Math.max(1, Math.round((vis.width / 72) * safeDpi));
    outHeight = Math.max(1, Math.round((vis.height / 72) * safeDpi));
  } else {
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const targetW = options.targetWidth ?? 760;
    outWidth = Math.max(1, Math.round(targetW * dpr));
    outHeight = Math.max(1, Math.round(outWidth * (vis.height / Math.max(1, vis.width))));
    // iOS Safari draws nothing on a canvas over 16,777,216 pixels, which a zoomed-in page on
    // a high-density screen can exceed. Past that size the page renders a little softer
    // instead of blank.
    if (outWidth * outHeight > MAX_SCREEN_CANVAS_PIXELS) {
      const k = Math.sqrt(MAX_SCREEN_CANVAS_PIXELS / (outWidth * outHeight));
      outWidth = Math.max(1, Math.floor(outWidth * k));
      outHeight = Math.max(1, Math.floor(outHeight * k));
    }
  }

  let angleDeg = 0;
  const shouldClean = Boolean(page.cleanScan && !options.ignoreCleanScan);

  if (!shouldClean && source.kind === "pdf") {
    const doc = getCachedPdfDoc(source.id);
    if (!doc) throw new Error(`PDF document not loaded: ${source.name}`);
    const render = startRenderPdfPage(doc, page.sourcePageIndex, canvas, {
      targetWidth: outWidth / (Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2)),
      userRotation: page.rotation,
      crop: page.crop,
      background: bg,
    });
    setCancel(render.cancel);
    await render.promise;
  } else {
    // Source canvas (unrotated, uncropped)
    const srcAspect = Math.max(outWidth, outHeight) * 1.05;
    const rawW =
      geom.box.width >= geom.box.height
        ? srcAspect
        : srcAspect * (geom.box.width / Math.max(1, geom.box.height));
    const cappedW = Math.min(rawW, 2400);

    const srcCanvasResult = shouldClean
      ? await ensureCleanedSourceCanvas(page, source, cappedW)
      : { canvas: await renderRawSourceToCanvas(page, source, cappedW, bg), angleDeg: 0 };
    angleDeg = srcCanvasResult.angleDeg;
    const srcCanvas = srcCanvasResult.canvas;

    // Project crop rectangle inside unrotated source canvas
    const cropBox = page.crop ? insetsToCropBox(geom.box, page.crop) : geom.box;
    const sx = ((cropBox.x - geom.box.x) / geom.box.width) * srcCanvas.width;
    const sy =
      (1 - (cropBox.y - geom.box.y + cropBox.height) / geom.box.height) * srcCanvas.height;
    const sw = (cropBox.width / geom.box.width) * srcCanvas.width;
    const sh = (cropBox.height / geom.box.height) * srcCanvas.height;

    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, outWidth, outHeight);

    ctx.save();
    ctx.translate(outWidth / 2, outHeight / 2);
    ctx.rotate((effRot * Math.PI) / 180);
    const drawW = effRot === 90 || effRot === 270 ? outHeight : outWidth;
    const drawH = effRot === 90 || effRot === 270 ? outWidth : outHeight;
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (!shouldClean) {
      srcCanvas.width = 0;
      srcCanvas.height = 0;
    }
  }

  if (
    options.burnFillSign !== false &&
    ((page.fillItems?.length ?? 0) > 0 ||
      Boolean(page.formValues && Object.keys(page.formValues).length > 0))
  ) {
    const ctx = canvas.getContext("2d");
    if (ctx) {
      await drawFillSignOnCanvas(ctx, canvas.width, canvas.height, page, source);
    }
  }

  if (options.burnRedactions && page.redactions.length > 0) {
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000000";
    // Caller should pass view-space boxes if burning directly; helper handles source boxes too via coords
    for (const r of page.redactions) {
      const vr = srcToView(r, geom.box, page.crop, effRot);
      ctx.fillRect(
        Math.floor(vr.x * canvas.width),
        Math.floor(vr.y * canvas.height),
        Math.ceil(vr.width * canvas.width) + 1,
        Math.ceil(vr.height * canvas.height) + 1
      );
    }
  }

  return { angleDeg };
}
