import {
  PDFHexString,
  PDFName,
  PDFNumber,
  StandardFonts,
  degrees,
  rgb,
  type PDFDocument,
  type PDFFont,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import type { DocGroup, PdfBox, Rotation, SourceFile, SrcRect, StampSpec } from "../state/types";
import { srcToView, totalRotation, visiblePageSize } from "./coords";
import { detectRunningBands, type BandLine } from "./headerFooter";
import type { FinalizeOptions, FinalizeReport } from "./finalizeExport";

export function defaultStampSpec(mode: StampSpec["mode"] = "pageNumbers"): StampSpec {
  return {
    enabled: false,
    mode,
    position: mode === "bates" ? "bottom-right" : "bottom-center",
    format: "page-n-of-total",
    startAt: 1,
    skipFirstPage: false,
    countSkipped: true,
    batesPrefix: "DOC",
    batesStart: 1,
    batesDigits: 6,
    batesSuffix: "",
    legend: "",
    fontSizePt: mode === "bates" ? 9 : 10,
    marginPt: 24,
    whiteBacking: mode === "bates",
    setPageLabels: true,
  };
}

/**
 * Formats a stamp label for a 0-based page index inside the current numbering sequence.
 * Returns `null` when skipped (e.g., cover page with `skipFirstPage`).
 */
export function formatStampText(
  spec: StampSpec,
  localPageIndex: number,
  totalPages: number,
  globalStartIndex = 0
): string | null {
  if (spec.mode === "pageNumbers") {
    if (spec.skipFirstPage && localPageIndex === 0) return null;
    const effectiveOffset = spec.skipFirstPage && !spec.countSkipped ? -1 : 0;
    const n = spec.startAt + localPageIndex + effectiveOffset;
    const total = spec.startAt + Math.max(0, totalPages - 1) + effectiveOffset;
    switch (spec.format) {
      case "n":
        return `${n}`;
      case "page-n":
        return `Page ${n}`;
      case "page-n-of-total":
        return `Page ${n} of ${total}`;
      case "n-slash-total":
        return `${n} / ${total}`;
    }
  }

  const num = spec.batesStart + globalStartIndex + localPageIndex;
  const digits = Math.max(1, Math.min(12, Math.round(spec.batesDigits || 6)));
  const padded = String(num).padStart(digits, "0");
  return `${spec.batesPrefix}${padded}${spec.batesSuffix}`;
}

export function formatBatesNumber(spec: StampSpec, index: number): string {
  const digits = Math.max(1, Math.min(12, Math.round(spec.batesDigits || 6)));
  return `${spec.batesPrefix}${String(spec.batesStart + index).padStart(digits, "0")}${spec.batesSuffix}`;
}

/** Returns the opposite bottom corner for an optional Bates legend (e.g. "CONFIDENTIAL"). */
export function oppositeLegendPosition(pos: StampSpec["position"]): StampSpec["position"] {
  if (pos.endsWith("left")) return "bottom-right";
  return "bottom-left";
}

/**
 * Visible top-left-origin point (points) → PDF user space,
 * for a page with CropBox `c` and `/Rotate` `rot` (clockwise).
 */
export function visibleToPdfPoint(
  u: number,
  v: number,
  c: PdfBox,
  rot: Rotation
): { x: number; y: number } {
  switch (rot) {
    case 0:
      return { x: c.x + u, y: c.y + c.height - v };
    case 90:
      return { x: c.x + v, y: c.y + u };
    case 180:
      return { x: c.x + c.width - u, y: c.y + v };
    case 270:
      return { x: c.x + c.width - v, y: c.y + c.height - u };
  }
}

export function isWinAnsiEncodable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code >= 0x20 && code <= 0x7e) continue;
    if (code >= 0xa0 && code <= 0xff) continue;
    return false;
  }
  return true;
}

