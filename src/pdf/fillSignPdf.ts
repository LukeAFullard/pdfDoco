import {
  LineCapStyle,
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import { srcToView, totalRotation } from "./coords";
import { isWinAnsiEncodable, visibleToPdfPoint } from "./stamps";
import { hexToRgbBytes } from "./signatureImage";
import type { DocGroup, InkColor, PageRef, Rotation, SourcePageGeom } from "../state/types";

export function pagesHaveFillSignEdits(pages: PageRef[]): boolean {
  return pages.some(
    (p) =>
      (p.fillItems?.length ?? 0) > 0 ||
      Boolean(p.formValues && Object.keys(p.formValues).length > 0)
  );
}

export function groupHasFillSignEdits(group: DocGroup): boolean {
  return pagesHaveFillSignEdits(group.pages);
}

function inkRgb(color: InkColor) {
  const [r, g, b] = hexToRgbBytes(color);
  return rgb(r / 255, g / 255, b / 255);
}

/** Fallback widget stripper when form.flatten() throws on a malformed third-party widget. */
function stripWidgetsFallback(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = doc.context.lookupMaybe(annots.get(i), PDFDict);
      if (dict?.get(PDFName.of("Subtype")) === PDFName.of("Widget")) {
        annots.remove(i);
      }
    }
  }
  doc.catalog.delete(PDFName.of("AcroForm"));
}

/**
 * Applies user-entered AcroForm field values to a source PDFDocument and optionally flattens
 * the form before copyPages(). Returns true when the form was flattened.
 */
export async function applyFormValuesToPdfDoc(
  srcDoc: PDFDocument,
  formValues: Record<string, string | boolean>,
  shouldFlatten: boolean,
  unicodeFontBytes?: Uint8Array
): Promise<boolean> {
  const hasEdits = Object.keys(formValues).length > 0;
  if (!hasEdits && !shouldFlatten) return false;

  const acro = srcDoc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!acro) return false;

  let form;
  try {
    form = srcDoc.getForm();
  } catch {
    return false;
  }

  const fields = form.getFields();
  if (fields.length === 0) return false;

  let helvFont: PDFFont | undefined;
  let unicodeFont: PDFFont | undefined;

  const getFont = async (text: string): Promise<PDFFont> => {
    if (!isWinAnsiEncodable(text) && unicodeFontBytes) {
      if (!unicodeFont) {
        srcDoc.registerFontkit(fontkit);
        unicodeFont = await srcDoc.embedFont(unicodeFontBytes, { subset: true });
      }
      return unicodeFont;
    }
    if (!helvFont) {
      helvFont = await srcDoc.embedFont(StandardFonts.Helvetica);
    }
    return helvFont;
  };

  if (hasEdits) {
    for (const field of fields) {
      const name = field.getName();
      if (!(name in formValues)) continue;
      const val = formValues[name];
      try {
        if (field instanceof PDFTextField) {
          const text = String(val ?? "");
          field.setText(text);
          const font = await getFont(text);
          field.updateAppearances(font);
        } else if (field instanceof PDFCheckBox) {
          if (val === true) field.check();
          else field.uncheck();
        } else if (field instanceof PDFRadioGroup) {
          const strVal = String(val ?? "");
          if (strVal) field.select(strVal);
          else field.clear();
        } else if (field instanceof PDFDropdown) {
          const strVal = String(val ?? "");
          if (strVal) {
            field.select(strVal);
            const font = await getFont(strVal);
            field.updateAppearances(font);
          } else {
            field.clear();
          }
        } else if (field instanceof PDFOptionList) {
          const strVal = String(val ?? "");
          if (strVal) {
            field.select(strVal);
            const font = await getFont(strVal);
            field.updateAppearances(font);
          } else {
            field.clear();
          }
        }
      } catch {
        // Ignore individual malformed/read-only field update failures so export still succeeds.
      }
    }
  }

  if (!shouldFlatten) return false;

  try {
    // Ensure non-WinAnsi edits keep valid appearances before flattening.
    if (unicodeFont) {
      form.updateFieldAppearances(unicodeFont);
    }
    form.flatten();
    return true;
  } catch {
    try {
      stripWidgetsFallback(srcDoc);
      return true;
    } catch {
      return false;
    }
  }
}

export interface FillSignPdfCaches {
  helv?: PDFFont;
  unicode?: PDFFont;
  images: Map<Uint8Array, PDFImage>;
}

/**
 * Draws a page's placed Fill & Sign items directly onto `outPage` in visible coordinates
 * using CropBox + /Rotate so items appear upright on every rotation (0/90/180/270),
 * CropBox, and non-zero MediaBox.
 */
