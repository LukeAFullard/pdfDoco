import {
  PDFArray,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  TextRenderingMode,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setTextRenderingMode,
  type PDFFont,
  type PDFPage,
} from "@cantoo/pdf-lib";
import type { PdfBox, SrcRect } from "../state/types";
import { srcToPdf } from "./coords";

export interface InvisibleTextLine {
  text: string;
  bbox: SrcRect;
}

const charsetCache = new WeakMap<PDFFont, Set<number>>();

function getSupportedCodePoints(font: PDFFont): Set<number> {
  let set = charsetCache.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charsetCache.set(font, set);
  }
  return set;
}

function normalizeText(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function visualOrderForPdf(text: string): string {
  // PDF content streams place glyphs left-to-right; reversing contiguous strong-RTL runs
  // (Arabic/Hebrew) lets pdf.js bidi extraction recover logical reading order (e.g. "فاتورة").
  return text.replace(
    /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]+)*/g,
    (run) => Array.from(run).reverse().join("")
  );
}

function isFullySupported(text: string, font: PDFFont): boolean {
  const supported = getSupportedCodePoints(font);
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && !supported.has(cp)) return false;
  }
  return true;
}

function codePointToUtf16BeHex(cp: number): string {
  if (cp <= 0xffff) {
    return cp.toString(16).toUpperCase().padStart(4, "0");
  }
  // Encode astral code point as UTF-16BE surrogate pair
  const v = cp - 0x10000;
  const hi = 0xd800 + (v >> 10);
  const lo = 0xdc00 + (v & 0x3ff);
  return (
    hi.toString(16).toUpperCase().padStart(4, "0") +
    lo.toString(16).toUpperCase().padStart(4, "0")
  );
}

/**
 * Builds a minimal valid Type0 Identity-H glyphless invisible font with a /ToUnicode CMap
 * covering any Unicode script (CJK, Arabic, Devanagari, Korean, etc.) with zero bundled font weight.
 */
function createGlyphlessUnicodeFont(
  page: PDFPage,
  codePoints: number[]
): PDFName {
  const ctx = page.doc.context;
  const cidByCp = new Map<number, number>();
  const mappings: string[] = [];
  let cid = 1;
  for (const cp of codePoints) {
    if (cidByCp.has(cp) || cid > 0xffff) continue;
    cidByCp.set(cp, cid);
    const cidHex = cid.toString(16).toUpperCase().padStart(4, "0");
    mappings.push(`<${cidHex}> <${codePointToUtf16BeHex(cp)}>`);
    cid++;
  }

  // Split bfchar blocks to <= 100 entries per PDF spec
  const bfSections: string[] = [];
  for (let i = 0; i < mappings.length; i += 100) {
    const chunk = mappings.slice(i, i + 100);
    bfSections.push(`${chunk.length} beginbfchar\n${chunk.join("\n")}\nendbfchar`);
  }

  const cmapText = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    ...bfSections,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");

  const toUnicodeStream = ctx.flateStream(cmapText);
  const toUnicodeRef = ctx.register(toUnicodeStream);

  const fontDescRef = ctx.register(
    ctx.obj({
      Type: "FontDescriptor",
      FontName: "PDFDocoGlyphless",
      Flags: 4,
      FontBBox: [0, 0, 500, 1000],
      ItalicAngle: 0,
      Ascent: 800,
      Descent: -200,
      CapHeight: 700,
      StemV: 80,
    })
  );

  const descendantRef = ctx.register(
    ctx.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: "PDFDocoGlyphless",
      CIDSystemInfo: ctx.obj({
        Registry: "Adobe",
        Ordering: "Identity",
        Supplement: 0,
      }),
      FontDescriptor: fontDescRef,
      DW: 500,
      CIDToGIDMap: "Identity",
    })
  );

  const type0Ref = ctx.register(
    ctx.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "PDFDocoGlyphless",
      Encoding: "Identity-H",
      DescendantFonts: ctx.obj([descendantRef]) as PDFArray,
      ToUnicode: toUnicodeRef,
    })
  );

  return page.node.newFontDictionary("GlyphlessUnicode", type0Ref);
}

