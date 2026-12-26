import { strToU8, zipSync } from "fflate";
import { srcToView, totalRotation, visiblePageSize } from "../pdf/coords";
import { rotateRectAroundCenter } from "../pdf/cleanScan";
import { collectOutlineItems } from "../pdf/exportPdf";
import { getPageWordsInSourceSpace } from "../pdf/exportRedacted";
import type { DocGroup, PageRef, SourceFile } from "../state/types";
import {
  buildFlipbookCss,
  buildFlipbookJs,
  createFlipbookIndexHtml,
  isSafeExternalUrl,
  type FlipbookLinkOverlay,
  type FlipbookPageAsset,
  type FlipbookTextSpan,
  type FlipbookTocItem,
} from "./playerTemplate";
import type { SrcRect } from "../state/types";

export { isSafeExternalUrl };
export type { FlipbookTocItem };

function rectsTouch(a: SrcRect, b: SrcRect, pad = 0.002): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width > b.x - pad &&
    a.y < b.y + b.height + pad &&
    a.y + a.height > b.y - pad
  );
}

export type FlipbookQuality = "small" | "balanced" | "sharp";

export const FLIPBOOK_QUALITY_PRESETS: Record<
  FlipbookQuality,
  { label: string; targetWidth: number; webpQuality: number; estBytesPerPage: number }
> = {
  small: { label: "Small (Web)", targetWidth: 1000, webpQuality: 0.72, estBytesPerPage: 75_000 },
  balanced: { label: "Balanced", targetWidth: 1400, webpQuality: 0.82, estBytesPerPage: 135_000 },
  sharp: { label: "Sharp", targetWidth: 2000, webpQuality: 0.9, estBytesPerPage: 260_000 },
};

export const SINGLE_HTML_SOFT_LIMIT_BYTES = 25 * 1024 * 1024;

export function isColorDark(hex: string): boolean {
  const m = hex.replace("#", "");
  if (m.length !== 6) return false;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 130;
}

export function slugifyFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "flipbook"
  );
}

