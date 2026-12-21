import { totalRotation, viewToSrc, visiblePageSize } from "./coords";
import { renderWorkspacePageToCanvas } from "./renderPage";
import { recognizeOcrInWorker } from "../ml/mlClient";
import type { ModelPackId } from "../ml/modelRegistry";
import type { OcrLine, PageRef, SourceFile, SrcRect } from "../state/types";

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))),
      "image/png"
    )
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/** Returns pages that actually need OCR (scanned/sparse/image pages missing fresh OCR). */
export function selectPagesNeedingOcr(
  pages: PageRef[],
  sources: Record<string, SourceFile>
): PageRef[] {
  return pages.filter((p) => {
    const src = sources[p.sourceId];
    if (!src) return false;
    const isScan =
      src.kind === "image" || Boolean(src.signals?.[p.sourcePageIndex]?.needsOcr);
    if (!isScan) return false;
    return !p.ocrOverlay?.length || Boolean(p.ocrStale);
  });
}

export interface ProgressiveOcrOptions {
  pages: PageRef[];
  sources: Record<string, SourceFile>;
  packId?: ModelPackId;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number, pageId: string) => void;
  onPageDone: (pageId: string, lines: OcrLine[]) => void;
}

/**
 * Runs progressive, cancellable OCR on scanned pages only, feeding Clean Scan's
 * straightened/whitened output when enabled, and mapping boxes back to canonical SrcRect.
 */
export async function runProgressivePageOcr(
  options: ProgressiveOcrOptions
): Promise<{ processed: number; cancelled: boolean }> {
  const targets = selectPagesNeedingOcr(options.pages, options.sources);
  const packId = options.packId ?? "pp-ocrv6-tiny";
  let processed = 0;

  for (let i = 0; i < targets.length; i++) {
    if (options.signal?.aborted) return { processed, cancelled: true };
    const page = targets[i];
    const source = options.sources[page.sourceId];
    if (!source) continue;
    options.onProgress?.(i + 1, targets.length, page.id);

    const canvas = document.createElement("canvas");
    try {
      const geom = source.pages[page.sourcePageIndex];
      const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
      const vis = visiblePageSize(geom.box, page.crop, effRot);
      // Render at ~180 DPI (capped within 16 MP) for accurate, snappy browser OCR
      const targetWidth = Math.min(1800, Math.max(900, Math.round((vis.width / 72) * 180)));
      await renderWorkspacePageToCanvas(page, source, canvas, {
        targetWidth,
        background: "#ffffff",
      });
      const pngBytes = await canvasToPngBytes(canvas);
      const viewLines = await recognizeOcrInWorker(pngBytes, packId, options.signal);
      // Map view-space OCR boxes back to canonical unrotated, uncropped source space
      const srcLines: OcrLine[] = viewLines.map((l) => ({
        text: l.text,
        confidence: l.confidence,
        bbox: viewToSrc(l.bbox, geom.box, page.crop, effRot),
      }));
      options.onPageDone(page.id, srcLines);
      processed++;
    } catch (err: unknown) {
      if ((err as DOMException)?.name === "AbortError") {
        return { processed, cancelled: true };
      }
      throw err;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return { processed, cancelled: false };
}

/**
 * Runs fast region-only OCR on a cropped canvas (used by Magic Copy 6a and Table Copy 6b).
 */
export async function runRegionOcrOnCanvas(
  canvas: HTMLCanvasElement,
  packId: ModelPackId = "pp-ocrv6-tiny"
): Promise<{ plainText: string; markdown: string; lines: OcrLine[] }> {
  const pngBytes = await canvasToPngBytes(canvas);
  const lines = await recognizeOcrInWorker(pngBytes, packId);
  const plainText = lines.map((l) => l.text).join("\n").trim();
  return { plainText, markdown: plainText, lines };
}

export function clampRegionRect(r: SrcRect): SrcRect {
  const x = Math.max(0, Math.min(1, r.x));
  const y = Math.max(0, Math.min(1, r.y));
  return {
    x,
    y,
    width: Math.max(0.005, Math.min(1 - x, r.width)),
    height: Math.max(0.005, Math.min(1 - y, r.height)),
  };
}