/**
 * Writes invisible (3 Tr) text aligned to each line's/word's normalized box.
 * Uses the subsetted Latin/Greek/Cyrillic TTF font when all characters fit, and
 * falls back to a tiny Type0 Identity-H glyphless font with a /ToUnicode CMap for
 * CJK, Arabic, Devanagari, Korean, or rare symbols so no OCR text is silently dropped.
 */
export function embedInvisibleTextLayer(
  page: PDFPage,
  lines: InvisibleTextLine[],
  font: PDFFont,
  frame: PdfBox
): number {
  const ops: PDFOperator[] = [];
  let latinFontKey: PDFName | null = null;
  let written = 0;

  // First pass: collect code points for any line outside the embedded TTF charset
  const fallbackCps: number[] = [];
  const fallbackSeen = new Set<number>();
  const preparedLines: Array<{ text: string; bbox: SrcRect; useFallback: boolean }> = [];

  for (const line of lines) {
    const text = normalizeText(line.text);
    if (!text) continue;
    const useFallback = !isFullySupported(text, font);
    if (useFallback) {
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        if (cp !== undefined && !fallbackSeen.has(cp)) {
          fallbackSeen.add(cp);
          fallbackCps.push(cp);
        }
      }
    }
    preparedLines.push({ text, bbox: line.bbox, useFallback });
  }

  if (preparedLines.length === 0) return 0;

  let glyphlessKey: PDFName | null = null;
  const cidByCp = new Map<number, number>();
  if (fallbackCps.length > 0) {
    glyphlessKey = createGlyphlessUnicodeFont(page, fallbackCps);
    let cid = 1;
    for (const cp of fallbackCps) {
      if (cid > 0xffff) break;
      cidByCp.set(cp, cid++);
    }
  }

  ops.push(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible), beginText());

  for (const line of preparedLines) {
    const box = srcToPdf(line.bbox, frame); // bottom-left origin, points
    const fontSize = Math.max(1, box.height * 0.85);
    const baseline = box.y + box.height * 0.15;

    if (!line.useFallback) {
      if (!latinFontKey) {
        latinFontKey = page.node.newFontDictionary(font.name, font.ref);
      }
      const measured = Math.max(0.1, font.widthOfTextAtSize(line.text, fontSize));
      const hScalePct = Math.min(400, Math.max(25, (box.width / measured) * 100));
      ops.push(
        PDFOperator.of(PDFOperatorNames.SetFontAndSize, [latinFontKey, PDFNumber.of(fontSize)]),
        PDFOperator.of(PDFOperatorNames.SetTextHorizontalScaling, [PDFNumber.of(hScalePct)]),
        PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
          PDFNumber.of(1),
          PDFNumber.of(0),
          PDFNumber.of(0),
          PDFNumber.of(1),
          PDFNumber.of(box.x),
          PDFNumber.of(baseline),
        ]),
        PDFOperator.of(PDFOperatorNames.ShowText, [font.encodeText(line.text)])
      );
      written++;
    } else if (glyphlessKey) {
      let hex = "";
      let count = 0;
      for (const ch of visualOrderForPdf(line.text)) {
        const cp = ch.codePointAt(0);
        const cid = cp !== undefined ? cidByCp.get(cp) : undefined;
        if (cid !== undefined) {
          hex += cid.toString(16).toUpperCase().padStart(4, "0");
          count++;
        }
      }
      if (!hex) continue;
      // /DW is 500 (0.5 em per glyph)
      const measured = Math.max(0.1, count * fontSize * 0.5);
      const hScalePct = Math.min(400, Math.max(25, (box.width / measured) * 100));
      ops.push(
        PDFOperator.of(PDFOperatorNames.SetFontAndSize, [glyphlessKey, PDFNumber.of(fontSize)]),
        PDFOperator.of(PDFOperatorNames.SetTextHorizontalScaling, [PDFNumber.of(hScalePct)]),
        PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
          PDFNumber.of(1),
          PDFNumber.of(0),
          PDFNumber.of(0),
          PDFNumber.of(1),
          PDFNumber.of(box.x),
          PDFNumber.of(baseline),
        ]),
        PDFOperator.of(PDFOperatorNames.ShowText, [PDFHexString.of(hex)])
      );
      written++;
    }
  }

  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
  return written;
}
