import { describe, expect, it } from "vitest";
import {
  insetsToCropBox,
  liteParseToSrc,
  pdfToSrc,
  sourceToVisualInsets,
  srcToPdf,
  srcToView,
  totalRotation,
  viewToSrc,
  visiblePageSize,
  visualToSourceInsets,
} from "./coords";
import type { CropInsetsPt, PdfBox, Rotation, SrcRect } from "../state/types";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];

function expectRectClose(a: SrcRect, b: SrcRect, eps = 1e-6) {
  expect(a.x).toBeCloseTo(b.x, Math.round(-Math.log10(eps)));
  expect(a.y).toBeCloseTo(b.y, Math.round(-Math.log10(eps)));
  expect(a.width).toBeCloseTo(b.width, Math.round(-Math.log10(eps)));
  expect(a.height).toBeCloseTo(b.height, Math.round(-Math.log10(eps)));
}

describe("coords.ts", () => {
  it("normalizes totalRotation cleanly", () => {
    expect(totalRotation(0, 90)).toBe(90);
    expect(totalRotation(90, 270)).toBe(0);
    expect(totalRotation(270, 180)).toBe(90);
  });

  it("round-trips visualToSourceInsets and sourceToVisualInsets for all rotations", () => {
    const visual: CropInsetsPt = { top: 10, right: 20, bottom: 30, left: 40 };
    for (const rot of ROTATIONS) {
      const src = visualToSourceInsets(visual, rot);
      const back = sourceToVisualInsets(src, rot);
      expect(back).toEqual(visual);
    }
    // At /Rotate 90 clockwise, PDF left edge appears on top, so visual top inset maps to source left.
    expect(visualToSourceInsets(visual, 90).left).toBe(visual.top);
    expect(visualToSourceInsets(visual, 90).top).toBe(visual.right);
    expect(visualToSourceInsets(visual, 270).right).toBe(visual.top);
  });

  it("computes insetsToCropBox relative to non-zero effective box origin", () => {
    const box: PdfBox = { x: 72, y: 100, width: 468, height: 648 };
    const crop = insetsToCropBox(box, { top: 20, right: 18, bottom: 30, left: 10 });
    expect(crop).toEqual({
      x: 82,
      y: 130,
      width: 440,
      height: 598,
    });
  });

  it("round-trips srcToView and viewToSrc across all rotations with and without crop", () => {
    const srcBox: PdfBox = { x: 50, y: 80, width: 600, height: 800 };
    const sample: SrcRect = { x: 0.12, y: 0.18, width: 0.34, height: 0.22 };
    const crops: Array<CropInsetsPt | undefined> = [
      undefined,
      { top: 40, right: 30, bottom: 60, left: 50 },
    ];
    for (const rot of ROTATIONS) {
      for (const crop of crops) {
        const view = srcToView(sample, srcBox, crop, rot);
        const back = viewToSrc(view, srcBox, crop, rot);
        expectRectClose(back, sample);
      }
    }
  });

  it("round-trips srcToPdf and pdfToSrc including non-zero origin", () => {
    const srcBox: PdfBox = { x: 100, y: 140, width: 480, height: 640 };
    const rect: SrcRect = { x: 0.1, y: 0.2, width: 0.5, height: 0.3 };
    const pdfRect = srcToPdf(rect, srcBox);
    const back = pdfToSrc(pdfRect, srcBox);
    expectRectClose(back, rect);
  });

  it("maps visiblePageSize with crop and rotation swaps", () => {
    const srcBox: PdfBox = { x: 0, y: 0, width: 600, height: 800 };
    expect(visiblePageSize(srcBox, undefined, 0)).toEqual({ width: 600, height: 800 });
    expect(visiblePageSize(srcBox, undefined, 90)).toEqual({ width: 800, height: 600 });
    expect(
      visiblePageSize(srcBox, { top: 50, right: 20, bottom: 50, left: 20 }, 90)
    ).toEqual({ width: 700, height: 560 });
  });

  it("round-trips liteParseToSrc against srcToView for intrinsic rotations", () => {
    const srcRect: SrcRect = { x: 0.1, y: 0.15, width: 0.2, height: 0.05 };
    const unrot: PdfBox = { x: 0, y: 0, width: 600, height: 800 };
    for (const rot of ROTATIONS) {
      const view = srcToView(srcRect, unrot, undefined, rot);
      const { width: pageW, height: pageH } = visiblePageSize(unrot, undefined, rot);
      const lpBox: PdfBox = {
        x: view.x * pageW,
        y: view.y * pageH,
        width: view.width * pageW,
        height: view.height * pageH,
      };
      expectRectClose(liteParseToSrc(lpBox, pageW, pageH, rot), srcRect);
    }
  });
});
