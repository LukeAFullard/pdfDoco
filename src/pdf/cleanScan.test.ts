import { describe, expect, it } from "vitest";
import { cleanScanImageData, detectSkewAngle, rotateRectAroundCenter } from "./cleanScan";

function makeSyntheticPage(w: number, h: number, tiltDeg: number, withShadow = false, withBlueStamp = false) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = w / 2;
  const cy = h / 2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // Paper tone with optional diagonal shadow gradient
      const bg = withShadow ? 175 + Math.round((x / w) * 65) : 242;
      let r = bg;
      let g = bg;
      let b = bg;

      // Rotate coordinates to draw horizontal text-like bars tilted by +tiltDeg
      const dx = x - cx;
      const dy = y - cy;
      const ux = dx * cos + dy * sin + cx;
      const uy = -dx * sin + dy * cos + cy;

      const inTextCols = ux > w * 0.14 && ux < w * 0.86;
      const rowMod = ((uy % 24) + 24) % 24;
      if (inTextCols && uy > h * 0.15 && uy < h * 0.85 && rowMod >= 0 && rowMod < 5) {
        r = 25;
        g = 25;
        b = 28;
      }

      if (withBlueStamp && x > w * 0.68 && x < w * 0.82 && y > h * 0.72 && y < h * 0.84) {
        r = 35;
        g = 80;
        b = 200;
      }

      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe("cleanScan", () => {
  it("recovers skew angle within ±0.5° on a synthetic +3.5° tilted scan", () => {
    const w = 320;
    const h = 420;
    const rgba = makeSyntheticPage(w, h, 3.5);
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = rgba[i * 4];

    const detected = detectSkewAngle(gray, w, h);
    expect(Math.abs(detected - 3.5)).toBeLessThanOrEqual(0.5);
  });

  it("whitens shadowy paper while preserving blue ink in Auto Clean, maximizes contrast in B&W, and lifts shadows in Color", () => {
    const w = 240;
    const h = 300;
    const rgba = makeSyntheticPage(w, h, 0, true, true);

    const auto = cleanScanImageData(rgba, w, h, { preset: "auto", deskew: false });
    // Paper corner under shadow (left side) should be whitened
    const shadowPixel = (10 * w + 10) * 4;
    expect(auto.data[shadowPixel]).toBeGreaterThanOrEqual(245);
    expect(auto.data[shadowPixel + 1]).toBeGreaterThanOrEqual(245);
    expect(auto.data[shadowPixel + 2]).toBeGreaterThanOrEqual(245);
    // Blue stamp pixel should stay noticeably blue (b > r + 60)
    const stampPixel = (Math.floor(h * 0.78) * w + Math.floor(w * 0.75)) * 4;
    expect(auto.data[stampPixel + 2]).toBeGreaterThan(auto.data[stampPixel] + 60);

    const bw = cleanScanImageData(rgba, w, h, { preset: "bw", deskew: false });
    expect(bw.data[shadowPixel]).toBe(255);
    expect(bw.data[shadowPixel + 1]).toBe(255);
    expect(bw.data[shadowPixel + 2]).toBe(255);

    const color = cleanScanImageData(rgba, w, h, { preset: "color", deskew: false });
    expect(color.data[shadowPixel]).toBeGreaterThan(rgba[shadowPixel] + 35);
    expect(color.data[stampPixel + 2]).toBeGreaterThan(color.data[stampPixel] + 60);
  });

  it("rotates normalized rects around page center cleanly and round-trips", () => {
    const rect = { x: 0.2, y: 0.3, width: 0.3, height: 0.05 };
    expect(rotateRectAroundCenter(rect, 0)).toEqual(rect);

    const once = rotateRectAroundCenter(rect, 4);
    expect(once.x).not.toBeCloseTo(rect.x, 3);
    const back = rotateRectAroundCenter(once, -4);
    expect(back.x).toBeCloseTo(rect.x, 1);
    expect(back.y).toBeCloseTo(rect.y, 1);
  });

  it("estimates native scan export DPI clamped to [150, 600] and within 16 MP ceiling", async () => {
    const { estimateCleanScanExportDpi } = await import("./renderPage");
    const makeImgSrc = (widthPt: number, heightPt: number, nativePixelWidth: number) => ({
      id: "img",
      name: "scan.png",
      kind: "image" as const,
      imageMime: "image/png" as const,
      bytes: new Uint8Array(),
      pageCount: 1,
      pages: [
        {
          box: { x: 0, y: 0, width: widthPt, height: heightPt },
          intrinsicRotation: 0 as const,
          nativePixelWidth,
        },
      ],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    });
    const pageRef = {
      id: "p1",
      sourceId: "img",
      sourcePageIndex: 0,
      rotation: 0 as const,
      redactions: [],
    };

    // 8 in wide @ 100 DPI -> clamped up to 150 DPI
    expect(await estimateCleanScanExportDpi(pageRef, makeImgSrc(576, 792, 800))).toBe(150);
    // 8 in wide @ 400 DPI -> preserved at 400 DPI (8*11*160000 = 14.08 MP < 16 MP)
    expect(await estimateCleanScanExportDpi(pageRef, makeImgSrc(576, 792, 3200))).toBe(400);
    // 8 in wide @ 900 DPI -> clamped to 600 DPI then capped by 16 MP canvas ceiling (~426 DPI)
    const capped = await estimateCleanScanExportDpi(pageRef, makeImgSrc(576, 792, 7200));
    expect(capped).toBeLessThanOrEqual(430);
    expect(capped).toBeGreaterThanOrEqual(400);
  });

  it("keeps large dark areas (photos, banners) dark instead of bleaching them", () => {
    const w = 360;
    const h = 480;
    const rgba = makeSyntheticPage(w, h, 0, true);
    // A mid-grey photo-like block far larger than one background block
    for (let y = 40; y < 140; y++) {
      for (let x = 30; x < 330; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = 80;
        rgba[i + 1] = 80;
        rgba[i + 2] = 84;
      }
    }
    for (const preset of ["auto", "bw", "color"] as const) {
      const out = cleanScanImageData(rgba, w, h, { preset, deskew: false });
      const centre = (90 * w + 180) * 4;
      expect(out.data[centre], preset).toBeLessThan(150);
      // Paper beside the banner is still whitened
      const paper = (300 * w + 10) * 4;
      expect(out.data[paper], preset).toBeGreaterThan(230);
    }
  });
});
