import DiffMatchPatch from "diff-match-patch";
import type { DocGroup, SourceFile, SrcRect } from "../state/types";
import { detectRunningBands, type BandLine } from "../pdf/headerFooter";
import { srcToView } from "../pdf/coords";

export interface SourceWord {
  text: string;
  rect: SrcRect;
  /** True for the last word on its visual line (the next word starts a new line or page). */
  lineEnd: boolean;
}

export interface DiffPageInput {
  pageIndex: number;
  words: SourceWord[];
}

export interface WordToken {
  /** Comparison key: NFKC, no whitespace, no hyphens. */
  key: string;
  /** Display text for diagnostics/tooltips. */
  text: string;
  /** Where to paint it; two entries when a hyphenated word was joined across lines/pages. */
  boxes: Array<{ pageIndex: number; rect: SrcRect }>;
}

export interface DiffAnchor {
  a: WordToken;
  b: WordToken;
}

export interface DiffChangeHunk {
  id: number;
  aPageIndex?: number;
  bPageIndex?: number;
  aBoxes: Array<{ pageIndex: number; rect: SrcRect }>;
  bBoxes: Array<{ pageIndex: number; rect: SrcRect }>;
}

export interface WordDiffResult {
  removed: WordToken[];
  added: WordToken[];
  anchors: DiffAnchor[];
  hunks: DiffChangeHunk[];
  usedWindowFallback: boolean;
}

const HYPHENS = /[-\u00AD\u2010\u2011]/g;
const compareKey = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").replace(HYPHENS, "");

// Handle both ESM default and CJS interop for diff-match-patch
type DmpInstance = {
  Diff_Timeout: number;
  diff_main(text1: string, text2: string, checklines?: boolean): Array<[number, string]>;
  diff_cleanupSemantic(diffs: Array<[number, string]>): void;
};
type DmpConstructor = new () => DmpInstance;

function createDmp(): DmpInstance {
  if (typeof DiffMatchPatch === "function") {
    return new (DiffMatchPatch as unknown as DmpConstructor)();
  }
  const mod = DiffMatchPatch as unknown as Record<string, unknown>;
  const Ctor = (mod.diff_match_patch ?? mod.default) as DmpConstructor | undefined;
  if (typeof Ctor !== "function") {
    throw new Error("Failed to initialize diff-match-patch");
  }
  return new Ctor();
}

/** Joins reading-order words (headers/footers already removed) into one token stream. */
export function buildTokens(pages: DiffPageInput[]): WordToken[] {
  const flat = pages.flatMap((p) => p.words.map((w) => ({ ...w, pageIndex: p.pageIndex })));
  const out: WordToken[] = [];
  for (let i = 0; i < flat.length; i++) {
    const w = flat[i];
    const text = w.text.trim();
    if (!text) continue;
    const next = flat[i + 1];
    // Join "docu-" + "ment" only when the hyphen really ends a line and the next word is lowercase.
    if (text.endsWith("-") && w.lineEnd && next && /^\p{Ll}/u.test(next.text.trim())) {
      const nextText = next.text.trim();
      out.push({
        key: compareKey(text + nextText),
        text: text.slice(0, -1) + nextText,
        boxes: [
          { pageIndex: w.pageIndex, rect: w.rect },
          { pageIndex: next.pageIndex, rect: next.rect },
        ],
      });
      i++;
      continue;
    }
    const key = compareKey(text);
    if (key) {
      out.push({ key, text, boxes: [{ pageIndex: w.pageIndex, rect: w.rect }] });
    }
  }
  return out;
}

/**
 * Encodes each distinct word as ONE UTF-16 code unit (skipping the surrogate block) so
 * diff-match-patch diffs words, not characters. Returns null past ~63k distinct words;
 * the caller then diffs page windows instead.
 */
