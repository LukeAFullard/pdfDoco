import { srcToView, totalRotation, visiblePageSize } from "./coords";
import type { CropInsetsPt, PageRef, SourceFile, SrcRect } from "../state/types";

export type CropUnit = "mm" | "in" | "pt";

const PT_PER_INCH = 72;
const PT_PER_MM = 72 / 25.4;

export function ptToUnit(pt: number, unit: CropUnit): number {
  if (unit === "mm") return pt / PT_PER_MM;
  if (unit === "in") return pt / PT_PER_INCH;
  return pt;
}

export function unitToPt(value: number, unit: CropUnit): number {
  if (unit === "mm") return value * PT_PER_MM;
  if (unit === "in") return value * PT_PER_INCH;
  return value;
}

function rectsOverlap(a: SrcRect, b: SrcRect): boolean {
  const eps = 0.002;
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

function isRectOutsideCrop(item: SrcRect, crop: SrcRect): boolean {
  const eps = 0.003;
  return (
    item.x < crop.x - eps ||
    item.y < crop.y - eps ||
    item.x + item.width > crop.x + crop.width + eps ||
    item.y + item.height > crop.y + crop.height + eps
  );
}

function unionRects(rects: SrcRect[]): SrcRect | undefined {
  if (rects.length === 0) return undefined;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, Math.max(0, r.x));
    y0 = Math.min(y0, Math.max(0, r.y));
    x1 = Math.max(x1, Math.min(1, r.x + r.width));
    y1 = Math.max(y1, Math.min(1, r.y + r.height));
  }
  if (x1 <= x0 || y1 <= y0) return undefined;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Normalized visual content bounds on the uncropped rotated page. */
export function getPageVisualContentRects(
  page: PageRef,
  source: SourceFile
): {
  body: SrcRect[];
  bands: SrcRect[];
  figures: SrcRect[];
  vectorBounds?: SrcRect;
  fallbackBounds?: SrcRect;
} {
  const geom = source.pages[page.sourcePageIndex];
  const parsed = source.liteParsePages.get(page.sourcePageIndex);
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const body: SrcRect[] = [];
  const bands: SrcRect[] = [];
  const figures: SrcRect[] = [];

  if (!parsed) return { body, bands, figures };

  for (const line of parsed.lines) {
    const viewRect = srcToView(line.rect, geom.box, undefined, effRot);
    if (line.isRunningBand) bands.push(viewRect);
    else body.push(viewRect);
  }
  for (const fig of parsed.figureBoxes) {
    figures.push(srcToView(fig, geom.box, undefined, effRot));
  }
  const vectorBounds = parsed.vectorBounds
    ? srcToView(parsed.vectorBounds, geom.box, undefined, effRot)
    : undefined;
  const fallbackBounds = parsed.contentBounds
    ? srcToView(parsed.contentBounds, geom.box, undefined, effRot)
    : undefined;

  return { body, bands, figures, vectorBounds, fallbackBounds };
}

/**
 * Includes LiteParse `contentBounds` to protect vector charts/diagrams,
 * while ignoring full-page background rectangles when text or figure boxes already exist.
 */
function shouldIncludeFallbackBounds(content: {
  body: SrcRect[];
  bands: SrcRect[];
  figures: SrcRect[];
  vectorBounds?: SrcRect;
  fallbackBounds?: SrcRect;
}): SrcRect | undefined {
  const fb = content.fallbackBounds;
  if (!fb) return undefined;
  const hasKnownBoxes =
    content.body.length > 0 ||
    content.bands.length > 0 ||
    content.figures.length > 0 ||
    Boolean(content.vectorBounds);
  if (hasKnownBoxes && fb.width >= 0.95 && fb.height >= 0.95) {
    return undefined;
  }
  return fb;
}

/** Computes the union visual bounds across all target pages (for multi-page ghost outline). */
export function computeGhostUnionBounds(
  pages: PageRef[],
  sources: Record<string, SourceFile>
): SrcRect | undefined {
  const all: SrcRect[] = [];
  for (const p of pages) {
    const src = sources[p.sourceId];
    if (!src) continue;
    const content = getPageVisualContentRects(p, src);
    all.push(...content.body, ...content.bands, ...content.figures);
    if (content.vectorBounds) all.push(content.vectorBounds);
    const fb = shouldIncludeFallbackBounds(content);
    if (fb) all.push(fb);
  }
  return unionRects(all);
}

/**
 * Computes safe visual crop insets in PDF points across target pages with breathing padding.
 * Always protects non-background `vectorBounds` even when a full-page background fill is present.
 */
export function computeAutoTrimVisualInsets(
  pages: PageRef[],
  sources: Record<string, SourceFile>,
  paddingPt = 12
): CropInsetsPt {
  let minLeft = Infinity;
  let minTop = Infinity;
  let minRight = Infinity;
  let minBottom = Infinity;

  for (const p of pages) {
    const src = sources[p.sourceId];
    if (!src) continue;
    const geom = src.pages[p.sourcePageIndex];
    const effRot = totalRotation(geom.intrinsicRotation, p.rotation);
    const visSize = visiblePageSize(geom.box, undefined, effRot);
    const content = getPageVisualContentRects(p, src);
    const rects: SrcRect[] = [...content.body, ...content.bands, ...content.figures];
    if (content.vectorBounds) rects.push(content.vectorBounds);
    const fb = shouldIncludeFallbackBounds(content);
    if (fb) rects.push(fb);
    const union = unionRects(rects);
    if (!union) continue;

    minLeft = Math.min(minLeft, Math.max(0, union.x * visSize.width - paddingPt));
    minTop = Math.min(minTop, Math.max(0, union.y * visSize.height - paddingPt));
    minRight = Math.min(
      minRight,
      Math.max(0, (1 - union.x - union.width) * visSize.width - paddingPt)
    );
    minBottom = Math.min(
      minBottom,
      Math.max(0, (1 - union.y - union.height) * visSize.height - paddingPt)
    );
  }

  if (!Number.isFinite(minLeft)) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  return {
    top: Math.round(minTop * 10) / 10,
    right: Math.round(minRight * 10) / 10,
    bottom: Math.round(minBottom * 10) / 10,
    left: Math.round(minLeft * 10) / 10,
  };
}

