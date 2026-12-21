import type { DocGroup, SourceFile, SrcRect } from "../state/types";
import { getCachedPdfDoc } from "../pdf/pdfjs";
import { pdfToSrc, srcToView, totalRotation } from "../pdf/coords";
import type { XRayFinding } from "./types";

export interface HiddenCropTextHit {
  pageId: string;
  sourceId: string;
  sourcePageIndex: number;
  pageNumber: number; // 1-based in group
  samples: string[];
  /** Source-space rects of text items falling outside the visible crop. */
  hiddenRects: SrcRect[];
}

/**
 * Finds text items positioned outside a page's visible area (after the file's CropBox
 * and the user's Smart Crop) using the cached pdf.js document on the main thread.
 */
export async function detectHiddenCropTextForGroup(
  group: DocGroup,
  sources: Record<string, SourceFile>
): Promise<HiddenCropTextHit[]> {
  const hits: HiddenCropTextHit[] = [];

  for (let i = 0; i < group.pages.length; i++) {
    const pageRef = group.pages[i];
    const src = sources[pageRef.sourceId];
    if (!src || src.kind !== "pdf") continue;
    const doc = getCachedPdfDoc(src.id);
    if (!doc) continue;

    const geom = src.pages[pageRef.sourcePageIndex];
    if (!geom) continue;
    const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);

    const page = await doc.getPage(pageRef.sourcePageIndex + 1);
    try {
      const tc = await page.getTextContent();
      const hiddenSamples: string[] = [];
      const hiddenRects: SrcRect[] = [];
      for (const item of tc.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , sy, tx, ty] = item.transform as number[];
        const h = Math.max(4, Math.abs(sy) || item.height || 10);
        const w = Math.max(1, item.width || h * item.str.length * 0.5);
        const srcRect = pdfToSrc({ x: tx, y: ty, width: w, height: h }, geom.box);
        const viewRect = srcToView(srcRect, geom.box, pageRef.crop, effRot);
        const outside =
          viewRect.x + viewRect.width <= 0.001 ||
          viewRect.x >= 0.999 ||
          viewRect.y + viewRect.height <= 0.001 ||
          viewRect.y >= 0.999;
        if (outside) {
          hiddenSamples.push(item.str.trim());
          hiddenRects.push(srcRect);
        }
      }
      if (hiddenSamples.length > 0) {
        hits.push({
          pageId: pageRef.id,
          sourceId: src.id,
          sourcePageIndex: pageRef.sourcePageIndex,
          pageNumber: i + 1,
          samples: hiddenSamples.slice(0, 5),
          hiddenRects,
        });
      }
    } catch {
      // ignore per-page inspection error
    } finally {
      page.cleanup();
    }
  }

  return hits;
}

export function hiddenCropHitsToFinding(hits: HiddenCropTextHit[]): XRayFinding | null {
  if (hits.length === 0) return null;
  return {
    id: "crop.hiddenText",
    category: "hidden",
    severity: "high",
    title: `Text hidden outside crop on ${hits.length} ${hits.length === 1 ? "page" : "pages"}`,
    evidence: hits
      .slice(0, 5)
      .map((h) => `Page ${h.pageNumber}: "${h.samples.join(" ").slice(0, 120)}"`),
    sourcePages: hits.map((h) => ({
      sourceId: h.sourceId,
      sourcePageIndex: h.sourcePageIndex,
    })),
    fix: "redact",
  };
}
