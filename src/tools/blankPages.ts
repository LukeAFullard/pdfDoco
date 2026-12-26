import type { PageRef, SourceFile, SrcRect } from "../state/types";
import { detectRunningBands, type BandLine } from "../pdf/headerFooter";
import { pdfToSrc, srcToView, totalRotation } from "../pdf/coords";
import { getCachedPdfDoc } from "../pdf/pdfjs";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";

export type BlankStatus = "blank" | "nearly-blank" | "content";

export interface BlankPageResult {
  pageId: string;
  groupId: string;
  groupName: string;
  pageNumber: number; // 1-based within group
  status: BlankStatus;
  reason: string;
  inkRatio?: number;
  largestBlobPx?: number;
}

export interface InkOptions {
  margin: number;
  delta: number;
  maxInkRatio: number;
  maxBlobPx: number;
}

export const DEFAULT_INK_OPTIONS: InkOptions = {
  margin: 0.04,
  delta: 60,
  maxInkRatio: 0.002,
  maxBlobPx: 24,
};

export interface InkResult {
  inkRatio: number;
  largestBlobPx: number;
  blank: boolean;
}

const INTENTIONALLY_BLANK_RE = /this page (is )?intentionally left blank/i;

function percentile(values: Uint8Array, p: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;
  const target = Math.floor(values.length * p);
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 255;
}

function majority3x3(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) {
          count += src[row + x + dx];
        }
      }
      out[y * w + x] = count >= 5 ? 1 : 0;
    }
  }
  return out;
}

function largestConnectedComponent(mask: Uint8Array, w: number, h: number): number {
  const visited = new Uint8Array(w * h);
  let maxSize = 0;
  const stack: number[] = [];

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0 || visited[i]) continue;
    let size = 0;
    visited[i] = 1;
    stack.push(i);
    while (stack.length > 0) {
      const idx = stack.pop()!;
      size++;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) {
        const n = idx - 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }
    if (size > maxSize) maxSize = size;
  }
  return maxSize;
}

/**
 * Pure pixel-level blank page detector:
 * - Paper luminance = 90th percentile (robust against dark borders or hole punches).
 * - Ignores a 4% margin on each edge (scanner shadows, staples, punch holes).
 * - "Ink" = luminance < paper - delta (ignores faint bleed-through).
 * - 3x3 majority filter removes dust / JPEG speckle noise.
 */
export function measureInk(
  img: { width: number; height: number; data: Uint8ClampedArray | Uint8Array },
  opts: InkOptions = DEFAULT_INK_OPTIONS
): InkResult {
  const { width: w, height: h, data } = img;
  if (w <= 0 || h <= 0) {
    return { inkRatio: 0, largestBlobPx: 0, blank: true };
  }
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < lum.length; p++, i += 4) {
    lum[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  const paper = percentile(lum, 0.9);
  const x0 = Math.floor(w * opts.margin);
  const x1 = w - x0;
  const y0 = Math.floor(h * opts.margin);
  const y1 = h - y0;
  const innerArea = Math.max(1, (x1 - x0) * (y1 - y0));

  const ink = new Uint8Array(w * h);
  const threshold = paper - opts.delta;
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = x0; x < x1; x++) {
      const p = row + x;
      ink[p] = lum[p] < threshold ? 1 : 0;
    }
  }

  const cleaned = majority3x3(ink, w, h);
  let inkPx = 0;
  for (let i = 0; i < cleaned.length; i++) inkPx += cleaned[i];
  const largestBlobPx = largestConnectedComponent(cleaned, w, h);
  const inkRatio = inkPx / innerArea;
  return {
    inkRatio,
    largestBlobPx,
    blank: inkRatio < opts.maxInkRatio && largestBlobPx < opts.maxBlobPx,
  };
}

export interface TextCheckInput {
  lines: BandLine[];
  runningBandIndices: Set<number>;
  hasNonLinkAnnot: boolean;
  hasFilledWidget: boolean;
  hasRedaction: boolean;
  hasFillSign?: boolean;
}

