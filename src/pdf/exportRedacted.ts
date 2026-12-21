import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFFont,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import type { DocGroup, OutlineNode, PageRef, SourceFile, SrcRect } from "../state/types";
import { srcToView, totalRotation, visiblePageSize } from "./coords";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";
import { rotateRectAroundCenter } from "./cleanScan";
import { safeDpiForSize } from "./renderPage";
import { verifyRedactionInWorker } from "./liteparseClient";
import { exportGroupsToPdfBytes } from "./exportPdf";

/** iOS Safari refuses canvases above ~16.7 MP (A3 at 300 DPI is ~17.4 MP). */
export const MAX_CANVAS_PIXELS = 16_000_000;
/** Normalized padding: a word that merely touches a box is treated as covered. */
const PAD = 0.002;

export interface RedactExportPage {
  /** Renders the VISIBLE page (Clean Scan + crop + rotation applied) on an opaque background. */
  renderToCanvas: (dpi: number, background: string) => Promise<HTMLCanvasElement>;
  /** Optional pre-rendered canvas encoder override (used in Node/Vitest where HTMLCanvasElement is mocked). */
  encodeCanvas?: (
    canvas: HTMLCanvasElement,
    mime: "image/png" | "image/jpeg",
    quality: number
  ) => Promise<Uint8Array>;
  copyUntouchedInto: (outDoc: PDFDocument) => Promise<void>;
  /** Visible size in points after crop and rotation (width/height swap at 90/270). */
  visibleWidthPt: number;
  visibleHeightPt: number;
  /** Redaction boxes projected onto the visible page (coords.srcToView), normalized. */
  boxes: SrcRect[];
  /** Native or OCR words in reading order, projected onto the visible page, normalized. */
  words: Array<{ text: string; rect: SrcRect }>;
  /** Scan or photo page (JPEG); otherwise PNG. */
  photographic: boolean;
}

export type LeakCheck =
  | { status: "verified" }
  | { status: "elsewhere"; matches: Array<{ text: string; pages: number[] }> }
  | { status: "unverifiable" };

export type VerifyBytesFn = (
  bytes: Uint8Array
) => Promise<{ pageTexts: string[]; metaText: string }>;

const touches = (a: SrcRect, b: SrcRect) =>
  a.x < b.x + b.width + PAD &&
  a.x + a.width > b.x - PAD &&
  a.y < b.y + b.height + PAD &&
  a.y + a.height > b.y - PAD;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

async function defaultEncodeCanvas(
  canvas: HTMLCanvasElement,
  mime: "image/png" | "image/jpeg",
  quality: number
): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Redaction image encode failed"))),
      mime,
      quality
    )
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Core redaction + invisible kept-text layer + clean metadata rebuild + 3-state leak proof.
 * Throws and refuses export if any covered phrase survives on its own redacted page or metadata.
 */