export async function drawPageFillSignItems(
  outDoc: PDFDocument,
  outPage: PDFPage,
  pageRef: PageRef,
  geom: SourcePageGeom,
  caches: FillSignPdfCaches,
  unicodeFontBytes?: Uint8Array
): Promise<void> {
  const items = pageRef.fillItems;
  if (!items || items.length === 0) return;

  const cropBox = outPage.getCropBox();
  const pageRot = (((Math.round(outPage.getRotation().angle) % 360) + 360) % 360) as Rotation;
  const effRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
  const visW = pageRot === 90 || pageRot === 270 ? cropBox.height : cropBox.width;
  const visH = pageRot === 90 || pageRot === 270 ? cropBox.width : cropBox.height;

  const ensureFont = async (text: string): Promise<PDFFont> => {
    if (!isWinAnsiEncodable(text) && unicodeFontBytes) {
      if (!caches.unicode) {
        outDoc.registerFontkit(fontkit);
        caches.unicode = await outDoc.embedFont(unicodeFontBytes, { subset: true });
      }
      return caches.unicode;
    }
    if (!caches.helv) {
      caches.helv = await outDoc.embedFont(StandardFonts.Helvetica);
    }
    return caches.helv;
  };

  for (const item of items) {
    const vr = srcToView(item.rect, geom.box, pageRef.crop, effRot);
    const u0 = vr.x * visW;
    const v0 = vr.y * visH;
    const bw = vr.width * visW;
    const bh = vr.height * visH;
    if (bw <= 0 || bh <= 0) continue;

    if (item.kind === "text") {
      if (!item.text) continue;
      const font = await ensureFont(item.text);
      const size = Math.max(4, item.fontSizePt);
      const lineH = size * 1.2;
      const color = inkRgb(item.color);
      const lines = item.text.split(/\r?\n/);
      lines.forEach((line, li) => {
        if (!line) return;
        // Place baseline so top of ascender sits near v0 + li * lineH.
        const baseline = visibleToPdfPoint(u0, v0 + size * 0.88 + li * lineH, cropBox, pageRot);
        outPage.drawText(line, {
          x: baseline.x,
          y: baseline.y,
          size,
          font,
          color,
          rotate: degrees(pageRot),
        });
      });
      continue;
    }

    if (item.kind === "check") {
      const color = inkRgb(item.color);
      const thickness = Math.max(1, Math.min(bw, bh) * 0.14);
      const p1 = visibleToPdfPoint(u0 + bw * 0.15, v0 + bh * 0.54, cropBox, pageRot);
      const p2 = visibleToPdfPoint(u0 + bw * 0.4, v0 + bh * 0.8, cropBox, pageRot);
      const p3 = visibleToPdfPoint(u0 + bw * 0.86, v0 + bh * 0.2, cropBox, pageRot);
      outPage.drawLine({ start: p1, end: p2, thickness, color, lineCap: LineCapStyle.Round });
      outPage.drawLine({ start: p2, end: p3, thickness, color, lineCap: LineCapStyle.Round });
      continue;
    }

    if (item.kind === "cross") {
      const color = inkRgb(item.color);
      const thickness = Math.max(1, Math.min(bw, bh) * 0.14);
      const a1 = visibleToPdfPoint(u0 + bw * 0.2, v0 + bh * 0.2, cropBox, pageRot);
      const a2 = visibleToPdfPoint(u0 + bw * 0.8, v0 + bh * 0.8, cropBox, pageRot);
      const b1 = visibleToPdfPoint(u0 + bw * 0.8, v0 + bh * 0.2, cropBox, pageRot);
      const b2 = visibleToPdfPoint(u0 + bw * 0.2, v0 + bh * 0.8, cropBox, pageRot);
      outPage.drawLine({ start: a1, end: a2, thickness, color, lineCap: LineCapStyle.Round });
      outPage.drawLine({ start: b1, end: b2, thickness, color, lineCap: LineCapStyle.Round });
      continue;
    }

    if (item.kind === "signature-vector") {
      const color = inkRgb(item.color);
      const baseW = Math.max(0.75, bh * 0.032);
      for (const stroke of item.strokes) {
        const pts = stroke.points;
        if (pts.length === 0) continue;
        if (pts.length === 1) {
          const c = visibleToPdfPoint(u0 + pts[0].x * bw, v0 + pts[0].y * bh, cropBox, pageRot);
          const r = baseW * (0.45 + pts[0].p * 0.9) * 0.5;
          outPage.drawCircle({ x: c.x, y: c.y, size: r, color });
          continue;
        }
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const avgP = (a.p + b.p) * 0.5;
          const start = visibleToPdfPoint(u0 + a.x * bw, v0 + a.y * bh, cropBox, pageRot);
          const end = visibleToPdfPoint(u0 + b.x * bw, v0 + b.y * bh, cropBox, pageRot);
          outPage.drawLine({
            start,
            end,
            thickness: baseW * (0.45 + avgP * 0.9),
            color,
            lineCap: LineCapStyle.Round,
          });
        }
      }
      continue;
    }

    if (item.kind === "signature-image") {
      let embedded = caches.images.get(item.pngBytes);
      if (!embedded) {
        embedded = await outDoc.embedPng(item.pngBytes);
        caches.images.set(item.pngBytes, embedded);
      }
      // drawImage anchors the unrotated bottom-left corner of the image box.
      const anchor = visibleToPdfPoint(u0, v0 + bh, cropBox, pageRot);
      outPage.drawImage(embedded, {
        x: anchor.x,
        y: anchor.y,
        width: bw,
        height: bh,
        rotate: degrees(pageRot),
      });
    }
  }
}
