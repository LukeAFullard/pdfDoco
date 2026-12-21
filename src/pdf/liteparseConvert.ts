import type {
  ExtractedImage,
  ParsedPage as LiteParsedPage,
  PageComplexityStats,
} from "@llamaindex/liteparse-wasm";
import { liteParseToSrc, srcToView } from "./coords";
import { detectRunningBands, type BandLine } from "./headerFooter";
import type {
  ExtractedPageImage,
  PageSignals,
  ParsedBlock,
  ParsedLine,
  ParsedLitePage,
  ParsedWord,
  Rotation,
  SourcePageGeom,
  SrcRect,
} from "../state/types";

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clampRect01(r: SrcRect): SrcRect | undefined {
  const x0 = clamp01(r.x);
  const y0 = clamp01(r.y);
  const x1 = clamp01(r.x + r.width);
  const y1 = clamp01(r.y + r.height);
  if (x1 <= x0 || y1 <= y0) return undefined;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Converts a single LiteParse WASM ParsedPage into canonical unrotated source-space types.
 *
 * Checkpoint #1 rule for `contentBounds`:
 * LiteParse returns `contentBounds` UNROTATED relative to the effective CropBox and can be
 * negative when content exists outside CropBox. We normalize against the unrotated source
 * box (geom.box.width, geom.box.height) and clamp to [0..1].
 */
export function convertLiteParsePage(
  lpPage: LiteParsedPage,
  geom: SourcePageGeom
): { page: ParsedLitePage; signal?: PageSignals } {
  const intrinsic = geom.intrinsicRotation;
  const pageW = Math.max(1, lpPage.width);
  const pageH = Math.max(1, lpPage.height);

  const lines: ParsedLine[] = [];
  const words: ParsedWord[] = [];

  for (const ti of lpPage.textItems) {
    const trimmed = ti.text.trim();
    if (!trimmed) continue;
    const lineRect = liteParseToSrc(
      { x: ti.x, y: ti.y, width: ti.width, height: ti.height },
      pageW,
      pageH,
      intrinsic
    );
    const lineIndex = lines.length;
    lines.push({ text: trimmed, rect: lineRect, isRunningBand: false });

    if (ti.words && ti.words.length > 0) {
      for (const w of ti.words) {
        const wt = w.text.trim();
        if (!wt) continue;
        words.push({
          text: wt,
          rect: liteParseToSrc(
            { x: w.x, y: w.y, width: w.width, height: w.height },
            pageW,
            pageH,
            intrinsic
          ),
          lineIndex,
        });
      }
    } else {
      words.push({ text: trimmed, rect: lineRect, lineIndex });
    }
  }

  const figureBoxes: SrcRect[] = [];
  const blocks: ParsedBlock[] = [];
  if (lpPage.blocks) {
    for (const b of lpPage.blocks) {
      const rect = b.bbox
        ? liteParseToSrc(
            { x: b.bbox.x, y: b.bbox.y, width: b.bbox.width, height: b.bbox.height },
            pageW,
            pageH,
            intrinsic
          )
        : undefined;
      if (b.kind === "figure" && rect) {
        figureBoxes.push(rect);
      }
      blocks.push({
        kind: b.kind,
        text: b.text,
        level: b.level,
        bold: b.bold,
        italic: b.italic,
        ordered: b.ordered,
        marker: b.marker,
        lines: b.lines,
        lang: b.lang,
        header: b.header?.map((c) => ({
          text: c.text,
          colspan: c.colspan,
          rowspan: c.rowspan,
          bbox: c.bbox
            ? liteParseToSrc(
                { x: c.bbox.x, y: c.bbox.y, width: c.bbox.width, height: c.bbox.height },
                pageW,
                pageH,
                intrinsic
              )
            : undefined,
        })),
        rows: b.rows?.map((row) =>
          row.map((c) => ({
            text: c.text,
            colspan: c.colspan,
            rowspan: c.rowspan,
            bbox: c.bbox
              ? liteParseToSrc(
                  { x: c.bbox.x, y: c.bbox.y, width: c.bbox.width, height: c.bbox.height },
                  pageW,
                  pageH,
                  intrinsic
                )
              : undefined,
          }))
        ),
        headerRows: b.headerRows,
        rect,
      });
    }
  }

  // `contentBounds` is unrotated relative to the effective CropBox and may extend past [0..1]
  let contentBounds: SrcRect | undefined;
  if (lpPage.contentBounds) {
    const cb = lpPage.contentBounds;
    contentBounds = clampRect01({
      x: cb.x / Math.max(1, geom.box.width),
      y: cb.y / Math.max(1, geom.box.height),
      width: cb.width / Math.max(1, geom.box.width),
      height: cb.height / Math.max(1, geom.box.height),
    });
  }

  // Union bbox of vector shapes (excluding unstroked full-page background fills) and vector lines
  let vectorBounds: SrcRect | undefined;
  if (lpPage.vectorGraphics) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const includeRect = (r: SrcRect) => {
      if (r.width <= 0 && r.height <= 0) return;
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    };
    for (const shape of lpPage.vectorGraphics.shapes ?? []) {
      const nr = clampRect01(liteParseToSrc(shape.bbox, pageW, pageH, intrinsic));
      if (!nr) continue;
      // Skip unstroked full-page background fills (e.g. solid white page background)
      if (!shape.stroke && nr.width >= 0.95 && nr.height >= 0.95) continue;
      includeRect(nr);
    }
    for (const line of lpPage.vectorGraphics.lines ?? []) {
      const lx = Math.min(line.x1, line.x2);
      const ly = Math.min(line.y1, line.y2);
      const lw = Math.max(0.5, Math.abs(line.x2 - line.x1));
      const lh = Math.max(0.5, Math.abs(line.y2 - line.y1));
      const nr = clampRect01(
        liteParseToSrc({ x: lx, y: ly, width: lw, height: lh }, pageW, pageH, intrinsic)
      );
      if (nr) includeRect(nr);
    }
    if (Number.isFinite(minX)) {
      vectorBounds = clampRect01({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    }
  }

  const signal = lpPage.complexity ? convertComplexity(lpPage.complexity) : undefined;

  return {
    page: {
      pageIndex: Math.max(0, lpPage.pageNum - 1),
      width: geom.box.width,
      height: geom.box.height,
      text: lpPage.text,
      markdown: lpPage.markdown,
      words,
      lines,
      blocks,
      contentBounds,
      vectorBounds,
      figureBoxes,
    },
    signal,
  };
}

export function convertComplexity(s: PageComplexityStats): PageSignals {
  const hasUsableInvisibleTextLayer =
    s.fullPageImage &&
    !s.isGarbled &&
    s.textLength >= 40 &&
    s.reasons.includes("invisible-text-layer");
  const hasUncoveredVectors =
    (s.uncoveredVectorArea ?? 0) > 0 ||
    s.reasons.some((r) => /vector|outline|path|garbled/i.test(r));
  const isCleanTextOnlyPage =
    !s.fullPageImage &&
    !s.hasSubstantialImages &&
    s.imageBlockCount === 0 &&
    s.imageCoverage === 0 &&
    !s.isGarbled &&
    !hasUncoveredVectors &&
    s.textLength >= 40;
  // A born-digital page with a real body of selectable text is not a scan, even when it
  // also has figures or large filled shapes (a dark cover band reads as "vector-text").
  // Calling it "scanned" and offering OCR there is noise; OCR stays available per region.
  const hasSubstantialNativeText =
    !s.fullPageImage && !s.isGarbled && s.textLength >= 250;
  return {
    needsOcr:
      hasUsableInvisibleTextLayer || isCleanTextOnlyPage || hasSubstantialNativeText
        ? false
        : s.needsOcr,
    fullPageImage: s.fullPageImage,
    textLength: s.textLength,
    reasons: s.reasons,
  };
}

/**
 * Runs document-wide running header/footer detection in reading orientation
 * (applying each page's intrinsic /Rotate) and flags ParsedLine.isRunningBand.
 */
export function annotateRunningBands(pages: ParsedLitePage[], geoms: SourcePageGeom[]): void {
  const bandPages: BandLine[][] = pages.map((p) => {
    const geom = geoms[p.pageIndex];
    const intrinsic = geom?.intrinsicRotation ?? 0;
    const box = geom?.box ?? { x: 0, y: 0, width: p.width, height: p.height };
    return p.lines.map((l) => ({
      text: l.text,
      rect: srcToView(l.rect, box, undefined, intrinsic),
    }));
  });

  const flagged = detectRunningBands(bandPages);
  for (let i = 0; i < pages.length; i++) {
    const indices = flagged[i];
    for (let j = 0; j < pages[i].lines.length; j++) {
      pages[i].lines[j].isRunningBand = indices.has(j);
    }
  }
}

export function convertExtractedImage(
  img: ExtractedImage,
  pageW: number,
  pageH: number,
  intrinsic: Rotation,
  pageIndex: number
): ExtractedPageImage {
  return {
    id: img.id,
    name: img.name,
    pageIndex,
    rect: liteParseToSrc(
      { x: img.bbox.x, y: img.bbox.y, width: img.bbox.width, height: img.bbox.height },
      Math.max(1, pageW),
      Math.max(1, pageH),
      intrinsic
    ),
    pixelWidth: img.width,
    pixelHeight: img.height,
    format: (img.format || "png").toLowerCase(),
    bytes: new Uint8Array(img.bytes),
  };
}