export function estimateFlipbookBytes(
  pageCount: number,
  quality: FlipbookQuality,
  singleFile: boolean,
  pdfBytesLength = 0
): { bytes: number; exceedsSingleHtmlSoftLimit: boolean } {
  const preset = FLIPBOOK_QUALITY_PRESETS[quality];
  const playerOverhead = 60_000;
  const rawPages = pageCount * preset.estBytesPerPage;
  const mult = singleFile ? 1.34 : 1.02;
  const bytes = Math.round(playerOverhead + (rawPages + pdfBytesLength) * mult);
  return {
    bytes,
    exceedsSingleHtmlSoftLimit: singleFile && bytes > SINGLE_HTML_SOFT_LIMIT_BYTES,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface PreparedFlipbookPage {
  page: PageRef;
  pageNumber: number; // 1-based
  aspectRatio: number;
  links: FlipbookLinkOverlay[];
  textSpans: FlipbookTextSpan[];
}

/**
 * Projects links (remapping internal GoTo destinations to surviving DocGroup pages,
 * dropping unsafe schemes and links under redactions) and unredacted text spans into
 * visible page space.
 */
export function prepareFlipbookPages(
  group: DocGroup,
  sources: Record<string, SourceFile>
): PreparedFlipbookPage[] {
  const pageMap = new Map<string, number>(); // `${sourceId}:${sourcePageIndex}` -> 1-based page number
  group.pages.forEach((p, idx) => {
    pageMap.set(`${p.sourceId}:${p.sourcePageIndex}`, idx + 1);
  });

  return group.pages.map((pageRef, idx) => {
    const src = sources[pageRef.sourceId];
    const geom = src.pages[pageRef.sourcePageIndex];
    const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
    const vis = visiblePageSize(geom.box, pageRef.crop, effRot);
    const aspectRatio = vis.width / Math.max(1, vis.height);
    const viewRedactions = pageRef.redactions.map((b) =>
      srcToView(b, geom.box, pageRef.crop, effRot)
    );
    const isRedacted = (vr: SrcRect) => viewRedactions.some((rb) => rectsTouch(vr, rb));

    const rawLinks = src.links?.[pageRef.sourcePageIndex] ?? [];
    const links: FlipbookLinkOverlay[] = [];
    for (const l of rawLinks) {
      const vr = srcToView(l.rect, geom.box, pageRef.crop, effRot);
      if (vr.x + vr.width <= 0 || vr.x >= 1 || vr.y + vr.height <= 0 || vr.y >= 1) continue;
      if (isRedacted(vr)) continue;
      if (l.uri) {
        if (!isSafeExternalUrl(l.uri)) continue;
        links.push({
          xPct: vr.x * 100,
          yPct: vr.y * 100,
          wPct: vr.width * 100,
          hPct: vr.height * 100,
          href: l.uri.trim(),
        });
      } else if (l.destPageIndex !== undefined) {
        const mapped = pageMap.get(`${src.id}:${l.destPageIndex}`);
        if (mapped !== undefined) {
          links.push({
            xPct: vr.x * 100,
            yPct: vr.y * 100,
            wPct: vr.width * 100,
            hPct: vr.height * 100,
            targetPage: mapped,
          });
        }
      }
    }

    const angle = pageRef.cleanScan?.deskew ? (pageRef.cleanScan.angleDeg ?? 0) : 0;
    const textSpans: FlipbookTextSpan[] = [];
    if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale) {
      for (const line of pageRef.ocrOverlay) {
        const vr = srcToView(line.bbox, geom.box, pageRef.crop, effRot);
        if (vr.x + vr.width <= 0 || vr.x >= 1 || vr.y + vr.height <= 0 || vr.y >= 1) continue;
        if (isRedacted(vr)) continue;
        textSpans.push({
          text: line.text,
          xPct: vr.x * 100,
          yPct: vr.y * 100,
          wPct: vr.width * 100,
          hPct: vr.height * 100,
        });
      }
    } else if (!pageRef.ocrStale) {
      const parsed = src.liteParsePages.get(pageRef.sourcePageIndex);
      if (parsed) {
        for (const w of parsed.words) {
          const baseRect = angle ? rotateRectAroundCenter(w.rect, angle) : w.rect;
          const vr = srcToView(baseRect, geom.box, pageRef.crop, effRot);
          if (vr.x + vr.width <= 0 || vr.x >= 1 || vr.y + vr.height <= 0 || vr.y >= 1) continue;
          if (isRedacted(vr)) continue;
          textSpans.push({
            text: w.text,
            xPct: vr.x * 100,
            yPct: vr.y * 100,
            wPct: vr.width * 100,
            hPct: vr.height * 100,
          });
        }
      }
    }

    return {
      page: pageRef,
      pageNumber: idx + 1,
      aspectRatio,
      links,
      textSpans,
    };
  });
}

/**
 * The text under each redaction box, so bookmarks that name redacted content can be left
 * out. Returns null when a redacted page has no text to check against (not parsed yet).
 */
function redactedPhrases(group: DocGroup, sources: Record<string, SourceFile>): string[] | null {
  const phrases: string[] = [];
  for (const pageRef of group.pages) {
    if (pageRef.redactions.length === 0) continue;
    const src = sources[pageRef.sourceId];
    if (!src) continue;
    const words = getPageWordsInSourceSpace(pageRef, src);
    if (words.length === 0) return null;
    for (const box of pageRef.redactions) {
      const covered = words
        .filter((w) => rectsTouch(w.rect, box))
        .map((w) => w.text)
        .join(" ")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (covered.length >= 3) phrases.push(covered);
    }
  }
  return phrases;
}

/**
 * The Contents panel: each source PDF's bookmarks, pointed at pages that survive in the
 * document (first occurrence wins when a page appears twice). Bookmarks whose title contains
 * redacted text are left out; if a redacted page's text can't be checked, there are no
 * contents at all rather than a list that might name what was redacted.
 */
export function buildFlipbookContents(
  group: DocGroup,
  sources: Record<string, SourceFile>
): FlipbookTocItem[] {
  const blocked = redactedPhrases(group, sources);
  if (blocked === null) return [];
  const pageMap = new Map<string, number>();
  group.pages.forEach((p, idx) => {
    const key = `${p.sourceId}:${p.sourcePageIndex}`;
    if (!pageMap.has(key)) pageMap.set(key, idx);
  });
  type Collected = ReturnType<typeof collectOutlineItems>;
  const convert = (items: Collected): FlipbookTocItem[] =>
    items.map((it) => ({
      title: it.title.trim() || "Untitled",
      page: it.targetPageIndex + 1,
      children: convert(it.children),
    }));
  const sourceOrder = [...new Set(group.pages.map((p) => p.sourceId))];
  return sourceOrder.flatMap((id) => {
    const src = sources[id];
    if (!src || !src.outline || src.outline.length === 0) return [];
    return convert(collectOutlineItems(src.outline, pageMap, id, blocked));
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function buildIframeSnippet(hostingUrl?: string): string {
  const base = hostingUrl?.trim().replace(/\/+$/, "") || "https://example.com/flipbook";
  return `<iframe src="${base}/" title="Flipbook" width="100%" height="640" style="border:0;" allowfullscreen loading="lazy"></iframe>`;
}

export interface BuildFlipbookOptions {
  group: DocGroup;
  sources: Record<string, SourceFile>;
  title: string;
  bgColor: string;
  quality: FlipbookQuality;
  includeSearchText: boolean;
  includeDownloadPdf: boolean;
  singleFile: boolean;
  hostingUrl?: string;
  /** Renders each page to WebP (or JPEG fallback) bytes reflecting Clean Scan, crop, rotate & redactions. */
  renderPageImage: (
    page: PageRef,
    source: SourceFile,
    targetWidth: number,
    webpQuality: number
  ) => Promise<{ bytes: Uint8Array; mime: "image/webp" | "image/jpeg" }>;
  /** Produces the current edited / redacted PDF bytes (never raw source bytes). */
  buildDownloadPdfBytes?: () => Promise<Uint8Array>;
  onProgress?: (current: number, total: number) => void;
}

export interface FlipbookBundleResult {
  bytes: Uint8Array;
  filename: string;
  mime: "application/zip" | "text/html";
}

export async function buildFlipbookBundle(
  options: BuildFlipbookOptions
): Promise<FlipbookBundleResult> {
  const preset = FLIPBOOK_QUALITY_PRESETS[options.quality];
  const prepared = prepareFlipbookPages(options.group, options.sources);
  const slug = slugifyFilename(options.title || options.group.name);
  const isDark = isColorDark(options.bgColor);

  const pageAssets: FlipbookPageAsset[] = [];
  const files: Record<string, Uint8Array> = {};
  let firstExt = "webp";

  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    options.onProgress?.(i + 1, prepared.length);
    const src = options.sources[p.page.sourceId];
    const img = await options.renderPageImage(p.page, src, preset.targetWidth, preset.webpQuality);
    const ext = img.mime === "image/webp" ? "webp" : "jpg";
    if (i === 0) firstExt = ext;
    const relPath = `pages/page-${String(p.pageNumber).padStart(3, "0")}.${ext}`;

    if (options.singleFile) {
      pageAssets.push({
        pageNumber: p.pageNumber,
        aspectRatio: p.aspectRatio,
        src: `data:${img.mime};base64,${uint8ToBase64(img.bytes)}`,
        links: p.links,
        textSpans: p.textSpans,
      });
    } else {
      files[relPath] = img.bytes;
      pageAssets.push({
        pageNumber: p.pageNumber,
        aspectRatio: p.aspectRatio,
        src: relPath,
        links: p.links,
        textSpans: p.textSpans,
      });
    }
  }

  let pdfHref: string | undefined;
  const hasRedactions = options.group.pages.some((p) => p.redactions.length > 0);
  const pdfDownloadName = hasRedactions ? `${slug}-redacted.pdf` : `${slug}.pdf`;
  if (options.includeDownloadPdf && options.buildDownloadPdfBytes) {
    const pdfBytes = await options.buildDownloadPdfBytes();
    if (options.singleFile) {
      pdfHref = `data:application/pdf;base64,${uint8ToBase64(pdfBytes)}`;
    } else {
      files[pdfDownloadName] = pdfBytes;
      pdfHref = `./${pdfDownloadName}`;
    }
  }

  const indexHtml = createFlipbookIndexHtml({
    title: options.title,
    bgColor: options.bgColor,
    isDark,
    pages: pageAssets,
    includeSearchText: options.includeSearchText,
    includeDownloadPdf: options.includeDownloadPdf,
    pdfHref,
    pdfDownloadName,
    hostingUrl: options.hostingUrl,
    inlineAssets: options.singleFile,
    ogCoverPath: `pages/page-001.${firstExt}`,
    contents: buildFlipbookContents(options.group, options.sources),
  });

  if (options.singleFile) {
    return {
      bytes: new TextEncoder().encode(indexHtml),
      filename: `${slug}-flipbook.html`,
      mime: "text/html",
    };
  }

  files["index.html"] = strToU8(indexHtml);
  files["player.css"] = strToU8(buildFlipbookCss(options.bgColor, isDark));
  files["player.js"] = strToU8(buildFlipbookJs());
  files["README.txt"] = strToU8(
    [
      `${options.title} — Self-hosted flipbook exported by pdfDoco`,
      "",
      "Upload this entire folder to any static host (GitHub Pages, Cloudflare Pages, Netlify, S3, or web hosting).",
      "",
      "Embed snippet:",
      buildIframeSnippet(options.hostingUrl),
      "",
    ].join("\n")
  );

  return {
    bytes: zipSync(files, { level: 0 }),
    filename: `${slug}-flipbook.zip`,
    mime: "application/zip",
  };
}