function encodeWords(a: WordToken[], b: WordToken[]): [string, string] | null {
  const ids = new Map<string, number>();
  const encode = (tokens: WordToken[]): string | null => {
    const units: number[] = [];
    for (const t of tokens) {
      let id = ids.get(t.key);
      if (id === undefined) {
        id = ids.size;
        ids.set(t.key, id);
      }
      let unit = 0x100 + id;
      if (unit >= 0xd800) unit += 0x800; // skip surrogates
      if (unit > 0xffff) return null;
      units.push(unit);
    }
    let s = "";
    for (let i = 0; i < units.length; i += 8192) {
      s += String.fromCharCode(...units.slice(i, i + 8192));
    }
    return s;
  };
  const ea = encode(a);
  const eb = encode(b);
  return ea !== null && eb !== null ? [ea, eb] : null;
}

function diffEncodedPair(a: WordToken[], b: WordToken[], encoded: [string, string]) {
  const dmp = createDmp();
  dmp.Diff_Timeout = 0; // word-level input is small: never accept a truncated diff
  const diffs = dmp.diff_main(encoded[0], encoded[1], false);
  dmp.diff_cleanupSemantic(diffs);

  let ia = 0;
  let ib = 0;
  const removed: WordToken[] = [];
  const added: WordToken[] = [];
  const anchors: DiffAnchor[] = [];
  const hunks: DiffChangeHunk[] = [];

  let currentHunk: DiffChangeHunk | null = null;
  const flushHunk = () => {
    if (!currentHunk) return;
    currentHunk.aPageIndex = currentHunk.aBoxes[0]?.pageIndex;
    currentHunk.bPageIndex = currentHunk.bBoxes[0]?.pageIndex;
    hunks.push(currentHunk);
    currentHunk = null;
  };

  for (const [op, chunk] of diffs) {
    const n = chunk.length; // one code unit per word
    if (op === -1) {
      const slice = a.slice(ia, ia + n);
      removed.push(...slice);
      if (!currentHunk) {
        currentHunk = { id: hunks.length, aBoxes: [], bBoxes: [] };
      }
      for (const tok of slice) currentHunk.aBoxes.push(...tok.boxes);
      ia += n;
    } else if (op === 1) {
      const slice = b.slice(ib, ib + n);
      added.push(...slice);
      if (!currentHunk) {
        currentHunk = { id: hunks.length, aBoxes: [], bBoxes: [] };
      }
      for (const tok of slice) currentHunk.bBoxes.push(...tok.boxes);
      ib += n;
    } else {
      flushHunk();
      if (n >= 8) {
        anchors.push({ a: a[ia], b: b[ib] });
        if (n >= 24) {
          // Also place intermediate anchors in long unchanged stretches for smooth scroll sync
          for (let step = 20; step < n - 6; step += 20) {
            anchors.push({ a: a[ia + step], b: b[ib + step] });
          }
        }
      }
      ia += n;
      ib += n;
    }
  }
  flushHunk();

  return { removed, added, anchors, hunks };
}

/**
 * Computes a reflow-safe word-level diff. Falls back to page-window chunking
 * only when the combined vocabulary exceeds ~63k distinct words.
 */
