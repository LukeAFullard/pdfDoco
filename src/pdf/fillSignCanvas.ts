import { srcToView, totalRotation, visiblePageSize } from "./coords";
import { toExactArrayBuffer } from "../util/bytes";
import type { FillSignItem, PageRef, SourceFile } from "../state/types";

const imageCache = new WeakMap<Uint8Array, Promise<HTMLImageElement | null>>();

function loadCachedImage(pngBytes: Uint8Array): Promise<HTMLImageElement | null> {
  let pending = imageCache.get(pngBytes);
  if (!pending) {
    pending = (async () => {
      const blob = new Blob([toExactArrayBuffer(pngBytes)], { type: "image/png" });
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.decoding = "async";
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("Signature image decode failed"));
          img.src = url;
        });
        return img;
      } catch {
        return null;
      } finally {
        URL.revokeObjectURL(url);
      }
    })();
    imageCache.set(pngBytes, pending);
  }
  return pending;
}

/**
 * Draws edited AcroForm values and placed Fill & Sign items onto a 2D canvas
 * (used by organizer thumbnails, Preview, Flipbook, and redacted rasterization).
 */
export async function drawFillSignOnCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  page: PageRef,
  source: SourceFile
): Promise<void> {
  const geom = source.pages[page.sourcePageIndex];
  if (!geom) return;
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effRot);
  const scaleX = canvasWidth / Math.max(1, vis.width);

  // 1. Repaint edited interactive AcroForm values over source widgets
  const formValues = page.formValues;
  const widgets = source.formFields?.[page.sourcePageIndex];
  if (formValues && widgets && widgets.length > 0) {
    for (const w of widgets) {
      if (!(w.fieldName in formValues)) continue;
      const val = formValues[w.fieldName];
      const vr = srcToView(w.rect, geom.box, page.crop, effRot);
      const x = vr.x * canvasWidth;
      const y = vr.y * canvasHeight;
      const bw = vr.width * canvasWidth;
      const bh = vr.height * canvasHeight;
      if (x + bw < 0 || x > canvasWidth || y + bh < 0 || y > canvasHeight) continue;

      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, y, bw, bh);

      if (w.kind === "checkbox") {
        if (val === true) {
          ctx.strokeStyle = "#111827";
          ctx.lineWidth = Math.max(1.2, Math.min(bw, bh) * 0.14);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(x + bw * 0.2, y + bh * 0.54);
          ctx.lineTo(x + bw * 0.42, y + bh * 0.76);
          ctx.lineTo(x + bw * 0.82, y + bh * 0.26);
          ctx.stroke();
        }
      } else if (w.kind === "radio") {
        if (typeof val === "string" && w.onValue && val === w.onValue) {
          ctx.fillStyle = "#111827";
          ctx.beginPath();
          ctx.arc(x + bw / 2, y + bh / 2, Math.min(bw, bh) * 0.26, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (w.kind === "text" || w.kind === "select") {
        const display =
          w.kind === "select"
            ? (w.options?.find((o) => o.value === val)?.label ?? String(val ?? ""))
            : String(val ?? "");
        if (display) {
          const pad = Math.max(1.5, 2 * scaleX);
          const fontSize = w.multiLine
            ? Math.max(6, Math.min(12 * scaleX, bh * 0.35))
            : Math.max(6, Math.min(12 * scaleX, bh * 0.68));
          ctx.font = `${fontSize}px "IBM Plex Sans", Helvetica, Arial, sans-serif`;
          ctx.fillStyle = "#111827";
          ctx.textBaseline = "top";
          ctx.beginPath();
          ctx.rect(x, y, bw, bh);
          ctx.clip();
          const lines = display.split(/\r?\n/);
          const lineH = fontSize * 1.2;
          const startY = w.multiLine ? y + pad : y + Math.max(0, (bh - fontSize) / 2);
          lines.forEach((line, li) => {
            ctx.fillText(line, x + pad, startY + li * lineH);
          });
        }
      }
      ctx.restore();
    }
  }

  // 2. Draw freeform Fill & Sign items
  const items: FillSignItem[] = page.fillItems ?? [];
  for (const item of items) {
    const vr = srcToView(item.rect, geom.box, page.crop, effRot);
    const x = vr.x * canvasWidth;
    const y = vr.y * canvasHeight;
    const bw = vr.width * canvasWidth;
    const bh = vr.height * canvasHeight;

    ctx.save();
    if (item.kind === "text") {
      const fontSize = Math.max(4, item.fontSizePt * scaleX);
      ctx.font = `${fontSize}px "IBM Plex Sans", "Liberation Sans", Helvetica, sans-serif`;
      ctx.fillStyle = item.color;
      ctx.textBaseline = "top";
      const lineH = fontSize * 1.2;
      item.text.split(/\r?\n/).forEach((line, li) => {
        ctx.fillText(line, x, y + li * lineH);
      });
    } else if (item.kind === "check") {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = Math.max(1.2, Math.min(bw, bh) * 0.14);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x + bw * 0.15, y + bh * 0.54);
      ctx.lineTo(x + bw * 0.4, y + bh * 0.8);
      ctx.lineTo(x + bw * 0.86, y + bh * 0.2);
      ctx.stroke();
    } else if (item.kind === "cross") {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = Math.max(1.2, Math.min(bw, bh) * 0.14);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + bw * 0.2, y + bh * 0.2);
      ctx.lineTo(x + bw * 0.8, y + bh * 0.8);
      ctx.moveTo(x + bw * 0.8, y + bh * 0.2);
      ctx.lineTo(x + bw * 0.2, y + bh * 0.8);
      ctx.stroke();
    } else if (item.kind === "signature-vector") {
      const baseW = Math.max(0.8, bh * 0.032);
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const stroke of item.strokes) {
        const pts = stroke.points;
        if (pts.length === 0) continue;
        if (pts.length === 1) {
          const r = baseW * (0.45 + pts[0].p * 0.9) * 0.5;
          ctx.beginPath();
          ctx.arc(x + pts[0].x * bw, y + pts[0].y * bh, r, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const p = (a.p + b.p) * 0.5;
          ctx.lineWidth = baseW * (0.45 + p * 0.9);
          ctx.beginPath();
          ctx.moveTo(x + a.x * bw, y + a.y * bh);
          ctx.lineTo(x + b.x * bw, y + b.y * bh);
          ctx.stroke();
        }
      }
    } else if (item.kind === "signature-image") {
      const img = await loadCachedImage(item.pngBytes);
      if (img) {
        ctx.drawImage(img, x, y, bw, bh);
      }
    }
    ctx.restore();
  }
}