/** Classifies a page from cheap text/annotation signals before falling back to pixel ink check. */
export function classifyFromTextSignals(input: TextCheckInput): {
  status: "content" | "nearly-blank" | "needs-pixel-check";
  reason: string;
} {
  if (input.hasRedaction) return { status: "content", reason: "Contains a redaction box" };
  if (input.hasFillSign) return { status: "content", reason: "Contains Fill & Sign annotations" };
  if (input.hasFilledWidget) return { status: "content", reason: "Contains a filled form field" };
  if (input.hasNonLinkAnnot) return { status: "content", reason: "Contains an annotation" };

  const nonEmpty = input.lines
    .map((l, idx) => ({ text: l.text.trim(), idx, rect: l.rect }))
    .filter((l) => l.text.length > 0);

  if (nonEmpty.length === 0) {
    return { status: "needs-pixel-check", reason: "No text layer" };
  }

  const joined = nonEmpty.map((l) => l.text).join(" ");
  if (INTENTIONALLY_BLANK_RE.test(joined)) {
    return { status: "nearly-blank", reason: "Intentionally left blank notice" };
  }

  const bodyLines = nonEmpty.filter((l) => !input.runningBandIndices.has(l.idx));
  if (bodyLines.length === 0) {
    return { status: "nearly-blank", reason: "Only header/footer text" };
  }

  // Fallback for standalone footer page number (e.g., "Page 4", "- 4 -", "4") on single-page or short docs
  if (
    bodyLines.length === 1 &&
    (bodyLines[0].rect.y >= 0.88 || bodyLines[0].rect.y + bodyLines[0].rect.height <= 0.12) &&
    /^((page|p\.)\s*\d+(\s*(of|\/)\s*\d+)?|[-–—]?\s*\d+\s*[-–—]?)$/i.test(bodyLines[0].text)
  ) {
    return { status: "nearly-blank", reason: "Only a page number" };
  }

  return { status: "content", reason: "Contains text" };
}

function rectsVisible(r: SrcRect): boolean {
  return r.x + r.width > 0 && r.x < 1 && r.y + r.height > 0 && r.y < 1;
}

