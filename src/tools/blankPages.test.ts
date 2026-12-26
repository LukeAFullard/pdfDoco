import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { classifyFromTextSignals, measureInk } from "./blankPages";
import { detectRunningBands, type BandLine } from "../pdf/headerFooter";

function makeWhiteImage(w: number, h: number, fill = 255): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    data[o] = fill;
    data[o + 1] = fill;
    data[o + 2] = fill;
    data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}

describe("blankPages (4.2 Remove Blank Pages)", () => {
  it("measureInk detects pure white, edge shadows, specks, and bleed-through as blank", () => {
    const w = 200, h = 260;

    // Pure white
    expect(measureInk(makeWhiteImage(w, h)).blank).toBe(true);

    // Dark left-edge shadow (inside 4% margin) + isolated 1px gray specks
    const noisy = makeWhiteImage(w, h, 248);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < 6; x++) {
        const o = (y * w + x) * 4;
        noisy.data[o] = 40;
        noisy.data[o + 1] = 40;
        noisy.data[o + 2] = 40;
      }
    }
    // Scattered 1px specks (removed by 3x3 majority filter)
    for (let i = 0; i < 40; i++) {
      const o = (((20 + i * 5) % (h - 20)) * w + ((20 + i * 17) % (w - 20))) * 4;
      noisy.data[o] = 30;
      noisy.data[o + 1] = 30;
      noisy.data[o + 2] = 30;
    }
    expect(measureInk(noisy).blank).toBe(true);

    // Faint bleed-through (lum ~215 vs paper 248 -> delta < 60)
    const bleed = makeWhiteImage(w, h, 248);
    for (let y = 60; y < 180; y++) {
      for (let x = 40; x < 160; x++) {
        const o = (y * w + x) * 4;
        bleed.data[o] = 215;
        bleed.data[o + 1] = 215;
        bleed.data[o + 2] = 215;
      }
    }
    expect(measureInk(bleed).blank).toBe(true);
  });

  it("measureInk flags a short dark handwritten mark and table rule as NOT blank", () => {
    const w = 200, h = 260;

    // 2 cm dark line (~30x4 px at 40 DPI = 120 px blob > maxBlobPx 24)
    const mark = makeWhiteImage(w, h, 252);
    for (let y = 120; y < 124; y++) {
      for (let x = 80; x < 110; x++) {
        const o = (y * w + x) * 4;
        mark.data[o] = 20;
        mark.data[o + 1] = 20;
        mark.data[o + 2] = 20;
      }
    }
    const markRes = measureInk(mark);
    expect(markRes.blank).toBe(false);
    expect(markRes.largestBlobPx).toBeGreaterThanOrEqual(24);

    // Table rule spanning page
    const rule = makeWhiteImage(w, h, 252);
    for (let y = 140; y < 143; y++) {
      for (let x = 20; x < 180; x++) {
        const o = (y * w + x) * 4;
        rule.data[o] = 100;
        rule.data[o + 1] = 100;
        rule.data[o + 2] = 100;
      }
    }
    expect(measureInk(rule).blank).toBe(false);
  });

  it("classifies blank-mixed.pdf text pages accurately (footer-only, intentionally blank, normal text)", async () => {
    const bytes = new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures/blank-mixed.pdf")));
    const doc = await pdfjsLib.getDocument({ data: bytes, verbosity: 0 }).promise;
    expect(doc.numPages).toBe(8);

    const allLines: BandLine[][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const lines: BandLine[] = [];
      const [, , pw, ph] = page.view;
      for (const it of tc.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        const [, , , sy, tx, ty] = it.transform as number[];
        const height = Math.max(4, Math.abs(sy) || 10);
        lines.push({
          text: it.str,
          rect: {
            x: tx / pw,
            y: 1 - (ty + height) / ph,
            width: Math.max(0.01, (it.width || 20) / pw),
            height: height / ph,
          },
        });
      }
      allLines.push(lines);
      page.cleanup();
    }
    const bands = detectRunningBands(allLines);

    const classify = (idx: number) =>
      classifyFromTextSignals({
        lines: allLines[idx],
        runningBandIndices: bands[idx],
        hasNonLinkAnnot: false,
        hasFilledWidget: false,
        hasRedaction: false,
      }).status;

    // Pages 1, 2, 3, 6, 8 have no text layer -> pixel check
    expect(classify(0)).toBe("needs-pixel-check");
    expect(classify(1)).toBe("needs-pixel-check");
    expect(classify(2)).toBe("needs-pixel-check");
    // Page 4: footer-only page number -> nearly-blank
    expect(classify(3)).toBe("nearly-blank");
    // Page 5: "This page intentionally left blank" -> nearly-blank
    expect(classify(4)).toBe("nearly-blank");
    // Page 6: handwritten mark -> pixel check
    expect(classify(5)).toBe("needs-pixel-check");
    // Page 7: normal text -> content
    expect(classify(6)).toBe("content");
    // Page 8: table rule -> pixel check
    expect(classify(7)).toBe("needs-pixel-check");

    // Fill & Sign annotations and filled form widgets always protect pages from blank removal
    expect(
      classifyFromTextSignals({
        lines: allLines[3],
        runningBandIndices: bands[3],
        hasNonLinkAnnot: false,
        hasFilledWidget: false,
        hasRedaction: false,
        hasFillSign: true,
      })
    ).toEqual({ status: "content", reason: "Contains Fill & Sign annotations" });
    expect(
      classifyFromTextSignals({
        lines: allLines[4],
        runningBandIndices: bands[4],
        hasNonLinkAnnot: false,
        hasFilledWidget: true,
        hasRedaction: false,
      })
    ).toEqual({ status: "content", reason: "Contains a filled form field" });

    await doc.loadingTask?.destroy();
  });
});
