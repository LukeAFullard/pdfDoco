import type { SrcRect } from "../state/types";

/**
 * One text line, with its rect normalized in the page's READING orientation
 * (srcToView with the file's intrinsic /Rotate, no crop), so "top" means the top of the text.
 */
export interface BandLine {
  text: string;
  rect: SrcRect;
}

/**
 * Flags running headers/footers: lines in the top or bottom band whose text recurs at about the
 * same height on at least 40% of pages (min. 3, so alternating odd/even book headers count).
 * Digits are ignored, so "Page 3 of 9" matches "Page 4 of 9". Runs over the whole document,
 * independent of LiteParse batching. Returns the flagged line indices for each page.
 */
export function detectRunningBands(pages: BandLine[][], band = 0.1): Set<number>[] {
  const key = (l: BandLine): string | null => {
    const zone = l.rect.y + l.rect.height <= band ? "top" : l.rect.y >= 1 - band ? "bottom" : null;
    if (!zone) return null;
    const sig = l.text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
    return sig ? `${zone}|${Math.round(l.rect.y * 50)}|${sig}` : null; // ~2% height buckets
  };

  const pagesWithKey = new Map<string, number>();
  for (const lines of pages) {
    for (const k of new Set(lines.map(key))) {
      if (k) pagesWithKey.set(k, (pagesWithKey.get(k) ?? 0) + 1);
    }
  }
  const minPages = Math.max(3, Math.ceil(pages.length * 0.4));
  return pages.map(
    (lines) =>
      new Set(
        lines.flatMap((l, i) => {
          const k = key(l);
          return k && (pagesWithKey.get(k) ?? 0) >= minPages ? [i] : [];
        })
      )
  );
}