async function extractPdfJsBandLines(
  source: SourceFile,
  pageRef: PageRef
): Promise<{ lines: BandLine[]; hasNonLinkAnnot: boolean; hasFilledWidget: boolean }> {
  const geom = source.pages[pageRef.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
  const doc = getCachedPdfDoc(source.id);
  if (!doc) {
    return { lines: [], hasNonLinkAnnot: false, hasFilledWidget: false };
  }

  const page = await doc.getPage(pageRef.sourcePageIndex + 1);
  try {
    const annots = await page.getAnnotations();
    let hasNonLinkAnnot = false;
    let hasFilledWidget = false;
    for (const a of annots) {
      if (a.subtype === "Widget") {
        const val = Array.isArray(a.fieldValue)
          ? a.fieldValue.join("").trim()
          : typeof a.fieldValue === "string"
            ? a.fieldValue.trim()
            : "";
        if (val) hasFilledWidget = true;
      } else if (a.subtype && a.subtype !== "Link") {
        hasNonLinkAnnot = true;
      }
    }

    const lines: BandLine[] = [];
    if (pageRef.ocrOverlay && !pageRef.ocrStale && pageRef.ocrOverlay.length > 0) {
      for (const l of pageRef.ocrOverlay) {
        const viewRect = srcToView(l.bbox, geom.box, pageRef.crop, effRot);
        if (rectsVisible(viewRect)) {
          lines.push({ text: l.text, rect: viewRect });
        }
      }
      return { lines, hasNonLinkAnnot, hasFilledWidget };
    }

    const tc = await page.getTextContent();
    for (const item of tc.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [, , , sy, tx, ty] = item.transform as number[];
      const h = Math.max(4, Math.abs(sy) || item.height || 10);
      const w = Math.max(1, item.width || h * item.str.length * 0.5);
      const srcRect = pdfToSrc({ x: tx, y: ty, width: w, height: h }, geom.box);
      const viewRect = srcToView(srcRect, geom.box, pageRef.crop, effRot);
      if (rectsVisible(viewRect)) {
        lines.push({ text: item.str, rect: viewRect });
      }
    }
    return { lines, hasNonLinkAnnot, hasFilledWidget };
  } finally {
    page.cleanup();
  }
}

export interface ScanBlankPagesOptions {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** Scans all pages across all groups and classifies each as blank, nearly-blank, or content. */
export async function scanWorkspaceBlankPages(
  groups: Array<{ id: string; name: string; pages: PageRef[] }>,
  sources: Record<string, SourceFile>,
  opts: ScanBlankPagesOptions = {}
): Promise<BlankPageResult[]> {
  const flat: Array<{ groupId: string; groupName: string; pageNumber: number; pageRef: PageRef }> =
    [];
  for (const g of groups) {
    g.pages.forEach((p, idx) => {
      flat.push({ groupId: g.id, groupName: g.name, pageNumber: idx + 1, pageRef: p });
    });
  }
  const total = flat.length;
  if (total === 0) return [];

  // Phase A: gather text signals for every page (cheap; no LiteParse)
  const extracted = new Array<{
    lines: BandLine[];
    hasNonLinkAnnot: boolean;
    hasFilledWidget: boolean;
  }>(total);

  for (let i = 0; i < total; i++) {
    if (opts.signal?.aborted) return [];
    const { pageRef } = flat[i];
    const src = sources[pageRef.sourceId];
    if (!src) {
      extracted[i] = { lines: [], hasNonLinkAnnot: false, hasFilledWidget: false };
      continue;
    }
    if (src.kind === "image") {
      const geom = src.pages[pageRef.sourcePageIndex];
      const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
      const ocrLines: BandLine[] =
        pageRef.ocrOverlay && !pageRef.ocrStale
          ? pageRef.ocrOverlay
              .map((l) => ({
                text: l.text,
                rect: srcToView(l.bbox, geom.box, pageRef.crop, effRot),
              }))
              .filter((l) => rectsVisible(l.rect))
          : [];
      extracted[i] = { lines: ocrLines, hasNonLinkAnnot: false, hasFilledWidget: false };
    } else {
      extracted[i] = await extractPdfJsBandLines(src, pageRef);
    }
  }

  // Group running-band detection per DocGroup
  const bandSets = new Array<Set<number>>(total);
  let cursor = 0;
  for (const g of groups) {
    const slice = extracted.slice(cursor, cursor + g.pages.length).map((e) => e.lines);
    const flags = detectRunningBands(slice);
    for (let j = 0; j < g.pages.length; j++) {
      bandSets[cursor + j] = flags[j] ?? new Set();
    }
    cursor += g.pages.length;
  }

  // Phase B: pixel check only for pages lacking real text (reuse one canvas)
  const results: BlankPageResult[] = [];
  const reusableCanvas =
    typeof document !== "undefined" ? document.createElement("canvas") : null;
  try {
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) return results;
      const item = flat[i];
      const src = sources[item.pageRef.sourceId];
      opts.onProgress?.(i + 1, total);

      const hasFillSign = (item.pageRef.fillItems?.length ?? 0) > 0;
      const pageWidgets = src?.formFields?.[item.pageRef.sourcePageIndex];
      const hasUserFilledWidget = Boolean(
        item.pageRef.formValues &&
          (pageWidgets
            ? pageWidgets.some((w) => {
                const v = item.pageRef.formValues?.[w.fieldName];
                return v === true || (typeof v === "string" && v.trim().length > 0 && v !== "Off");
              })
            : Object.values(item.pageRef.formValues).some(
                (v) => v === true || (typeof v === "string" && v.trim().length > 0 && v !== "Off")
              ))
      );

      const textCheck = classifyFromTextSignals({
        lines: extracted[i].lines,
        runningBandIndices: bandSets[i],
        hasNonLinkAnnot: extracted[i].hasNonLinkAnnot,
        hasFilledWidget: extracted[i].hasFilledWidget || hasUserFilledWidget,
        hasRedaction: item.pageRef.redactions.length > 0,
        hasFillSign,
      });

      if (textCheck.status === "content" || textCheck.status === "nearly-blank") {
        results.push({
          pageId: item.pageRef.id,
          groupId: item.groupId,
          groupName: item.groupName,
          pageNumber: item.pageNumber,
          status: textCheck.status,
          reason: textCheck.reason,
        });
      } else if (src && reusableCanvas) {
        await renderWorkspacePageToCanvas(item.pageRef, src, reusableCanvas, {
          dpi: 40,
          background: "#ffffff",
        });
        const ctx = reusableCanvas.getContext("2d");
        if (ctx && reusableCanvas.width > 0 && reusableCanvas.height > 0) {
          const img = ctx.getImageData(0, 0, reusableCanvas.width, reusableCanvas.height);
          const ink = measureInk(img);
          results.push({
            pageId: item.pageRef.id,
            groupId: item.groupId,
            groupName: item.groupName,
            pageNumber: item.pageNumber,
            status: ink.blank ? "blank" : "content",
            reason: ink.blank ? "Blank page" : "Contains visible marks or graphics",
            inkRatio: ink.inkRatio,
            largestBlobPx: ink.largestBlobPx,
          });
        } else {
          results.push({
            pageId: item.pageRef.id,
            groupId: item.groupId,
            groupName: item.groupName,
            pageNumber: item.pageNumber,
            status: "content",
            reason: "Could not inspect page pixels",
          });
        }
      }

      if (typeof requestAnimationFrame === "function") {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
    }
  } finally {
    if (reusableCanvas) {
      reusableCanvas.width = 0;
      reusableCanvas.height = 0;
    }
  }

  return results;
}
