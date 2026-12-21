import { describe, expect, it } from "vitest";
import {
  buildTokens,
  computeWindowedWordDiff,
  computeWordDiff,
  extractDiffInputFromGroup,
  type SourceWord,
} from "./textDiffMapper";
import type { DocGroup, SourceFile } from "../state/types";

function makeLineWords(line: string, y: number): SourceWord[] {
  const parts = line.split(" ");
  return parts.map((text, i) => ({
    text,
    rect: { x: 0.1 + i * 0.08, y, width: 0.07, height: 0.03 },
    lineEnd: i === parts.length - 1,
  }));
}

describe("textDiffMapper", () => {
  it("highlights ONLY the inserted sentence when reflow pushes a paragraph onto page 2", () => {
    const paragraph =
      "The quick brown fox jumps over the lazy dog while keeping every single word completely intact across pages.";

    const docA = [
      { pageIndex: 0, words: makeLineWords("Introduction clause begins here.", 0.1) },
      { pageIndex: 0, words: makeLineWords(paragraph, 0.2) },
    ];
    const docB = [
      { pageIndex: 0, words: makeLineWords("Introduction clause begins here.", 0.1) },
      { pageIndex: 0, words: makeLineWords("Added urgent addendum line.", 0.2) },
      // Pushed onto page 2 (pageIndex 1)
      { pageIndex: 1, words: makeLineWords(paragraph, 0.1) },
    ];

    const res = computeWordDiff(buildTokens(docA), buildTokens(docB));
    expect(res.removed).toHaveLength(0);
    expect(res.added.map((t) => t.text)).toEqual(["Added", "urgent", "addendum", "line."]);
    expect(res.hunks).toHaveLength(1);
    expect(res.hunks[0].bPageIndex).toBe(0);
    expect(res.anchors.length).toBeGreaterThanOrEqual(1);
  });

  it("joins hyphenated words broken across a line end while preserving both boxes", () => {
    const docA = [
      {
        pageIndex: 0,
        words: [
          { text: "This", rect: { x: 0.1, y: 0.1, width: 0.1, height: 0.03 }, lineEnd: false },
          { text: "docu-", rect: { x: 0.8, y: 0.1, width: 0.1, height: 0.03 }, lineEnd: true },
          { text: "ment", rect: { x: 0.1, y: 0.15, width: 0.1, height: 0.03 }, lineEnd: false },
          { text: "is", rect: { x: 0.25, y: 0.15, width: 0.05, height: 0.03 }, lineEnd: false },
          { text: "self-", rect: { x: 0.8, y: 0.15, width: 0.1, height: 0.03 }, lineEnd: true },
          { text: "contained.", rect: { x: 0.1, y: 0.2, width: 0.2, height: 0.03 }, lineEnd: true },
        ],
      },
    ];
    const docB = [
      {
        pageIndex: 0,
        words: makeLineWords("This document is self-contained.", 0.1),
      },
    ];

    const tokensA = buildTokens(docA);
    expect(tokensA[1].boxes).toHaveLength(2);
    expect(tokensA[3].boxes).toHaveLength(2);

    const res = computeWordDiff(tokensA, buildTokens(docB));
    expect(res.removed).toHaveLength(0);
    expect(res.added).toHaveLength(0);
  });

  it("excludes running headers/footers with changing page numbers via detectRunningBands", () => {
    const makeSource = (id: string, bodyLine: string): SourceFile => {
      const liteParsePages = new Map();
      for (let i = 0; i < 4; i++) {
        const footer = `Page ${i + 1} of 4`;
        const lines = [
          { text: "Confidential Report", rect: { x: 0.1, y: 0.03, width: 0.4, height: 0.03 }, isRunningBand: false },
          { text: `${bodyLine} section ${i + 1}`, rect: { x: 0.1, y: 0.4, width: 0.6, height: 0.03 }, isRunningBand: false },
          { text: footer, rect: { x: 0.1, y: 0.94, width: 0.3, height: 0.03 }, isRunningBand: false },
        ];
        const words = lines.flatMap((l, lineIndex) =>
          l.text.split(" ").map((text, wi) => ({
            text,
            rect: { x: 0.1 + wi * 0.08, y: l.rect.y, width: 0.07, height: 0.03 },
            lineIndex,
          }))
        );
        liteParsePages.set(i, {
          pageIndex: i,
          width: 600,
          height: 800,
          text: lines.map((l) => l.text).join("\n"),
          markdown: "",
          words,
          lines,
          blocks: [],
          figureBoxes: [],
        });
      }
      return {
        id,
        name: `${id}.pdf`,
        kind: "pdf",
        bytes: new Uint8Array(),
        pageCount: 4,
        pages: Array.from({ length: 4 }, () => ({
          box: { x: 0, y: 0, width: 600, height: 800 },
          intrinsicRotation: 0,
        })),
        liteParsePages,
        outline: [],
        hasForm: false,
        signatureCount: 0,
      };
    };

    const makeGroup = (srcId: string): DocGroup => ({
      id: `g-${srcId}`,
      name: srcId,
      colorToken: "#2A4BD7",
      pages: Array.from({ length: 4 }, (_, i) => ({
        id: `${srcId}-p${i}`,
        sourceId: srcId,
        sourcePageIndex: i,
        rotation: 0,
        redactions: [],
      })),
    });

    const srcA = makeSource("a", "Stable text");
    const srcB = makeSource("b", "Stable text");
    // Change ONLY footer page label in B — should still produce zero diff
    srcB.liteParsePages.get(2)!.lines[2].text = "Page 99 of 4";
    srcB.liteParsePages.get(2)!.words[srcB.liteParsePages.get(2)!.words.length - 3].text = "99";

    const pagesA = extractDiffInputFromGroup(makeGroup("a"), { a: srcA });
    const pagesB = extractDiffInputFromGroup(makeGroup("b"), { b: srcB });
    const res = computeWordDiff(buildTokens(pagesA), buildTokens(pagesB));
    expect(res.removed).toHaveLength(0);
    expect(res.added).toHaveLength(0);
  });

  it("keeps anchor-aligned windows synced after a 50-word insertion at the start of B", () => {
    const baseWords = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const inserted = Array.from({ length: 50 }, (_, i) => `added${i}`);
    const docA = [{ pageIndex: 0, words: makeLineWords(baseWords.join(" "), 0.1) }];
    const docB = [{ pageIndex: 0, words: makeLineWords([...inserted, ...baseWords].join(" "), 0.1) }];

    const res = computeWindowedWordDiff(buildTokens(docA), buildTokens(docB), 40);
    expect(res.removed).toHaveLength(0);
    expect(res.added).toHaveLength(50);
    expect(res.added.map((t) => t.text)).toEqual(inserted);
    expect(res.anchors.length).toBeGreaterThan(0);
  });

  it("keeps anchor-aligned windows synced after a 50-word deletion at the start of A", () => {
    const baseWords = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const deleted = Array.from({ length: 50 }, (_, i) => `removed${i}`);
    const docA = [{ pageIndex: 0, words: makeLineWords([...deleted, ...baseWords].join(" "), 0.1) }];
    const docB = [{ pageIndex: 0, words: makeLineWords(baseWords.join(" "), 0.1) }];

    const res = computeWindowedWordDiff(buildTokens(docA), buildTokens(docB), 40);
    expect(res.added).toHaveLength(0);
    expect(res.removed).toHaveLength(50);
    expect(res.removed.map((t) => t.text)).toEqual(deleted);
    expect(res.anchors.length).toBeGreaterThan(0);
  });
});
