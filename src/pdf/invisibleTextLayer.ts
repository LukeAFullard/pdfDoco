import {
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

function sanitizeForFont(text: string, font: PDFFont): string {
  const supported = getSupportedCodePoints(font);
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (cp === 0x0a || cp === 0x0d || cp === 0x09) {
      out += " ";
      continue;
    }
    if (supported.has(cp)) {
      out += ch;
    } else if (supported.has(0x20)) {
      // Avoid throwing on rare emojis or glyphs missing from the subsetted font
      out += " ";
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Writes invisible (3 Tr) text aligned to each line's/word's normalized box.
 * `frame` is the PDF box the normalized rects refer to:
 *   - Make Searchable (8) / Clean Scan (9): the page's SOURCE box, with rects in source space.
 *     Viewers apply CropBox and /Rotate on top, keeping the text aligned.
 *   - Easy Redact (7): the new page's full box, with rects on the visible page.
 * The caller embeds the subsetted Unicode font ONCE per document and passes it in.
 */
export function embedInvisibleTextLayer(
  page: PDFPage,
  lines: InvisibleTextLine[],
  font: PDFFont,
  frame: PdfBox
): number {
  const ops: PDFOperator[] = [];
  let fontKey: PDFName | null = null;
  let written = 0;

  for (const line of lines) {
    const safeText = sanitizeForFont(line.text, font);
    if (!safeText) continue;

    if (!fontKey) {
      fontKey = page.node.newFontDictionary(font.name, font.ref);
      ops.push(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible), beginText());
    }

    const box = srcToPdf(line.bbox, frame); // bottom-left origin, points
    const fontSize = Math.max(1, box.height * 0.85);
    const measured = Math.max(0.1, font.widthOfTextAtSize(safeText, fontSize));
    const hScalePct = Math.min(400, Math.max(25, (box.width / measured) * 100));
    const baseline = box.y + box.height * 0.15;

    ops.push(
      PDFOperator.of(PDFOperatorNames.SetFontAndSize, [fontKey, PDFNumber.of(fontSize)]),
      PDFOperator.of(PDFOperatorNames.SetTextHorizontalScaling, [PDFNumber.of(hScalePct)]),
      PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
        PDFNumber.of(1),
        PDFNumber.of(0),
        PDFNumber.of(0),
        PDFNumber.of(1),
        PDFNumber.of(box.x),
        PDFNumber.of(baseline),
      ]),
      PDFOperator.of(PDFOperatorNames.ShowText, [font.encodeText(safeText)])
    );
    written++;
  }

  if (ops.length === 0) return 0;
  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
  return written;
}
