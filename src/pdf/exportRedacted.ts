import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  degrees,
  type PDFFont,
  type PDFImage,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import type {
  CleanOptions,
  DocGroup,
  OutlineNode,
  PageRef,
  SourceFile,
  SrcRect,
  StampSpec,
} from "../state/types";
import { insetsToCropBox, srcToView, totalRotation, visiblePageSize } from "./coords";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";
import { rotateRectAroundCenter } from "./cleanScan";
import { safeDpiForSize } from "./renderPage";
import { verifyRedactionInWorker } from "./liteparseClient";
import { preserveOcProperties, tagSourceOcgs } from "./ocProperties";
import { finalizeAndSavePdf, type FinalizeReport } from "./finalizeExport";
import {
  applyFormValuesToPdfDoc,
  drawPageFillSignItems,
  groupHasFillSignEdits,
  type FillSignPdfCaches,
} from "./fillSignPdf";
import {
  collectOutlineItems,
  flattenWidgetAnnotations,
  rebuildAcroFormFromWidgets,
  rebuildInternalLinks,
  writeOutlineBranch,
} from "./exportPdf";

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
  /** Native words or whole fresh OCR lines projected onto the visible page, normalized. */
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
) => Promise<{ pageTexts: string[]; metaText: string; pageExtraTexts?: string[] }>;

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
  outlinesToWrite?: Array<{ title: string; targetPageIndex: number }>,
  finalizeOpts?: {
    stamps?: StampSpec;
    stampStartIndex?: number;
    stampTotalPages?: number;
    clean?: CleanOptions;
    smallerFile?: boolean;
    onProgress?: (label: string, done: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<{
  bytes: Uint8Array;
  check: LeakCheck;
  phrasesChecked: string[];
  finalizeReport: FinalizeReport;
}> {
  // Brand-new document: no incremental saves, XMP, PageLabels or old /Info survive.
  const out = await PDFDocument.create();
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

    // Phrases for the leak check: the words/OCR lines each box covered, in reading order.
    for (const b of p.boxes) {
      const coveredText = p.words
        .filter((w) => touches(w.rect, b))
        .map((w) => w.text)
        .join(" ");
      if (norm(coveredText).length >= 3) {
        phrases.push({ outPage, text: coveredText });
      }
    }

    // Keep the page searchable with every word/line that touches NO box.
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

  const finalized = await finalizeAndSavePdf(out, {
    stamps: finalizeOpts?.stamps,
    stampStartIndex: finalizeOpts?.stampStartIndex ?? 0,
    stampTotalPages: finalizeOpts?.stampTotalPages ?? out.getPageCount(),
    docInfo: { scrubAll: true }, // Redact scrub ALWAYS wins
    clean: finalizeOpts?.clean ?? {},
    smallerFile: Boolean(finalizeOpts?.smallerFile),
    unicodeFontBytes,
    onProgress: finalizeOpts?.onProgress,
    signal: finalizeOpts?.signal,
  });

  const verified = await verifyRedactedBytes(
    finalized.bytes,
    phrases,
    survivingBookmarks,
    verifyBytes,
    finalized.report.stampedTextsByPage
  );
  return { ...verified, finalizeReport: finalized.report };
}

function removeOnce(haystack: string, needle: string): string {
  if (!needle) return haystack;
  const idx = haystack.indexOf(needle);
  if (idx === -1) return haystack;
  return haystack.slice(0, idx) + haystack.slice(idx + needle.length);
}

async function verifyRedactedBytes(
  bytes: Uint8Array,
  phrases: Array<{ outPage: number; text: string }>,
  survivingBookmarks: string[],
  verifyBytes: VerifyBytesFn,
  stampedTextsByPage?: string[][]
): Promise<{ bytes: Uint8Array; check: LeakCheck; phrasesChecked: string[] }> {
  const phrasesChecked = [...new Set(phrases.map((p) => p.text))];
  if (phrases.length === 0) {
    return { bytes, check: { status: "unverifiable" }, phrasesChecked };
  }

  // Also read real /Info text values directly from saved bytes (never dates or file stats).
  const infoTexts: string[] = [];
  try {
    const outDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    for (const val of [
      outDoc.getTitle(),
      outDoc.getAuthor(),
      outDoc.getSubject(),
      outDoc.getKeywords(),
      outDoc.getCreator(),
      outDoc.getProducer(),
    ]) {
      if (val && val.trim()) infoTexts.push(val);
    }
  } catch {
    // Ignore if metadata inspection fails; LiteParse proof below still runs.
  }

  // Proof: re-parse the ACTUAL exported bytes
  const verified = await verifyBytes(bytes);
  const pageCount = Math.max(verified.pageTexts.length, verified.pageExtraTexts?.length ?? 0);
  const pageCombined = Array.from({ length: pageCount }, (_, i) => {
    let combined = norm([verified.pageTexts[i] ?? "", verified.pageExtraTexts?.[i] ?? ""].join("\n"));
    for (const stamped of stampedTextsByPage?.[i] ?? []) {
      combined = removeOnce(combined, norm(stamped));
    }
    return combined;
  });
  const docMetaText = norm([verified.metaText, ...infoTexts, ...survivingBookmarks].join("\n"));

  const seenElsewhere = new Set<string>();
  const matches: Array<{ text: string; pages: number[] }> = [];

  for (const ph of phrases) {
    const needle = norm(ph.text);
    if (pageCombined[ph.outPage]?.includes(needle) || docMetaText.includes(needle)) {
      throw new Error("Redaction leak on its own page or in metadata: refusing to export");
    }
    const pagesFound = pageCombined.flatMap((t, i) => (t.includes(needle) ? [i + 1] : []));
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

/**
 * Returns native word boxes or whole fresh OCR line boxes in canonical source space.
 * Never splits OCR lines into synthetic equal-width words (prevents partial-box leaks),
 * and never reads ocrOverlay once ocrStale is set.
 */
export function getPageWordsInSourceSpace(
  pageRef: PageRef,
  source: SourceFile
): Array<{ text: string; rect: SrcRect; isWholeOcrLine?: boolean }> {
  const angle = pageRef.cleanScan?.deskew ? (pageRef.cleanScan.angleDeg ?? 0) : 0;
  if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale) {
    return pageRef.ocrOverlay.map((line) => ({
      text: line.text,
      rect: line.bbox,
      isWholeOcrLine: true,
    }));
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

const stripEdgePunct = (s: string) =>
  s.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "");

function tokensMatch(candidate: string, target: string): boolean {
  const c = norm(candidate);
  const t = norm(target);
  if (c === t) return true;
  const cs = stripEdgePunct(c);
  const ts = stripEdgePunct(t);
  return cs.length > 0 && ts.length > 0 && cs === ts;
}

/**
 * Finds other unredacted occurrences of the phrase covered by `box` across the DocGroup.
 * Returns `canSearch: false` when the box lies on a scan without native text or fresh OCR.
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
  const normPhrase = norm(phrase);
  const targetTokens = normPhrase.split(/\s+/).filter(Boolean);
  if (targetTokens.length === 0 || normPhrase.length < 3) {
    return { phrase, matches: [], canSearch: true };
  }

  const matches: Array<{ pageId: string; pageNumber: number; rect: SrcRect }> = [];
  group.pages.forEach((otherPage, idx) => {
    const otherSrc = sources[otherPage.sourceId];
    if (!otherSrc) return;

    // Fresh OCR lines: match normalized phrase substring and return the full line bbox
    if (otherPage.ocrOverlay && otherPage.ocrOverlay.length > 0 && !otherPage.ocrStale) {
      for (const line of otherPage.ocrOverlay) {
        if (!norm(line.text).includes(normPhrase)) continue;
        if (otherPage.id === pageRef.id && touches(line.bbox, box)) continue;
        if (otherPage.redactions.some((r) => touches(line.bbox, r))) continue;
        matches.push({ pageId: otherPage.id, pageNumber: idx + 1, rect: line.bbox });
      }
      return;
    }

    const otherWords = getPageWordsInSourceSpace(otherPage, otherSrc);
    if (otherWords.length < targetTokens.length) return;

    for (let i = 0; i <= otherWords.length - targetTokens.length; i++) {
      let ok = true;
      for (let k = 0; k < targetTokens.length; k++) {
        if (!tokensMatch(otherWords[i + k].text, targetTokens[k])) {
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

      const alreadyRedacted = otherPage.redactions.some((r) => touches(union, r));
      if (otherPage.id === pageRef.id && touches(union, box)) continue;
      if (alreadyRedacted) continue;

      matches.push({ pageId: otherPage.id, pageNumber: idx + 1, rect: union });
      i += targetTokens.length - 1;
    }
  });

  return { phrase, matches, canSearch: true };
}

/**
 * Resolves "elsewhere" leak-check matches back to source-space redaction boxes using
 * getPageWordsInSourceSpace (applies Clean Scan deskew rotation and whole-line fresh OCR)
 * with punctuation-tolerant token matching.
 */
export function findBoxesForElsewhereMatches(
  matches: Array<{ text: string; pages: number[] }>,
  group: DocGroup,
  sources: Record<string, SourceFile>
): Array<{ pageId: string; rect: SrcRect }> {
  const additions: Array<{ pageId: string; rect: SrcRect }> = [];
  for (const m of matches) {
    const needle = norm(m.text);
    const strippedNeedle = stripEdgePunct(needle);
    const parts = needle.split(/\s+/).filter(Boolean);
    if (!needle || parts.length === 0) continue;

    for (const pageNum of m.pages) {
      const targetPage = group.pages[pageNum - 1];
      if (!targetPage) continue;
      const targetSrc = sources[targetPage.sourceId];
      if (!targetSrc) continue;

      const pushIfNew = (rect: SrcRect) => {
        const finalRect = targetPage.cleanScan?.deskew
          ? rotateRectAroundCenter(rect, targetPage.cleanScan.angleDeg ?? 0)
          : rect;
        if (targetPage.redactions.some((r) => touches(finalRect, r))) return;
        if (additions.some((a) => a.pageId === targetPage.id && touches(finalRect, a.rect))) return;
        additions.push({ pageId: targetPage.id, rect: finalRect });
      };

      const words = getPageWordsInSourceSpace(targetPage, targetSrc);
      if (words.length > 0 && words[0].isWholeOcrLine) {
        for (const line of words) {
          const lineNorm = norm(line.text);
          if (
            lineNorm.includes(needle) ||
            (strippedNeedle.length >= 3 && lineNorm.includes(strippedNeedle))
          ) {
            if (
              !targetPage.redactions.some((r) => touches(line.rect, r)) &&
              !additions.some((a) => a.pageId === targetPage.id && touches(line.rect, a.rect))
            ) {
              additions.push({ pageId: targetPage.id, rect: line.rect });
            }
          }
        }
      } else if (words.length >= parts.length) {
        for (let i = 0; i <= words.length - parts.length; i++) {
          let ok = true;
          for (let k = 0; k < parts.length; k++) {
            if (!tokensMatch(words[i + k].text, parts[k])) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;

          const slice = words.slice(i, i + parts.length);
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
          if (
            !targetPage.redactions.some((r) => touches(union, r)) &&
            !additions.some((a) => a.pageId === targetPage.id && touches(union, a.rect))
          ) {
            additions.push({ pageId: targetPage.id, rect: union });
          }
          i += parts.length - 1;
        }
      }

      // Also locate matching link URIs (e.g. mailto:alice@example.com) and form field values
      for (const link of targetSrc.links?.[targetPage.sourcePageIndex] ?? []) {
        if (!link.uri) continue;
        const uriNorm = norm(link.uri);
        if (
          uriNorm.includes(needle) ||
          (strippedNeedle.length >= 3 && uriNorm.includes(strippedNeedle))
        ) {
          pushIfNew(link.rect);
        }
      }
      for (const widget of targetSrc.formWidgets?.[targetPage.sourcePageIndex] ?? []) {
        const valNorm = norm(widget.value);
        if (
          valNorm.includes(needle) ||
          (strippedNeedle.length >= 3 && valNorm.includes(strippedNeedle))
        ) {
          pushIfNew(widget.rect);
        }
      }
    }
  }
  return additions;
}

function flattenOutlineTitles(nodes: OutlineNode[]): string[] {
  return nodes.flatMap((n) => [n.title, ...flattenOutlineTitles(n.children)]);
}

/**
 * Exports a DocGroup with true unrecoverable redactions into a single PDFDocument directly:
 * - Untouched lossless PDF pages are batch-copied via copyPages() once per source (no bloat).
 * - Untouched pages keep surviving AcroForms (/DA, /DR, /CO), internal links, and nested bookmarks.
 * - Redacted pages are rasterized with opaque black boxes, whole-line OCR exclusion, and verified clean.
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
  ) => Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg"; angleDeg: number }>,
  encodeCanvasOverride?: (
    canvas: HTMLCanvasElement,
    mime: "image/png" | "image/jpeg",
    quality: number
  ) => Promise<Uint8Array>,
  finalizeOpts?: {
    stamps?: StampSpec;
    stampStartIndex?: number;
    stampTotalPages?: number;
    clean?: CleanOptions;
    smallerFile?: boolean;
    onProgress?: (label: string, done: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<{
  bytes: Uint8Array;
  check: LeakCheck;
  phrasesChecked: string[];
  finalizeReport: FinalizeReport;
}> {
  // Brand-new document: no incremental saves, XMP, PageLabels or old /Info survive.
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  let font: PDFFont | null = null;

  const phrases: Array<{ outPage: number; text: string }> = [];
  const loadedPdfs = new Map<string, PDFDocument>();
  const sourcePageMap = new Map<string, number>();
  const widgetMeta: Array<{ ref: PDFRef; sourceId: string; isMerged: boolean }> = [];
  const redactedPageIndices = new Set<number>();
  const sourceOrder: string[] = [];
  const seenSourceIds = new Set<string>();

  const distinctPdfSources = new Set(
    group.pages.map((p) => p.sourceId).filter((id) => sources[id]?.kind === "pdf")
  );
  const isMultiPdfMerge = distinctPdfSources.size > 1;

  // Pre-batch copyPages() per PDF source for all UNTOUCHED lossless PDF pages
  const groupHasEdits = groupHasFillSignEdits(group);
  const shouldFlattenForms = groupHasEdits && !group.keepFormFieldsEditable;
  const fillSignCaches: FillSignPdfCaches = { images: new Map<Uint8Array, PDFImage>() };
  const untouchedIndicesBySource = new Map<string, number[]>();
  const formValuesBySource = new Map<string, Record<string, string | boolean>>();
  for (const pageRef of group.pages) {
    const src = sources[pageRef.sourceId];
    if (!src) continue;
    if (!seenSourceIds.has(src.id)) {
      seenSourceIds.add(src.id);
      sourceOrder.push(src.id);
    }
    if (pageRef.redactions.length > 0) continue;
    if (pageRef.cleanScan && renderCleanScan) continue;
    if (src.kind !== "pdf") continue;
    const list = untouchedIndicesBySource.get(src.id) ?? [];
    list.push(pageRef.sourcePageIndex);
    untouchedIndicesBySource.set(src.id, list);
    if (pageRef.formValues) {
      const merged = formValuesBySource.get(src.id) ?? {};
      Object.assign(merged, pageRef.formValues);
      formValuesBySource.set(src.id, merged);
    }
  }

  const copiedQueues = new Map<string, ReturnType<PDFDocument["getPages"]>>();
  for (const [sourceId, indices] of untouchedIndicesBySource.entries()) {
    const src = sources[sourceId];
    if (!src) continue;
    const srcDoc = await PDFDocument.load(src.bytes.slice(), {
      password: src.password ?? (src.wasEncrypted ? "" : undefined),
      ignoreEncryption: false,
      updateMetadata: false,
    });
    const fv = formValuesBySource.get(sourceId) ?? {};
    if (Object.keys(fv).length > 0 || shouldFlattenForms) {
      await applyFormValuesToPdfDoc(srcDoc, fv, shouldFlattenForms, unicodeFontBytes);
    }
    loadedPdfs.set(sourceId, srcDoc);
    tagSourceOcgs(srcDoc, sourceId);
    copiedQueues.set(sourceId, await out.copyPages(srcDoc, indices));
  }

  const encoder = encodeCanvasOverride ?? defaultEncodeCanvas;

  for (let i = 0; i < group.pages.length; i++) {
    const pageRef = group.pages[i];
    const src = sources[pageRef.sourceId];
    if (!src) continue;
    const geom = src.pages[pageRef.sourcePageIndex];
    const outPageIdx = out.getPageCount();
    sourcePageMap.set(`${src.id}:${pageRef.sourcePageIndex}`, outPageIdx);

    if (pageRef.redactions.length > 0) {
      redactedPageIndices.add(outPageIdx);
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
      const viewBoxes = pageRef.redactions.map((b) =>
        srcToView(b, geom.box, pageRef.crop, effRot)
      );
      const isScan =
        src.kind === "image" || Boolean(src.signals?.[pageRef.sourcePageIndex]?.fullPageImage);
      const photographic = isScan && pageRef.cleanScan?.preset !== "bw";

      const dpi = safeDpiForSize(vis.width, vis.height, 300);
      const canvas = await renderPageToCanvas(pageRef, src, dpi, "#ffffff");
      const ctx = canvas.getContext?.("2d");
      if (ctx) {
        ctx.fillStyle = "#000000";
        for (const r of viewBoxes) {
          ctx.fillRect(
            Math.floor(r.x * canvas.width),
            Math.floor(r.y * canvas.height),
            Math.ceil(r.width * canvas.width) + 1,
            Math.ceil(r.height * canvas.height) + 1
          );
        }
      }

      const mime: "image/png" | "image/jpeg" = photographic ? "image/jpeg" : "image/png";
      const imgBytes = await encoder(canvas, mime, 0.9);
      const img = photographic ? await out.embedJpg(imgBytes) : await out.embedPng(imgBytes);
      const page = out.addPage([vis.width, vis.height]);
      page.drawImage(img, { x: 0, y: 0, width: vis.width, height: vis.height });
      canvas.width = 0;
      canvas.height = 0;

      for (const b of viewBoxes) {
        const coveredText = viewWords
          .filter((w) => touches(w.rect, b))
          .map((w) => w.text)
          .join(" ");
        if (norm(coveredText).length >= 3) {
          phrases.push({ outPage: outPageIdx, text: coveredText });
        }
      }

      const kept = viewWords.filter((w) => !viewBoxes.some((b) => touches(w.rect, b)));
      if (kept.length > 0) {
        font ??= await out.embedFont(unicodeFontBytes, { subset: true });
        embedInvisibleTextLayer(
          page,
          kept.map((w) => ({ text: w.text, bbox: w.rect })),
          font,
          { x: 0, y: 0, width: vis.width, height: vis.height }
        );
      }
      continue;
    }

    // Untouched Clean Scan page
    if (pageRef.cleanScan && renderCleanScan) {
      const cleaned = await renderCleanScan(pageRef, src);
      const embedded =
        cleaned.mime === "image/png"
          ? await out.embedPng(cleaned.bytes)
          : await out.embedJpg(cleaned.bytes);
      const outPage = out.addPage([geom.box.width, geom.box.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: geom.box.width,
        height: geom.box.height,
      });
      if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale) {
        font ??= await out.embedFont(unicodeFontBytes, { subset: true });
        embedInvisibleTextLayer(outPage, pageRef.ocrOverlay, font, {
          x: 0,
          y: 0,
          width: geom.box.width,
          height: geom.box.height,
        });
      } else {
        const parsed = src.liteParsePages.get(pageRef.sourcePageIndex);
        if (parsed && parsed.words.length > 0) {
          font ??= await out.embedFont(unicodeFontBytes, { subset: true });
          const angle = pageRef.cleanScan.deskew ? cleaned.angleDeg : 0;
          embedInvisibleTextLayer(
            outPage,
            parsed.words.map((w) => ({
              text: w.text,
              bbox: angle ? rotateRectAroundCenter(w.rect, angle) : w.rect,
            })),
            font,
            { x: 0, y: 0, width: geom.box.width, height: geom.box.height }
          );
        }
      }
      if (pageRef.crop) {
        const cropBox = insetsToCropBox(
          { x: 0, y: 0, width: geom.box.width, height: geom.box.height },
          pageRef.crop
        );
        outPage.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
      }
      const finalRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
      if (finalRot !== 0) outPage.setRotation(degrees(finalRot));
      await drawPageFillSignItems(
        out,
        outPage,
        pageRef,
        { ...geom, box: { x: 0, y: 0, width: geom.box.width, height: geom.box.height } },
        fillSignCaches,
        unicodeFontBytes
      );
      continue;
    }

    // Untouched image page
    if (src.kind === "image") {
      const embedded =
        src.imageMime === "image/png"
          ? await out.embedPng(src.bytes)
          : await out.embedJpg(src.bytes);
      const outPage = out.addPage([geom.box.width, geom.box.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: geom.box.width,
        height: geom.box.height,
      });
      if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale) {
        font ??= await out.embedFont(unicodeFontBytes, { subset: true });
        embedInvisibleTextLayer(outPage, pageRef.ocrOverlay, font, {
          x: 0,
          y: 0,
          width: geom.box.width,
          height: geom.box.height,
        });
      }
      if (pageRef.crop) {
        const cropBox = insetsToCropBox(geom.box, pageRef.crop);
        outPage.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
      }
      if (pageRef.rotation !== 0) outPage.setRotation(degrees(pageRef.rotation));
      await drawPageFillSignItems(out, outPage, pageRef, geom, fillSignCaches, unicodeFontBytes);
      continue;
    }

    // Untouched lossless PDF page (copied in one batch per source)
    const copied = copiedQueues.get(src.id)?.shift();
    if (!copied) continue;
    out.addPage(copied);

    if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale) {
      font ??= await out.embedFont(unicodeFontBytes, { subset: true });
      embedInvisibleTextLayer(copied, pageRef.ocrOverlay, font, geom.box);
    }

    const annots = copied.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (annots) {
      for (let j = 0; j < annots.size(); j++) {
        const raw = annots.get(j);
        if (raw instanceof PDFRef) {
          const dict = out.context.lookupMaybe(raw, PDFDict);
          if (dict?.get(PDFName.of("Subtype")) === PDFName.of("Widget")) {
            widgetMeta.push({ ref: raw, sourceId: src.id, isMerged: isMultiPdfMerge });
          }
        }
      }
    }

    if (pageRef.crop) {
      const cropBox = insetsToCropBox(geom.box, pageRef.crop);
      copied.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
    }
    const finalRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
    copied.setRotation(degrees(finalRot));
    await drawPageFillSignItems(out, copied, pageRef, geom, fillSignCaches, unicodeFontBytes);
  }

  // Rebuild AcroForms on untouched pages (with /DA, /DR, /CO & nested /Parent chains)
  if (widgetMeta.length > 0) {
    const ok = rebuildAcroFormFromWidgets(out, widgetMeta, loadedPdfs);
    if (!ok) {
      flattenWidgetAnnotations(out);
    }
  }

  // Preserve surviving internal links on untouched pages (never on redacted pages)
  rebuildInternalLinks(out, group.pages, sources, sourcePageMap, redactedPageIndices);

  // Preserve full nested bookmark tree while pruning any title matching redacted phrases
  const blockedLower = phrases.map((ph) => norm(ph.text)).filter(Boolean);
  const keptBookmarkTitles = sourceOrder.flatMap((id) =>
    flattenOutlineTitles(sources[id]?.outline ?? [])
  );
  const survivingBookmarks = keptBookmarkTitles.filter(
    (title) => !blockedLower.some((b) => norm(title).includes(b))
  );

  const combinedOutlines = sourceOrder.flatMap((sourceId) => {
    const source = sources[sourceId];
    if (!source || source.outline.length === 0) return [];
    return collectOutlineItems(source.outline, sourcePageMap, sourceId, blockedLower);
  });
  if (combinedOutlines.length > 0) {
    const outlineDict = out.context.obj({ Type: "Outlines" });
    const outlineRef = out.context.register(outlineDict);
    const built = writeOutlineBranch(out, combinedOutlines, outlineRef);
    if (built) {
      outlineDict.set(PDFName.of("First"), built.first);
      outlineDict.set(PDFName.of("Last"), built.last);
      outlineDict.set(PDFName.of("Count"), PDFNumber.of(built.count));
      out.catalog.set(PDFName.of("Outlines"), outlineRef);
    }
  }

  // Preserve off-by-default OCG layers on untouched copied pages (Checkpoint #4)
  preserveOcProperties(out);

  const finalized = await finalizeAndSavePdf(out, {
    stamps: finalizeOpts?.stamps,
    stampStartIndex: finalizeOpts?.stampStartIndex ?? 0,
    stampTotalPages: finalizeOpts?.stampTotalPages ?? out.getPageCount(),
    docInfo: { scrubAll: true }, // Redact scrub ALWAYS wins
    clean: finalizeOpts?.clean ?? {},
    smallerFile: Boolean(finalizeOpts?.smallerFile),
    unicodeFontBytes,
    onProgress: finalizeOpts?.onProgress,
    signal: finalizeOpts?.signal,
  });

  const verified = await verifyRedactedBytes(
    finalized.bytes,
    phrases,
    survivingBookmarks,
    verifyBytes,
    finalized.report.stampedTextsByPage
  );
  return { ...verified, finalizeReport: finalized.report };
}
