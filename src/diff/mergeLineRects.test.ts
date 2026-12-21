import { describe, expect, it } from "vitest";
import { mergeLineRects } from "./mergeLineRects";

const word = (x: number, y: number, width: number, height = 10) => ({ x, y, width, height });

describe("mergeLineRects", () => {
  it("joins neighbouring words on one line into a single band", () => {
    const out = mergeLineRects([word(100, 500, 30), word(134, 500, 20), word(158, 501, 40)]);
    expect(out).toEqual([{ x: 100, y: 500, width: 98, height: 11 }]);
  });

  it("keeps separate lines and distant words apart", () => {
    const out = mergeLineRects([
      word(100, 500, 30),
      word(100, 486, 30), // next line down
      word(400, 500, 30), // same line, far right column
    ]);
    expect(out).toHaveLength(3);
  });

  it("is order independent", () => {
    const a = mergeLineRects([word(158, 500, 40), word(100, 500, 30), word(134, 500, 20)]);
    expect(a).toHaveLength(1);
    expect(a[0].x).toBe(100);
  });

  it("drops empty boxes and handles tiny inputs", () => {
    expect(mergeLineRects([])).toEqual([]);
    expect(mergeLineRects([word(1, 1, 5)])).toEqual([word(1, 1, 5)]);
    expect(mergeLineRects([word(1, 1, 0), word(1, 1, 5)])).toEqual([word(1, 1, 5)]);
  });
});
