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
});