export async function exportAndVerifyRedactedPdf(
  pages: RedactExportPage[],
  keptBookmarkTitles: string[],
  unicodeFontBytes: Uint8Array,
  verifyBytes: VerifyBytesFn = verifyRedactionInWorker,
  outlinesToWrite?: Array<{ title: string; targetPageIndex: number }>
): Promise<{ bytes: Uint8Array; check: LeakCheck; phrasesChecked: string[] }> {
  // Brand-new document: no incremental saves, XMP, PageLabels or old /Info survive.
  const out = await PDFDocument.create();
  out.setTitle("");
  out.setAuthor("");
  out.setSubject("");
  out.setKeywords([]);
  out.setCreator("");
  out.setProducer("");
  out.registerFontkit(fontkit);
  let font: PDFFont | null = null;

  const phrases: Array<{ outPage: number; text: string }> = [];

  for (const p of pages) {
    if (p.boxes.length === 0) {
      await p.copyUntouchedInto(out);
      continue;
    }
    const outPage = out.getPageCount();

    const dpi = safeDpiForSize(p.visibleWidthPt, p.visibleHeightPt, 300);
    const canvas = await p.renderToCanvas(dpi, "#ffffff");
    const ctx = canvas.getContext?.("2d");
    if (ctx) {
      ctx.fillStyle = "#000000";
      for (const r of p.boxes) {
        // Floor origin and add +1 px size so anti-aliased edges never bleed through
        ctx.fillRect(
          Math.floor(r.x * canvas.width),
          Math.floor(r.y * canvas.height),
          Math.ceil(r.width * canvas.width) + 1,
          Math.ceil(r.height * canvas.height) + 1
        );
      }
    }

    const mime: "image/png" | "image/jpeg" = p.photographic ? "image/jpeg" : "image/png";
    const encoder = p.encodeCanvas ?? defaultEncodeCanvas;
    const imgBytes = await encoder(canvas, mime, 0.9);
    const img = p.photographic ? await out.embedJpg(imgBytes) : await out.embedPng(imgBytes);
    const page = out.addPage([p.visibleWidthPt, p.visibleHeightPt]);
    page.drawImage(img, { x: 0, y: 0, width: p.visibleWidthPt, height: p.visibleHeightPt });
    canvas.width = 0;
    canvas.height = 0;

    // Phrases for the leak check: the words each box covered, in reading order.
    for (const b of p.boxes) {
      const coveredText = p.words
        .filter((w) => touches(w.rect, b))
        .map((w) => w.text)
        .join(" ");
      if (norm(coveredText).length >= 3) {
        phrases.push({ outPage, text: coveredText });
      }
    }

    // Keep the page searchable with every word that touches NO box.
    const kept = p.words.filter((w) => !p.boxes.some((b) => touches(w.rect, b)));
    if (kept.length > 0) {
      font ??= await out.embedFont(unicodeFontBytes, { subset: true });
      const frame = { x: 0, y: 0, width: p.visibleWidthPt, height: p.visibleHeightPt };
      embedInvisibleTextLayer(
        page,
        kept.map((w) => ({ text: w.text, bbox: w.rect })),
        font,
        frame
      );
    }
  }

  // Filter out any bookmark titles that contain redacted phrases
  const blockedLower = phrases.map((ph) => norm(ph.text)).filter(Boolean);
  const survivingBookmarks = keptBookmarkTitles.filter(
    (title) => !blockedLower.some((b) => norm(title).includes(b))
  );

  if (outlinesToWrite && outlinesToWrite.length > 0) {
    const filteredOutlines = outlinesToWrite.filter(
      (item) => !blockedLower.some((b) => norm(item.title).includes(b))
    );
    if (filteredOutlines.length > 0) {
      const pageRefs = out.getPages().map((pg) => pg.ref);
      const outlineDict = out.context.obj({ Type: "Outlines" });
      const outlineRef = out.context.register(outlineDict);
      const itemRefs: PDFRef[] = [];
      for (const item of filteredOutlines) {
        const targetRef = pageRefs[item.targetPageIndex];
        if (!targetRef) continue;
        const d = out.context.obj({
          Title: PDFString.of(item.title),
          Parent: outlineRef,
          Dest: [targetRef, PDFName.of("Fit")],
        });
        itemRefs.push(out.context.register(d));
      }
      if (itemRefs.length > 0) {
        for (let i = 0; i < itemRefs.length; i++) {
          const d = out.context.lookup(itemRefs[i]);
          if (d && "set" in d) {
            if (i > 0) (d as { set: (k: PDFName, v: PDFRef) => void }).set(PDFName.of("Prev"), itemRefs[i - 1]);
            if (i < itemRefs.length - 1) {
              (d as { set: (k: PDFName, v: PDFRef) => void }).set(PDFName.of("Next"), itemRefs[i + 1]);
            }
          }
        }
        outlineDict.set(PDFName.of("First"), itemRefs[0]);
        outlineDict.set(PDFName.of("Last"), itemRefs[itemRefs.length - 1]);
        outlineDict.set(PDFName.of("Count"), PDFNumber.of(itemRefs.length));
        out.catalog.set(PDFName.of("Outlines"), outlineRef);
      }
    }
  }

  const bytes = await out.save({ useObjectStreams: true });
  const phrasesChecked = [...new Set(phrases.map((p) => p.text))];
  if (phrases.length === 0) {
    return { bytes, check: { status: "unverifiable" }, phrasesChecked };
  }

  // Proof: re-parse the ACTUAL exported bytes
  const verified = await verifyBytes(bytes);
  const pageText = verified.pageTexts.map((t) => norm(t));
  const metaText = norm([verified.metaText, ...survivingBookmarks].join("\n"));

  const seenElsewhere = new Set<string>();
  const matches: Array<{ text: string; pages: number[] }> = [];

  for (const ph of phrases) {
    const needle = norm(ph.text);
    if (pageText[ph.outPage]?.includes(needle) || metaText.includes(needle)) {
      throw new Error("Redaction leak on its own page or in metadata: refusing to export");
    }
    const pagesFound = pageText.flatMap((t, i) => (t.includes(needle) ? [i + 1] : []));
    if (pagesFound.length > 0 && !seenElsewhere.has(needle)) {
      seenElsewhere.add(needle);
      matches.push({ text: ph.text, pages: pagesFound });
    }
  }

  return {
    bytes,
    check: matches.length > 0 ? { status: "elsewhere", matches } : { status: "verified" },
    phrasesChecked,
  };
}