export function computeWordDiff(a: WordToken[], b: WordToken[]): WordDiffResult {
  const encoded = encodeWords(a, b);
  if (encoded) {
    const res = diffEncodedPair(a, b, encoded);
    return { ...res, usedWindowFallback: false };
  }

  // Windowed fallback for extremely large vocabularies
  const WINDOW = 12000;
  const maxLen = Math.max(a.length, b.length);
  const removed: WordToken[] = [];
  const added: WordToken[] = [];
  const anchors: DiffAnchor[] = [];
  const hunks: DiffChangeHunk[] = [];

  for (let start = 0; start < maxLen; start += WINDOW) {
    const sliceA = a.slice(start, start + WINDOW);
    const sliceB = b.slice(start, start + WINDOW);
    const winEnc = encodeWords(sliceA, sliceB);
    if (!winEnc) {
      if (sliceA.length || sliceB.length) {
        const hunk: DiffChangeHunk = {
          id: hunks.length,
          aPageIndex: sliceA[0]?.boxes[0]?.pageIndex,
          bPageIndex: sliceB[0]?.boxes[0]?.pageIndex,
          aBoxes: sliceA.flatMap((t) => t.boxes),
          bBoxes: sliceB.flatMap((t) => t.boxes),
        };
        removed.push(...sliceA);
        added.push(...sliceB);
        hunks.push(hunk);
      }
      continue;
    }
    const res = diffEncodedPair(sliceA, sliceB, winEnc);
    removed.push(...res.removed);
    added.push(...res.added);
    anchors.push(...res.anchors);
    for (const h of res.hunks) {
      hunks.push({ ...h, id: hunks.length });
    }
  }

  return { removed, added, anchors, hunks, usedWindowFallback: true };
}

/**
 * Extracts reading-order words (with running headers/footers excluded across the whole
 * active DocGroup) for Compare / Diff.
 */
export function extractDiffInputFromGroup(
  group: DocGroup,
  sources: Record<string, SourceFile>
): DiffPageInput[] {
  const bandPages: BandLine[][] = [];
  const rawPageWords: Array<{
    pageIndex: number;
    words: Array<{ text: string; rect: SrcRect; lineIndex: number }>;
    lineCount: number;
  }> = [];

  group.pages.forEach((pageRef, groupIdx) => {
    const src = sources[pageRef.sourceId];
    if (!src) {
      bandPages.push([]);
      rawPageWords.push({ pageIndex: groupIdx, words: [], lineCount: 0 });
      return;
    }
    const geom = src.pages[pageRef.sourcePageIndex];
    if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0) {
      const bandLines: BandLine[] = pageRef.ocrOverlay.map((l) => ({
        text: l.text,
        rect: srcToView(l.bbox, geom.box, undefined, geom.intrinsicRotation),
      }));
      bandPages.push(bandLines);
      const words: Array<{ text: string; rect: SrcRect; lineIndex: number }> = [];
      pageRef.ocrOverlay.forEach((l, lineIdx) => {
        const parts = l.text.split(/\s+/).filter(Boolean);
        parts.forEach((part, wi) => {
          const w = l.bbox.width / Math.max(1, parts.length);
          words.push({
            text: part,
            rect: {
              x: l.bbox.x + wi * w,
              y: l.bbox.y,
              width: w,
              height: l.bbox.height,
            },
            lineIndex: lineIdx,
          });
        });
      });
      rawPageWords.push({ pageIndex: groupIdx, words, lineCount: pageRef.ocrOverlay.length });
      return;
    }

    const parsed = src.liteParsePages.get(pageRef.sourcePageIndex);
    if (!parsed) {
      bandPages.push([]);
      rawPageWords.push({ pageIndex: groupIdx, words: [], lineCount: 0 });
      return;
    }

    const bandLines: BandLine[] = parsed.lines.map((l) => ({
      text: l.text,
      rect: srcToView(l.rect, geom.box, undefined, geom.intrinsicRotation),
    }));
    bandPages.push(bandLines);
    rawPageWords.push({
      pageIndex: groupIdx,
      words: parsed.words,
      lineCount: parsed.lines.length,
    });
  });

  // Run running header/footer detection across the entire group (even when mixed sources are present)
  const flaggedPerPage = detectRunningBands(bandPages);

  return rawPageWords.map((entry, idx) => {
    const flagged = flaggedPerPage[idx] ?? new Set<number>();
    const kept = entry.words.filter((w) => !flagged.has(w.lineIndex));
    const words: SourceWord[] = kept.map((w, wi) => {
      const next = kept[wi + 1];
      return {
        text: w.text,
        rect: w.rect,
        lineEnd: !next || next.lineIndex !== w.lineIndex,
      };
    });
    return { pageIndex: entry.pageIndex, words };
  });
}
