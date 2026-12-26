import { describe, expect, it } from "vitest";
import { cleanSignatureRgba, trimSignatureStrokes } from "./signatureImage";

describe("signatureImage", () => {
  it("removes white paper background, preserves dark ink, tints color, and trims margins", () => {
    // 20x10 opaque white canvas with a 4x2 black ink stroke near the center
    const w = 20;
    const h = 10;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 250;
      rgba[i * 4 + 1] = 250;
      rgba[i * 4 + 2] = 248;
      rgba[i * 4 + 3] = 255;
    }
    for (let y = 4; y <= 5; y++) {
      for (let x = 8; x <= 11; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 15;
        rgba[idx + 1] = 15;
        rgba[idx + 2] = 18;
        rgba[idx + 3] = 255;
      }
    }

    const res = cleanSignatureRgba(rgba, w, h, {
      removeBackground: true,
      threshold: 55,
      tintColor: "#163E9C",
    });

    expect(res.hadTransparency).toBe(false);
    // Trimmed around x:[8..11] +/-4 => [4..15] (12px), y:[4..5] +/-4 => [0..9] (10px)
    expect(res.width).toBe(12);
    expect(res.height).toBe(10);

    // Corner pixel should be transparent paper background
    expect(res.data[3]).toBe(0);

    // Ink pixel at (4, 4) inside cropped frame (original x=8, y=4) should be opaque signing blue
    const inkIdx = (4 * res.width + 4) * 4;
    expect(res.data[inkIdx + 3]).toBe(255);
    expect(res.data[inkIdx]).toBe(0x16);
    expect(res.data[inkIdx + 1]).toBe(0x3e);
    expect(res.data[inkIdx + 2]).toBe(0x9c);
  });

  it("detects pre-existing alpha transparency and preserves it when removeBackground is false", () => {
    const w = 10;
    const h = 10;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // Mostly transparent with a bright pale-gray signature stroke (opaque)
    for (let x = 3; x <= 6; x++) {
      const idx = (5 * w + x) * 4;
      rgba[idx] = 230;
      rgba[idx + 1] = 230;
      rgba[idx + 2] = 230;
      rgba[idx + 3] = 255;
    }

    const res = cleanSignatureRgba(rgba, w, h, {
      removeBackground: false,
      threshold: 55,
      tintColor: "original",
    });

    expect(res.hadTransparency).toBe(true);
    // Original y=5 trims with pad=4 to y0=1, so ink sits at row 4 inside res.data
    const inkIdx = (4 * res.width + 3) * 4;
    expect(res.data[inkIdx + 3]).toBe(255);
    expect(res.data[inkIdx]).toBe(230);
  });

  it("trims drawn stylus strokes tightly into [0..1] bounds while preserving pressure", () => {
    const trimmed = trimSignatureStrokes([
      {
        points: [
          { x: 0.2, y: 0.5, p: 0.2 },
          { x: 0.8, y: 0.5, p: 0.9 },
          { x: 0.8, y: 0.7, p: 0.6 },
        ],
      },
    ]);

    expect(trimmed).not.toBeNull();
    expect(trimmed!.strokes).toHaveLength(1);
    const pts = trimmed!.strokes[0].points;
    expect(pts[0].p).toBeCloseTo(0.2, 4);
    expect(pts[1].p).toBeCloseTo(0.9, 4);
    expect(pts[2].p).toBeCloseTo(0.6, 4);
    expect(pts[0].x).toBeGreaterThanOrEqual(0);
    expect(pts[1].x).toBeLessThanOrEqual(1);
    expect(trimmed!.aspectRatio).toBeGreaterThan(2);
    expect(trimSignatureStrokes([])).toBeNull();
  });
});