function getPageWordsInSourceSpace(pageRef: PageRef, source: SourceFile): Array<{ text: string; rect: SrcRect }> {
  const angle = pageRef.cleanScan?.deskew ? (pageRef.cleanScan.angleDeg ?? 0) : 0;
  if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0) {
    const out: Array<{ text: string; rect: SrcRect }> = [];
    for (const line of pageRef.ocrOverlay) {
      const parts = line.text.split(/\s+/).filter(Boolean);
      const w = line.bbox.width / Math.max(1, parts.length);
      parts.forEach((text, i) => {
        out.push({
          text,
          rect: { x: line.bbox.x + i * w, y: line.bbox.y, width: w, height: line.bbox.height },
        });
      });
    }
    return out;
  }
  const parsed = source.liteParsePages.get(pageRef.sourcePageIndex);
  if (!parsed) return [];
  return parsed.words.map((w) => ({
    text: w.text,
    rect: angle ? rotateRectAroundCenter(w.rect, angle) : w.rect,
  }));
}

export interface RepeatMatchResult {
  phrase: string;
  matches: Array<{ pageId: string; pageNumber: number; rect: SrcRect }>;
  canSearch: boolean;
}

/**
 * Finds other unredacted occurrences of the phrase covered by `box` across the DocGroup.
 * Returns `canSearch: false` when the box lies on a scan without native text or OCR.
 */
