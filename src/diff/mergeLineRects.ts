import type { SrcRect } from "../state/types";

/**
 * Joins word boxes that sit next to each other on the same line into one box, so a changed
 * sentence is highlighted as a single band instead of a row of separate word outlines.
 * Rects are in PDF space; only their relative positions matter here.
 */
export function mergeLineRects(rects: SrcRect[]): SrcRect[] {
  const valid = rects.filter((r) => r.width > 0 && r.height > 0);
  if (valid.length < 2) return valid.map((r) => ({ ...r }));

  // 1. Group into lines: boxes whose vertical extents overlap by at least half a box.
  const byCentre = valid.slice().sort((a, b) => b.y + b.height / 2 - (a.y + a.height / 2));
  const lines: Array<{ top: number; bottom: number; items: SrcRect[] }> = [];
  for (const r of byCentre) {
    const line = lines.find((l) => {
      const overlap = Math.min(l.top, r.y + r.height) - Math.max(l.bottom, r.y);
      return overlap >= 0.5 * Math.min(l.top - l.bottom, r.height);
    });
    if (line) {
      line.items.push(r);
      line.top = Math.max(line.top, r.y + r.height);
      line.bottom = Math.min(line.bottom, r.y);
    } else {
      lines.push({ top: r.y + r.height, bottom: r.y, items: [r] });
    }
  }

  // 2. Within each line, join boxes left to right while the gap is about a space wide.
  const out: SrcRect[] = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let cur: SrcRect | null = null;
    for (const r of line.items) {
      if (cur && r.x - (cur.x + cur.width) <= 0.8 * Math.max(cur.height, r.height)) {
        const x1 = Math.max(cur.x + cur.width, r.x + r.width);
        const y0 = Math.min(cur.y, r.y);
        const y1 = Math.max(cur.y + cur.height, r.y + r.height);
        cur = { x: cur.x, y: y0, width: x1 - cur.x, height: y1 - y0 };
      } else {
        if (cur) out.push(cur);
        cur = { ...r };
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}