export function drawStamp(
  page: PDFPage,
  text: string,
  font: PDFFont,
  spec: StampSpec,
  slot: StampSpec["position"]
): void {
  const c = page.getCropBox();
  const rot = (((Math.round(page.getRotation().angle) % 360) + 360) % 360) as Rotation;
  const visW = rot % 180 === 0 ? c.width : c.height;
  const visH = rot % 180 === 0 ? c.height : c.width;
  const size = Math.max(5, spec.fontSizePt || 10);
  const textW = font.widthOfTextAtSize(text, size);
  const [vert, horiz] = slot.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const u =
    horiz === "left"
      ? spec.marginPt
      : horiz === "right"
        ? visW - spec.marginPt - textW
        : (visW - textW) / 2;
  const v = vert === "top" ? spec.marginPt + size : visH - spec.marginPt;
  const p = visibleToPdfPoint(u, v, c, rot);

  if (spec.whiteBacking) {
    const pad = 2;
    const b = visibleToPdfPoint(u - pad, v + pad + size * 0.25, c, rot);
    page.drawRectangle({
      x: b.x,
      y: b.y,
      width: textW + 2 * pad,
      height: size * 1.2 + pad,
      rotate: degrees(rot),
      color: rgb(1, 1, 1),
    });
  }

  page.drawText(text, {
    x: p.x,
    y: p.y,
    size,
    font,
    color: rgb(0, 0, 0),
    rotate: degrees(rot),
  });
}

export function writePageNumberLabels(doc: PDFDocument, startAt: number, skipFirst: boolean): void {
  const nums: PDFObject[] = [];
  if (skipFirst) {
    nums.push(PDFNumber.of(0), doc.context.obj({ P: PDFHexString.fromText("Cover") }));
    nums.push(
      PDFNumber.of(1),
      doc.context.obj({ S: PDFName.of("D"), St: PDFNumber.of(Math.max(1, startAt)) })
    );
  } else {
    nums.push(
      PDFNumber.of(0),
      doc.context.obj({ S: PDFName.of("D"), St: PDFNumber.of(Math.max(1, startAt)) })
    );
  }
  doc.catalog.set(PDFName.of("PageLabels"), doc.context.obj({ Nums: doc.context.obj(nums) }));
}

export function writeBatesPageLabels(doc: PDFDocument, labels: string[]): void {
  const nums: PDFObject[] = [];
  labels.forEach((label, i) => {
    nums.push(PDFNumber.of(i), doc.context.obj({ P: PDFHexString.fromText(label) }));
  });
  doc.catalog.set(PDFName.of("PageLabels"), doc.context.obj({ Nums: doc.context.obj(nums) }));
}

async function ensureStampFont(
  outDoc: PDFDocument,
  sampleText: string,
  unicodeFontBytes?: Uint8Array
): Promise<PDFFont> {
  if (!isWinAnsiEncodable(sampleText) && unicodeFontBytes) {
    outDoc.registerFontkit(fontkit);
    return outDoc.embedFont(unicodeFontBytes, { subset: true });
  }
  return outDoc.embedFont(StandardFonts.Helvetica);
}

export async function applyStamps(
  outDoc: PDFDocument,
  opts: FinalizeOptions,
  report: FinalizeReport
): Promise<number> {
  const spec = opts.stamps;
  if (!spec || !spec.enabled) return 0;

  const pages = outDoc.getPages();
  if (pages.length === 0) return 0;

  const totalPages = opts.stampTotalPages ?? pages.length;
  const startIdx = opts.stampStartIndex ?? 0;

  const labels: Array<string | null> = [];
  const legendText = spec.mode === "bates" ? spec.legend.trim() : "";

  for (let i = 0; i < pages.length; i++) {
    labels.push(formatStampText(spec, i, totalPages, startIdx));
  }

  const allSample = [...labels.filter((l): l is string => l !== null), legendText].join(" ");
  const font = await ensureStampFont(outDoc, allSample, opts.unicodeFontBytes);
  const legendPos = oppositeLegendPosition(spec.position);

  let stamped = 0;
  const batesLabels: string[] = [];
  const stampedTextsByPage: string[][] = [];

  for (let i = 0; i < pages.length; i++) {
    const pageTexts: string[] = [];
    const label = labels[i];
    if (label) {
      drawStamp(pages[i], label, font, spec, spec.position);
      pageTexts.push(label);
      stamped++;
      if (spec.mode === "bates") batesLabels.push(label);
    }
    if (legendText) {
      drawStamp(pages[i], legendText, font, spec, legendPos);
      pageTexts.push(legendText);
    }
    stampedTextsByPage.push(pageTexts);
  }
  report.stampedTextsByPage = stampedTextsByPage;

  if (spec.mode === "bates" && batesLabels.length > 0) {
    report.batesRange = {
      first: batesLabels[0],
      last: batesLabels[batesLabels.length - 1],
    };
  }

  if (spec.setPageLabels) {
    if (spec.mode === "pageNumbers") {
      const firstNum = spec.skipFirstPage && spec.countSkipped ? spec.startAt + 1 : spec.startAt;
      writePageNumberLabels(outDoc, firstNum, spec.skipFirstPage && pages.length > 1);
    } else if (batesLabels.length === pages.length) {
      writeBatesPageLabels(outDoc, batesLabels);
    }
  }

  return stamped;
}

