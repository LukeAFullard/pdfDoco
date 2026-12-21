import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { insetsToCropBox, totalRotation } from "./coords";
import type {
  LinkAnnotationInfo,
  PageRef,
  ParsedBlock,
  ParsedLitePage,
  PdfBox,
  SourceFile,
  SrcRect,
} from "../state/types";

const MAX_SNAPSHOT_DIM = 4096;

function rectOverlapRatio(inner: SrcRect, region: SrcRect): number {
  const x0 = Math.max(inner.x, region.x);
  const y0 = Math.max(inner.y, region.y);
  const x1 = Math.min(inner.x + inner.width, region.x + region.width);
  const y1 = Math.min(inner.y + inner.height, region.y + region.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  const area = Math.max(1e-6, inner.width * inner.height);
  return inter / area;
}

function insideRegion(rect: SrcRect, region: SrcRect): boolean {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const centerInside =
    cx >= region.x &&
    cx <= region.x + region.width &&
    cy >= region.y &&
    cy <= region.y + region.height;
  return centerInside || rectOverlapRatio(rect, region) >= 0.35;
}

function escapeMdPipe(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function formatBlockMarkdown(block: ParsedBlock): string | null {
  switch (block.kind) {
    case "heading": {
      const level = Math.max(1, Math.min(6, block.level ?? 2));
      return `${"#".repeat(level)} ${(block.text ?? "").trim()}`;
    }
    case "list_item": {
      const indent = "  ".repeat(Math.max(0, (block.level ?? 1) - 1));
      const marker = block.ordered ? block.marker || "1." : "-";
      return `${indent}${marker} ${(block.text ?? "").trim()}`;
    }
    case "code": {
      const lang = block.lang ?? "";
      return `\`\`\`${lang}\n${(block.lines ?? []).join("\n")}\n\`\`\``;
    }
    case "table":
    case "merged_table": {
      const header = block.header ?? block.rows?.[0] ?? [];
      const bodyRows = block.header ? block.rows ?? [] : (block.rows ?? []).slice(1);
      if (header.length === 0) return null;
      const headLine = `| ${header.map((c) => escapeMdPipe(c.text)).join(" | ")} |`;
      const sepLine = `| ${header.map(() => "---").join(" | ")} |`;
      const bodyLines = bodyRows.map(
        (row) => `| ${header.map((_, idx) => escapeMdPipe(row[idx]?.text ?? "")).join(" | ")} |`
      );
      return [headLine, sepLine, ...bodyLines].join("\n");
    }
    case "grid_fallback":
      return (block.lines ?? []).join("\n");
    case "paragraph": {
      const t = (block.text ?? "").trim();
      if (!t) return null;
      if (block.bold) return `**${t}**`;
      if (block.italic) return `*${t}*`;
      return t;
    }
    default:
      return null;
  }
}

export interface RegionTextResult {
  plainText: string;
  markdown: string;
  wordCount: number;
  isSparse: boolean;
}

/**
 * Extracts reading-order plain text and Markdown inside a canonical SrcRect region.
 * Applies overlapping external hyperlinks as Markdown `[text](uri)` when present.
 */
export function extractRegionTextAndMarkdown(
  parsedPage: ParsedLitePage | undefined,
  regionSrcRect: SrcRect,
  pageLinks: LinkAnnotationInfo[] = []
): RegionTextResult {
  if (!parsedPage) {
    return { plainText: "", markdown: "", wordCount: 0, isSparse: true };
  }

  const matchedBlocks = parsedPage.blocks.filter(
    (b) => b.rect && b.kind !== "figure" && b.kind !== "rule" && insideRegion(b.rect, regionSrcRect)
  );
  const matchedLines = parsedPage.lines.filter((l) => insideRegion(l.rect, regionSrcRect));
  const matchedWords = parsedPage.words.filter((w) => insideRegion(w.rect, regionSrcRect));

  const plainText =
    matchedLines.length > 0
      ? matchedLines.map((l) => l.text).join("\n").trim()
      : matchedWords.map((w) => w.text).join(" ").trim();

  let markdown = "";
  if (matchedBlocks.length > 0) {
    const parts = matchedBlocks
      .map(formatBlockMarkdown)
      .filter((s): s is string => Boolean(s && s.trim()));
    markdown = parts.join("\n\n").trim();
  }
  if (!markdown) {
    markdown = plainText;
  }

  // Enrich matching external link text inside the region
  const overlappingExtLinks = pageLinks.filter(
    (l) => typeof l.uri === "string" && l.uri && insideRegion(l.rect, regionSrcRect)
  );
  for (const link of overlappingExtLinks) {
    if (!link.uri) continue;
    const labelWords = parsedPage.words.filter((w) => insideRegion(w.rect, link.rect));
    const label = labelWords.map((w) => w.text).join(" ").trim();
    if (label && markdown.includes(label) && !markdown.includes(`[${label}](`)) {
      markdown = markdown.replace(label, `[${label}](${link.uri})`);
    }
  }

  const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  return {
    plainText,
    markdown,
    wordCount,
    isSparse: plainText.length < 3,
  };
}

/**
 * Renders a DPI-scaled region snapshot directly via pdf.js (supports transparent
 * background for vector diagrams/figures) or crops an image source via Canvas.
 */
export async function renderRegionSnapshotCanvas(
  pdfDoc: PDFDocumentProxy | undefined,
  source: SourceFile,
  pageRef: PageRef,
  regionSrcRect: SrcRect,
  dpi: 150 | 300,
  background: "white" | "transparent"
): Promise<{ canvas: HTMLCanvasElement; widthPx: number; heightPx: number }> {
  const geom = source.pages[pageRef.sourcePageIndex];
  const baseCrop = pageRef.crop ? insetsToCropBox(geom.box, pageRef.crop) : geom.box;
  const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);

  // Region box inside unrotated PDF source space
  const regBox: PdfBox = {
    x: geom.box.x + regionSrcRect.x * geom.box.width,
    y: geom.box.y + (1 - regionSrcRect.y - regionSrcRect.height) * geom.box.height,
    width: Math.max(1, regionSrcRect.width * geom.box.width),
    height: Math.max(1, regionSrcRect.height * geom.box.height),
  };

  // Intersect with any active crop box
  const ix0 = Math.max(baseCrop.x, regBox.x);
  const iy0 = Math.max(baseCrop.y, regBox.y);
  const ix1 = Math.min(baseCrop.x + baseCrop.width, regBox.x + regBox.width);
  const iy1 = Math.min(baseCrop.y + baseCrop.height, regBox.y + regBox.height);
  const finalBox: PdfBox = {
    x: ix0,
    y: iy0,
    width: Math.max(1, ix1 - ix0),
    height: Math.max(1, iy1 - iy0),
  };

  const canvas = document.createElement("canvas");

  if (source.kind === "image") {
    const blob = new Blob([source.bytes.buffer as ArrayBuffer], {
      type: source.imageMime ?? "image/jpeg",
    });
    const bitmap = await createImageBitmap(blob);
    const sx = Math.max(0, Math.floor(regionSrcRect.x * bitmap.width));
    const sy = Math.max(0, Math.floor(regionSrcRect.y * bitmap.height));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.ceil(regionSrcRect.width * bitmap.width)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.ceil(regionSrcRect.height * bitmap.height)));
    const scaleFactor = dpi === 300 ? 1 : 0.6;
    const w = Math.max(1, Math.min(MAX_SNAPSHOT_DIM, Math.round(sw * scaleFactor)));
    const h = Math.max(1, Math.min(MAX_SNAPSHOT_DIM, Math.round(sh * scaleFactor)));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    if (background === "white") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h);
    bitmap.close();
    return { canvas, widthPx: w, heightPx: h };
  }

  if (!pdfDoc) {
    throw new Error("PDF document is not loaded.");
  }

  const page = await pdfDoc.getPage(pageRef.sourcePageIndex + 1);
  try {
    const rotW = effRot === 90 || effRot === 270 ? finalBox.height : finalBox.width;
    const rotH = effRot === 90 || effRot === 270 ? finalBox.width : finalBox.height;
    let scale = dpi / 72;
    const maxSide = Math.max(rotW * scale, rotH * scale);
    if (maxSide > MAX_SNAPSHOT_DIM) {
      scale = MAX_SNAPSHOT_DIM / Math.max(1, rotW, rotH);
    }

    const viewBox: [number, number, number, number] = [
      finalBox.x,
      finalBox.y,
      finalBox.x + finalBox.width,
      finalBox.y + finalBox.height,
    ];
    const viewport = page.getViewport({ scale, rotation: effRot, viewBox } as Parameters<
      typeof page.getViewport
    >[0]);

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext("2d")!;
    if (background === "white") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
      background: background === "transparent" ? "rgba(0,0,0,0)" : "#ffffff",
    }).promise;

    return { canvas, widthPx: canvas.width, heightPx: canvas.height };
  } finally {
    page.cleanup();
  }
}