export function findRepeatMatchesForBox(
  box: SrcRect,
  pageRef: PageRef,
  group: DocGroup,
  sources: Record<string, SourceFile>
): RepeatMatchResult {
  const src = sources[pageRef.sourceId];
  if (!src) return { phrase: "", matches: [], canSearch: false };

  const wordsHere = getPageWordsInSourceSpace(pageRef, src);
  if (wordsHere.length === 0) {
    return { phrase: "", matches: [], canSearch: false };
  }

  const covered = wordsHere.filter((w) => touches(w.rect, box));
  const phrase = covered.map((w) => w.text).join(" ").trim();
  const targetTokens = covered.map((w) => norm(w.text)).filter(Boolean);
  if (targetTokens.length === 0 || norm(phrase).length < 3) {
    return { phrase, matches: [], canSearch: true };
  }

  const matches: Array<{ pageId: string; pageNumber: number; rect: SrcRect }> = [];
  group.pages.forEach((otherPage, idx) => {
    const otherSrc = sources[otherPage.sourceId];
    if (!otherSrc) return;
    const otherWords = getPageWordsInSourceSpace(otherPage, otherSrc);
    if (otherWords.length < targetTokens.length) return;

    for (let i = 0; i <= otherWords.length - targetTokens.length; i++) {
      let ok = true;
      for (let k = 0; k < targetTokens.length; k++) {
        if (norm(otherWords[i + k].text) !== targetTokens[k]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      const slice = otherWords.slice(i, i + targetTokens.length);
      const minX = Math.min(...slice.map((w) => w.rect.x));
      const minY = Math.min(...slice.map((w) => w.rect.y));
      const maxX = Math.max(...slice.map((w) => w.rect.x + w.rect.width));
      const maxY = Math.max(...slice.map((w) => w.rect.y + w.rect.height));
      const union: SrcRect = {
        x: minX,
        y: minY,
        width: Math.max(0, maxX - minX),
        height: Math.max(0, maxY - minY),
      };

      // Skip if already covered by an existing redaction box on that page
      const alreadyRedacted = otherPage.redactions.some((r) => touches(union, r));
      if (otherPage.id === pageRef.id && touches(union, box)) continue;
      if (alreadyRedacted) continue;

      matches.push({ pageId: otherPage.id, pageNumber: idx + 1, rect: union });
      i += targetTokens.length - 1;
    }
  });

  return { phrase, matches, canSearch: true };
}

function flattenOutlineTitles(nodes: OutlineNode[]): string[] {
  return nodes.flatMap((n) => [n.title, ...flattenOutlineTitles(n.children)]);
}

function collectFlatOutlines(
  nodes: OutlineNode[],
  sourceId: string,
  pageMap: Map<string, number>
): Array<{ title: string; targetPageIndex: number }> {
  const out: Array<{ title: string; targetPageIndex: number }> = [];
  for (const n of nodes) {
    const mapped =
      n.sourcePageIndex !== null ? pageMap.get(`${sourceId}:${n.sourcePageIndex}`) : undefined;
    if (mapped !== undefined) {
      out.push({ title: n.title, targetPageIndex: mapped });
    }
    out.push(...collectFlatOutlines(n.children, sourceId, pageMap));
  }
  return out;
}

/**
 * Exports a DocGroup with true unrecoverable redactions, keeping untouched pages as crisp
 * vector PDFs and running the 3-state LiteParse leak proof on the final output bytes.
 */
export async function exportGroupWithRedactions(
  group: DocGroup,
  sources: Record<string, SourceFile>,
  unicodeFontBytes: Uint8Array,
  renderPageToCanvas: (
    page: PageRef,
    source: SourceFile,
    dpi: number,
    background: string
  ) => Promise<HTMLCanvasElement>,
  verifyBytes: VerifyBytesFn = verifyRedactionInWorker,
  renderCleanScan?: (
    page: PageRef,
    source: SourceFile
  ) => Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg"; angleDeg: number }>
): Promise<{ bytes: Uint8Array; check: LeakCheck; phrasesChecked: string[] }> {
  // Pre-build untouched single-page PDFs lazily so forms, links, crops & clean scan stay lossless
  const sourcePageMap = new Map<string, number>();
  group.pages.forEach((p, idx) => sourcePageMap.set(`${p.sourceId}:${p.sourcePageIndex}`, idx));

  const seenSources = new Set<string>();
  const keptBookmarkTitles: string[] = [];
  const outlinesToWrite: Array<{ title: string; targetPageIndex: number }> = [];
  for (const p of group.pages) {
    if (seenSources.has(p.sourceId)) continue;
    seenSources.add(p.sourceId);
    const src = sources[p.sourceId];
    if (!src) continue;
    keptBookmarkTitles.push(...flattenOutlineTitles(src.outline));
    outlinesToWrite.push(...collectFlatOutlines(src.outline, src.id, sourcePageMap));
  }

  const redactPages: RedactExportPage[] = group.pages.map((pageRef) => {
    const src = sources[pageRef.sourceId];
    const geom = src.pages[pageRef.sourcePageIndex];
    const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
    const vis = visiblePageSize(geom.box, pageRef.crop, effRot);
    const srcWords = getPageWordsInSourceSpace(pageRef, src);
    const viewWords = srcWords
      .map((w) => ({ text: w.text, rect: srcToView(w.rect, geom.box, pageRef.crop, effRot) }))
      .filter(
        (w) =>
          w.rect.x + w.rect.width > 0 &&
          w.rect.x < 1 &&
          w.rect.y + w.rect.height > 0 &&
          w.rect.y < 1
      );
    const viewBoxes = pageRef.redactions.map((b) => srcToView(b, geom.box, pageRef.crop, effRot));
    const isScan =
      src.kind === "image" || Boolean(src.signals?.[pageRef.sourcePageIndex]?.fullPageImage);
    const photographic = isScan && pageRef.cleanScan?.preset !== "bw";

    return {
      visibleWidthPt: vis.width,
      visibleHeightPt: vis.height,
      boxes: viewBoxes,
      words: viewWords,
      photographic,
      renderToCanvas: (dpi, background) => renderPageToCanvas(pageRef, src, dpi, background),
      copyUntouchedInto: async (outDoc) => {
        const singleGroup: DocGroup = {
          id: group.id,
          name: group.name,
          colorToken: group.colorToken,
          pages: [pageRef],
        };
        const single = await exportGroupsToPdfBytes([singleGroup], sources, {
          skipOutline: true,
          renderCleanScan,
          unicodeFontBytes,
        });
        const loaded = await PDFDocument.load(single.bytes);
        const [copied] = await outDoc.copyPages(loaded, [0]);
        outDoc.addPage(copied);
      },
    };
  });

  return exportAndVerifyRedactedPdf(
    redactPages,
    keptBookmarkTitles,
    unicodeFontBytes,
    verifyBytes,
    outlinesToWrite
  );
}
