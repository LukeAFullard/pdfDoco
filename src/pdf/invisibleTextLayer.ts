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

let cachedMinimalTtf: Uint8Array | null = null;

function pad4(n: number): number {
  return (n + 3) & ~3;
}

function sfntChecksum(bytes: Uint8Array, offset = 0, length = bytes.length - offset): number {
  let sum = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  const fullWords = Math.floor(length / 4);
  for (let i = 0; i < fullWords; i++) {
    sum = (sum + view.getUint32(i * 4, false)) >>> 0;
  }
  const rem = length % 4;
  if (rem > 0) {
    let tail = 0;
    for (let i = 0; i < rem; i++) {
      tail |= bytes[offset + fullWords * 4 + i] << (24 - i * 8);
    }
    sum = (sum + (tail >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

/**
 * Generates a minimal spec-valid TrueType (SFNT) glyphless font (~500 bytes) with
 * 1 empty `.notdef` glyph (unitsPerEm = 1000, advanceWidth = 500) so PDF readers like
 * Adobe Acrobat never warn "Cannot find or create the font" (same strategy as Tesseract/OCRmyPDF).
 */
export function buildMinimalGlyphlessTtf(): Uint8Array {
  if (cachedMinimalTtf) return cachedMinimalTtf;

  // OS/2 v2 (96 bytes)
  const os2 = new Uint8Array(96);
  const os2v = new DataView(os2.buffer);
  os2v.setUint16(0, 2, false); // version
  os2v.setInt16(2, 500, false); // xAvgCharWidth
  os2v.setUint16(4, 400, false); // usWeightClass
  os2v.setUint16(6, 5, false); // usWidthClass
  os2v.setInt16(68, 800, false); // sTypoAscender
  os2v.setInt16(70, -200, false); // sTypoDescender
  os2v.setUint16(74, 800, false); // usWinAscent
  os2v.setUint16(76, 200, false); // usWinDescent
  os2v.setUint32(78, 1, false); // ulCodePageRange1 (Latin 1)
  os2v.setInt16(86, 500, false); // sxHeight
  os2v.setInt16(88, 700, false); // sCapHeight
  os2v.setUint16(92, 0x20, false); // usBreakChar

  // cmap format 4 mapping U+0020 -> GID 0, sentinel U+FFFF -> 0 (32-byte subtable, 44 bytes total)
  const cmap = new Uint8Array(4 + 8 + 32);
  const cmapv = new DataView(cmap.buffer);
  cmapv.setUint16(0, 0, false); // version
  cmapv.setUint16(2, 1, false); // numTables
  cmapv.setUint16(4, 3, false); // platformID (Windows)
  cmapv.setUint16(6, 1, false); // encodingID (Unicode BMP)
  cmapv.setUint32(8, 12, false); // subtable offset
  cmapv.setUint16(12, 4, false); // format 4
  cmapv.setUint16(14, 32, false); // length
  cmapv.setUint16(16, 0, false); // language
  cmapv.setUint16(18, 4, false); // segCountX2 (2 segments)
  cmapv.setUint16(20, 4, false); // searchRange
  cmapv.setUint16(22, 1, false); // entrySelector
  cmapv.setUint16(24, 0, false); // rangeShift
  cmapv.setUint16(26, 0x0020, false); // endCount[0]
  cmapv.setUint16(28, 0xffff, false); // endCount[1]
  cmapv.setUint16(30, 0, false); // reservedPad
  cmapv.setUint16(32, 0x0020, false); // startCount[0]
  cmapv.setUint16(34, 0xffff, false); // startCount[1]
  cmapv.setInt16(36, -0x0020, false); // idDelta[0]
  cmapv.setInt16(38, 1, false); // idDelta[1]
  cmapv.setUint16(40, 0, false); // idRangeOffset[0]
  cmapv.setUint16(42, 0, false); // idRangeOffset[1]

  // glyf: 1 empty simple glyph (12 bytes)
  const glyf = new Uint8Array(12);

  // head (54 bytes)
  const head = new Uint8Array(54);
  const headv = new DataView(head.buffer);
  headv.setUint32(0, 0x00010000, false); // majorVersion 1, minorVersion 0
  headv.setUint32(4, 0x00010000, false); // fontRevision 1.0
  headv.setUint32(8, 0, false); // checkSumAdjustment (filled below)
  headv.setUint32(12, 0x5f0f3cf5, false); // magicNumber
  headv.setUint16(16, 0x000b, false); // flags
  headv.setUint16(18, 1000, false); // unitsPerEm
  // 2026-01-01T00:00:00Z in seconds since 1904-01-01 (OpenType LONGDATETIME)
  const longDate2026 = 3849984000;
  headv.setUint32(20, 0, false); // created high
  headv.setUint32(24, longDate2026, false); // created low
  headv.setUint32(28, 0, false); // modified high
  headv.setUint32(32, longDate2026, false); // modified low
  headv.setUint16(44, 0, false); // macStyle
  headv.setUint16(46, 8, false); // lowestRecPPEM
  headv.setInt16(48, 2, false); // fontDirectionHint
  headv.setInt16(50, 0, false); // indexToLocFormat (short offsets)
  headv.setInt16(52, 0, false); // glyphDataFormat

  // hhea (36 bytes)
  const hhea = new Uint8Array(36);
  const hheav = new DataView(hhea.buffer);
  hheav.setUint32(0, 0x00010000, false);
  hheav.setInt16(4, 800, false); // ascender
  hheav.setInt16(6, -200, false); // descender
  hheav.setInt16(8, 0, false); // lineGap
  hheav.setUint16(10, 500, false); // advanceWidthMax
  hheav.setUint16(34, 1, false); // numberOfHMetrics

  // hmtx (4 bytes: 1 metric for GID 0)
  const hmtx = new Uint8Array(4);
  const hmtxv = new DataView(hmtx.buffer);
  hmtxv.setUint16(0, 500, false); // advanceWidth
  hmtxv.setInt16(2, 0, false); // lsb

  // loca (short format: offsets divided by 2 -> [0, 6] for 12-byte glyf)
  const loca = new Uint8Array(4);
  const locav = new DataView(loca.buffer);
  locav.setUint16(0, 0, false);
  locav.setUint16(2, glyf.length / 2, false);

  // maxp v1.0 (32 bytes)
  const maxp = new Uint8Array(32);
  const maxpv = new DataView(maxp.buffer);
  maxpv.setUint32(0, 0x00010000, false);
  maxpv.setUint16(4, 1, false); // numGlyphs

  // name (1 record: Family/PostScript name "PDFDocoGlyphless")
  const familyStr = "PDFDocoGlyphless";
  const nameBytes = new Uint8Array(familyStr.length * 2);
  for (let i = 0; i < familyStr.length; i++) {
    nameBytes[i * 2 + 1] = familyStr.charCodeAt(i);
  }
  const name = new Uint8Array(6 + 12 + nameBytes.length);
  const namev = new DataView(name.buffer);
  namev.setUint16(0, 0, false); // format
  namev.setUint16(2, 1, false); // count
  namev.setUint16(4, 18, false); // stringOffset
  namev.setUint16(6, 3, false); // platformID (Windows)
  namev.setUint16(8, 1, false); // encodingID (Unicode BMP)
  namev.setUint16(10, 0x0409, false); // languageID (en-US)
  namev.setUint16(12, 1, false); // nameID (Font Family)
  namev.setUint16(14, nameBytes.length, false);
  namev.setUint16(16, 0, false); // offset
  name.set(nameBytes, 18);

  // post v3.0 (32 bytes)
  const post = new Uint8Array(32);
  new DataView(post.buffer).setUint32(0, 0x00030000, false);

  // SFNT table tags MUST be sorted strictly in ascending ASCII order
  const tables: Array<[string, Uint8Array]> = [
    ["OS/2", os2],
    ["cmap", cmap],
    ["glyf", glyf],
    ["head", head],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["loca", loca],
    ["maxp", maxp],
    ["name", name],
    ["post", post],
  ];

  const headerSize = 12 + tables.length * 16;
  let totalSize = headerSize;
  const offsets: number[] = [];
  for (const [, data] of tables) {
    offsets.push(totalSize);
    totalSize += pad4(data.length);
  }

  const out = new Uint8Array(totalSize);
  const outv = new DataView(out.buffer);
  outv.setUint32(0, 0x00010000, false); // sfntVersion (TrueType)
  outv.setUint16(4, tables.length, false);
  const entrySelector = Math.floor(Math.log2(tables.length));
  const searchRange = (1 << entrySelector) * 16;
  outv.setUint16(6, searchRange, false);
  outv.setUint16(8, entrySelector, false);
  outv.setUint16(10, tables.length * 16 - searchRange, false);

  let headOffset = 0;
  for (let i = 0; i < tables.length; i++) {
    const [tag, data] = tables[i];
    const off = offsets[i];
    out.set(data, off);
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[rec + k] = tag.charCodeAt(k);
    outv.setUint32(rec + 4, sfntChecksum(out, off, pad4(data.length)), false);
    outv.setUint32(rec + 8, off, false);
    outv.setUint32(rec + 12, data.length, false);
    if (tag === "head") headOffset = off;
  }

  const fileChecksum = sfntChecksum(out, 0, out.length);
  const adjustment = (0xb1b0afba - fileChecksum) >>> 0;
  outv.setUint32(headOffset + 8, adjustment, false);

  cachedMinimalTtf = out;
  return out;
}

/**
 * Builds an Acrobat-safe Type0 Identity-H glyphless invisible font with:
 * - An embedded minimal TrueType `/FontFile2` containing empty GID 0 `.notdef`,
 * - An explicit `/CIDToGIDMap` stream mapping every CID (0..maxCid) to GID 0,
 * - A `/ToUnicode` CMap covering any Unicode script (CJK, Arabic, Devanagari, Korean, etc.).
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
  const maxCid = Math.max(1, cid - 1);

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

  const toUnicodeRef = ctx.register(ctx.flateStream(cmapText));

  // Embed real minimal TrueType font file (/FontFile2) with /Length1 = uncompressed byte length
  const ttfBytes = buildMinimalGlyphlessTtf();
  const fontFile2Ref = ctx.register(
    ctx.flateStream(ttfBytes, { Length1: PDFNumber.of(ttfBytes.byteLength) })
  );

  // Map every CID (0..maxCid) explicitly to GID 0 (.notdef) so Acrobat never fails glyph lookup
  const cidToGidBytes = new Uint8Array((maxCid + 1) * 2);
  const cidToGidRef = ctx.register(ctx.flateStream(cidToGidBytes));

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
      FontFile2: fontFile2Ref,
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
      CIDToGIDMap: cidToGidRef,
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
