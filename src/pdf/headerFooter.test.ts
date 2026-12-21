import { describe, expect, it } from "vitest";
import { detectRunningBands, type BandLine } from "./headerFooter";

describe("detectRunningBands", () => {
  it("flags recurring headers and digit-normalized footers across pages", () => {
    const pages: BandLine[][] = Array.from({ length: 6 }, (_, i) => [
      { text: "Quarterly Report 2026", rect: { x: 0.1, y: 0.03, width: 0.3, height: 0.02 } },
      { text: `Unique body line ${i + 1}`, rect: { x: 0.1, y: 0.4, width: 0.5, height: 0.02 } },
      { text: `Page ${i + 1} of 6`, rect: { x: 0.45, y: 0.94, width: 0.1, height: 0.02 } },
    ]);

    const flagged = detectRunningBands(pages);
    expect(flagged).toHaveLength(6);
    for (const set of flagged) {
      expect(set.has(0)).toBe(true); // header
      expect(set.has(1)).toBe(false); // body
      expect(set.has(2)).toBe(true); // footer
    }
  });

  it("does not flag lines in fewer than 3 pages", () => {
    const pages: BandLine[][] = Array.from({ length: 2 }, () => [
      { text: "Only two pages", rect: { x: 0.1, y: 0.03, width: 0.3, height: 0.02 } },
    ]);
    const flagged = detectRunningBands(pages);
    expect(flagged[0].size).toBe(0);
    expect(flagged[1].size).toBe(0);
  });

  it("detects alternating odd/even running headers (50% >= 40%)", () => {
    const pages: BandLine[][] = Array.from({ length: 8 }, (_, i) => [
      {
        text: i % 2 === 0 ? "Chapter Title" : "Author Name",
        rect: { x: 0.1, y: 0.03, width: 0.3, height: 0.02 },
      },
    ]);
    const flagged = detectRunningBands(pages);
    for (const set of flagged) {
      expect(set.has(0)).toBe(true);
    }
  });
});