export function estimateSnapshotPixels(
  source: SourceFile,
  pageRef: PageRef,
  regionSrcRect: SrcRect,
  dpi: 150 | 300
): { widthPx: number; heightPx: number } {
  const geom = source.pages[pageRef.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
  const wPt = regionSrcRect.width * geom.box.width;
  const hPt = regionSrcRect.height * geom.box.height;
  const rotW = effRot === 90 || effRot === 270 ? hPt : wPt;
  const rotH = effRot === 90 || effRot === 270 ? wPt : hPt;
  let scale = dpi / 72;
  const maxSide = Math.max(rotW * scale, rotH * scale);
  if (maxSide > MAX_SNAPSHOT_DIM) {
    scale = MAX_SNAPSHOT_DIM / Math.max(1, rotW, rotH);
  }
  return {
    widthPx: Math.max(1, Math.floor(rotW * scale)),
    heightPx: Math.max(1, Math.floor(rotH * scale)),
  };
}

export async function copyTextToClipboard(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/**
 * Safari-safe ClipboardItem image/png copy using Promise-valued blob.
 * Falls back to PNG download when ClipboardItem image writes are unsupported.
 */
export async function copyCanvasAsPngToClipboard(
  canvas: HTMLCanvasElement,
  fallbackFilename = "pdfdoco-image.png"
): Promise<"copied" | "fallback-download"> {
  const pngPromise = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encode failed"))),
      "image/png"
    );
  });

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
    return "copied";
  }

  const blob = await pngPromise;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: fallbackFilename,
  });
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "fallback-download";
}

export async function downloadCanvas(
  canvas: HTMLCanvasElement,
  filename: string,
  format: "png" | "webp"
): Promise<void> {
  const mime = format === "webp" ? "image/webp" : "image/png";
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error(`Failed to encode ${format}`))),
      mime,
      format === "webp" ? 0.92 : undefined
    );
  });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadRawBytes(bytes: Uint8Array, filename: string, mime: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
