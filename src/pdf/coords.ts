import type { CropInsetsPt, PdfBox, Rotation, SrcRect } from "../state/types";

export type Insets = CropInsetsPt;
const UNIT_BOX: PdfBox = { x: 0, y: 0, width: 1, height: 1 };

/** Clockwise rotation as displayed: the file's /Rotate plus the user's. */
export const totalRotation = (intrinsic: Rotation, user: Rotation): Rotation =>
  ((((intrinsic + user) % 360) + 360) % 360) as Rotation;

/** Normalize any degree value into 0 | 90 | 180 | 270. */
export const normalizeRotation = (deg: number): Rotation => {
  const r = (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
  return r as Rotation;
};

/**
 * Insets as the user sees them on the rotated page → insets on the unrotated source box.
 * PDF /Rotate turns the page clockwise. Checked with pdf.js 6.5.438: at /Rotate 90 the PDF
 * left edge is shown on top and the PDF top edge on the right.
 */
export function visualToSourceInsets(v: Insets, rot: Rotation): Insets {
  switch (rot) {
    case 0:
      return { ...v };
    case 90:
      return { top: v.right, right: v.bottom, bottom: v.left, left: v.top };
    case 180:
      return { top: v.bottom, right: v.left, bottom: v.top, left: v.right };
    case 270:
      return { top: v.left, right: v.top, bottom: v.right, left: v.bottom };
  }
}

/** Inverse of visualToSourceInsets, for showing stored insets in the crop panel. */
export function sourceToVisualInsets(s: Insets, rot: Rotation): Insets {
  switch (rot) {
    case 0:
      return { ...s };
    case 90:
      return { top: s.left, right: s.top, bottom: s.right, left: s.bottom };
    case 180:
      return { top: s.bottom, right: s.left, bottom: s.top, left: s.right };
    case 270:
      return { top: s.right, right: s.bottom, bottom: s.left, left: s.top };
  }
}

/**
 * Stored insets → the CropBox written on export. `src` is the source page's EFFECTIVE box
 * (its existing CropBox, else MediaBox) — the box pdf.js displays — never the raw MediaBox.
 */
export function insetsToCropBox(src: PdfBox, s: Insets): PdfBox {
  return {
    x: src.x + s.left,
    y: src.y + s.bottom, // PDF y grows upward, so the bottom inset moves the origin
    width: Math.max(1, src.width - s.left - s.right),
    height: Math.max(1, src.height - s.top - s.bottom),
  };
}

/** Visible width & height in PDF points after applying crop and total clockwise rotation. */
export function visiblePageSize(
  src: PdfBox,
  crop: Insets | undefined,
  rot: Rotation
): { width: number; height: number } {
  const cropped = crop ? insetsToCropBox(src, crop) : src;
  return rot === 90 || rot === 270
    ? { width: cropped.height, height: cropped.width }
    : { width: cropped.width, height: cropped.height };
}

/** Turn a normalized rect clockwise by `rot` inside the unit square. */
function rotateRect(r: SrcRect, rot: Rotation): SrcRect {
  const { x, y, width: w, height: h } = r;
  switch (rot) {
    case 0:
      return { x, y, width: w, height: h };
    case 90:
      return { x: 1 - (y + h), y: x, width: h, height: w };
    case 180:
      return { x: 1 - (x + w), y: 1 - (y + h), width: w, height: h };
    case 270:
      return { x: y, y: 1 - (x + w), width: h, height: w };
  }
}

/** The cropped area as a normalized frame inside the unrotated source box. */
function cropFrame(src: PdfBox, crop?: Insets) {
  const l = (crop?.left ?? 0) / src.width;
  const t = (crop?.top ?? 0) / src.height;
  return {
    l,
    t,
    w: Math.max(1e-6, 1 - l - (crop?.right ?? 0) / src.width),
    h: Math.max(1e-6, 1 - t - (crop?.bottom ?? 0) / src.height),
  };
}

/** Stored rect → normalized rect on the visible page (cropped, then rotated). */
export function srcToView(r: SrcRect, src: PdfBox, crop: Insets | undefined, rot: Rotation): SrcRect {
  const f = cropFrame(src, crop);
  return rotateRect(
    { x: (r.x - f.l) / f.w, y: (r.y - f.t) / f.h, width: r.width / f.w, height: r.height / f.h },
    rot
  );
}

/** A rect drawn on the visible page → stored rect. Exact inverse of srcToView. */
export function viewToSrc(v: SrcRect, src: PdfBox, crop: Insets | undefined, rot: Rotation): SrcRect {
  const f = cropFrame(src, crop);
  const r = rotateRect(v, ((360 - rot) % 360) as Rotation);
  return { x: r.x * f.w + f.l, y: r.y * f.h + f.t, width: r.width * f.w, height: r.height * f.h };
}

/** Stored rect → PDF user space on the source box (for invisible text layers). */
export function srcToPdf(r: SrcRect, src: PdfBox): PdfBox {
  return {
    x: src.x + r.x * src.width,
    y: src.y + (1 - r.y - r.height) * src.height,
    width: r.width * src.width,
    height: r.height * src.height,
  };
}

/** PDF user-space rect on the source box → normalized SrcRect (for link annotations, etc.). */
export function pdfToSrc(r: PdfBox, src: PdfBox): SrcRect {
  return {
    x: (r.x - src.x) / src.width,
    y: 1 - (r.y - src.y + r.height) / src.height,
    width: r.width / src.width,
    height: r.height / src.height,
  };
}

/**
 * LiteParse (and pdf.js text content) rects: top-left 72-DPI viewport with the file's /Rotate
 * applied; pageW/pageH are that page's reported (rotated) size. Undo the intrinsic rotation.
 *
 * Verified in Checkpoint #1 (src/pdf/coords.parity.test.ts).
 */
export function liteParseToSrc(r: PdfBox, pageW: number, pageH: number, intrinsic: Rotation): SrcRect {
  const view = { x: r.x / pageW, y: r.y / pageH, width: r.width / pageW, height: r.height / pageH };
  return viewToSrc(view, UNIT_BOX, undefined, intrinsic);
}

/** Normalized rect → pixels on a canvas of the given size. */
export function toPixels(r: SrcRect, w: number, h: number) {
  return { x: r.x * w, y: r.y * h, width: r.width * w, height: r.height * h };
}