export interface CropCollisionReport {
  amberBoxes: SrcRect[];
  redBoxes: SrcRect[];
  affectedHeaderPages: Array<{ pageId: string; pageNumber: number }>;
  affectedBodyPages: Array<{
    pageId: string;
    pageNumber: number;
    textClips: number;
    imageClips: number;
  }>;
  totalTextClips: number;
  totalImageClips: number;
}

/**
 * Evaluates visual crop insets against all target pages, returning amber (header/footer)
 * and red (body text, figures, or vector contentBounds) collision outlines.
 */
export function evaluateCropCollisions(
  visualInsets: CropInsetsPt,
  targetPages: Array<{ page: PageRef; pageNumber: number }>,
  activePageId: string,
  sources: Record<string, SourceFile>
): CropCollisionReport {
  const amberBoxes: SrcRect[] = [];
  const redBoxes: SrcRect[] = [];
  const affectedHeaderPages: Array<{ pageId: string; pageNumber: number }> = [];
  const affectedBodyPages: Array<{
    pageId: string;
    pageNumber: number;
    textClips: number;
    imageClips: number;
  }> = [];
  let totalTextClips = 0;
  let totalImageClips = 0;

  for (const { page, pageNumber } of targetPages) {
    const src = sources[page.sourceId];
    if (!src) continue;
    const geom = src.pages[page.sourcePageIndex];
    const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
    const visSize = visiblePageSize(geom.box, undefined, effRot);
    const cropRect: SrcRect = {
      x: visualInsets.left / visSize.width,
      y: visualInsets.top / visSize.height,
      width: Math.max(0.01, (visSize.width - visualInsets.left - visualInsets.right) / visSize.width),
      height: Math.max(0.01, (visSize.height - visualInsets.top - visualInsets.bottom) / visSize.height),
    };

    const content = getPageVisualContentRects(page, src);
    let headerClips = 0;
    let textClips = 0;
    let imageClips = 0;

    for (const band of content.bands) {
      if (isRectOutsideCrop(band, cropRect) && rectsOverlap(band, { x: 0, y: 0, width: 1, height: 1 })) {
        headerClips++;
        if (page.id === activePageId) amberBoxes.push(band);
      }
    }
    for (const line of content.body) {
      if (isRectOutsideCrop(line, cropRect) && rectsOverlap(line, { x: 0, y: 0, width: 1, height: 1 })) {
        textClips++;
        if (page.id === activePageId) redBoxes.push(line);
      }
    }
    for (const fig of content.figures) {
      if (isRectOutsideCrop(fig, cropRect) && rectsOverlap(fig, { x: 0, y: 0, width: 1, height: 1 })) {
        imageClips++;
        if (page.id === activePageId) redBoxes.push(fig);
      }
    }

    if (
      content.vectorBounds &&
      isRectOutsideCrop(content.vectorBounds, cropRect) &&
      rectsOverlap(content.vectorBounds, { x: 0, y: 0, width: 1, height: 1 })
    ) {
      imageClips++;
      if (page.id === activePageId) redBoxes.push(content.vectorBounds);
    }

    // Warn when vector/unclassified contentBounds extend outside crop beyond text/figure boxes
    const fb = shouldIncludeFallbackBounds(content);
    if (fb && isRectOutsideCrop(fb, cropRect)) {
      const knownUnion = unionRects([
        ...content.body,
        ...content.bands,
        ...content.figures,
        ...(content.vectorBounds ? [content.vectorBounds] : []),
      ]);
      const eps = 0.005;
      const extendsBeyondKnown =
        !knownUnion ||
        fb.x < knownUnion.x - eps ||
        fb.y < knownUnion.y - eps ||
        fb.x + fb.width > knownUnion.x + knownUnion.width + eps ||
        fb.y + fb.height > knownUnion.y + knownUnion.height + eps;
      if (extendsBeyondKnown && (imageClips === 0 || !knownUnion)) {
        imageClips++;
        if (page.id === activePageId) redBoxes.push(fb);
      } else if (extendsBeyondKnown && page.id === activePageId) {
        redBoxes.push(fb);
      }
    }

    if (headerClips > 0) {
      affectedHeaderPages.push({ pageId: page.id, pageNumber });
    }
    if (textClips > 0 || imageClips > 0) {
      affectedBodyPages.push({ pageId: page.id, pageNumber, textClips, imageClips });
      totalTextClips += textClips;
      totalImageClips += imageClips;
    }
  }

  return {
    amberBoxes,
    redBoxes,
    affectedHeaderPages,
    affectedBodyPages,
    totalTextClips,
    totalImageClips,
  };
}