export interface BatesIndexEntry {
  file: string;
  first: string;
  last: string;
  pages: number;
}

function csvEscape(v: string): string {
  if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function buildBatesIndexCsv(entries: BatesIndexEntry[]): string {
  const lines = ["file,first,last,pages"];
  for (const e of entries) {
    lines.push([csvEscape(e.file), csvEscape(e.first), csvEscape(e.last), String(e.pages)].join(","));
  }
  return lines.join("\n") + "\n";
}

function rectsOverlap(a: SrcRect, b: SrcRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Estimates whether a stamp overlaps existing text using ONLY already-parsed words
 * or fresh OCR overlays (never triggers LiteParse!).
 */
export function detectStampOverlaps(
  groups: DocGroup[],
  sources: Record<string, SourceFile>,
  spec: StampSpec
): Array<{ groupId: string; groupName: string; pageNumber: number }> {
  if (!spec.enabled) return [];
  const overlaps: Array<{ groupId: string; groupName: string; pageNumber: number }> = [];

  for (const group of groups) {
    // Also check running bands across pages that already have LiteParse lines
    const bandPages: BandLine[][] = group.pages.map((p) => {
      const src = sources[p.sourceId];
      const parsed = src?.liteParsePages.get(p.sourcePageIndex);
      if (!parsed) return [];
      return parsed.lines.map((l) => ({ text: l.text, rect: l.rect }));
    });
    const bandSets = bandPages.length >= 3 ? detectRunningBands(bandPages) : [];

    for (let i = 0; i < group.pages.length; i++) {
      const pageRef = group.pages[i];
      if (spec.skipFirstPage && spec.mode === "pageNumbers" && i === 0) continue;
      const src = sources[pageRef.sourceId];
      const geom = src?.pages[pageRef.sourcePageIndex];
      if (!src || !geom) continue;

      const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
      const vis = visiblePageSize(geom.box, pageRef.crop, effRot);
      const sample = formatStampText(spec, i, group.pages.length, 0) ?? "000001";
      const approxTextW = sample.length * spec.fontSizePt * 0.55;
      const [vert, horiz] = spec.position.split("-") as [
        "top" | "bottom",
        "left" | "center" | "right",
      ];
      const u =
        horiz === "left"
          ? spec.marginPt
          : horiz === "right"
            ? vis.width - spec.marginPt - approxTextW
            : (vis.width - approxTextW) / 2;
      const vTop = vert === "top" ? spec.marginPt : vis.height - spec.marginPt - spec.fontSizePt;
      const stampRect: SrcRect = {
        x: Math.max(0, u / vis.width),
        y: Math.max(0, vTop / vis.height),
        width: Math.min(1, approxTextW / vis.width),
        height: Math.min(1, (spec.fontSizePt * 1.2) / vis.height),
      };

      const words: SrcRect[] = [];
      if (pageRef.ocrOverlay && !pageRef.ocrStale && pageRef.ocrOverlay.length > 0) {
        for (const line of pageRef.ocrOverlay) {
          words.push(srcToView(line.bbox, geom.box, pageRef.crop, effRot));
        }
      } else {
        const parsed = src.liteParsePages.get(pageRef.sourcePageIndex);
        if (parsed) {
          for (const w of parsed.words) {
            words.push(srcToView(w.rect, geom.box, pageRef.crop, effRot));
          }
          // Check flagged running header/footer bands explicitly as well
          const bands = bandSets[i];
          if (bands) {
            for (const lineIdx of bands) {
              const ln = parsed.lines[lineIdx];
              if (ln) words.push(srcToView(ln.rect, geom.box, pageRef.crop, effRot));
            }
          }
        }
      }

      if (words.some((wr) => rectsOverlap(wr, stampRect))) {
        overlaps.push({ groupId: group.id, groupName: group.name, pageNumber: i + 1 });
      }
    }
  }

  return overlaps;
}
