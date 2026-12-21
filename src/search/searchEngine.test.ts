import { describe, expect, it } from "vitest";
import { CrossDocSearchIndex, segmentWords } from "./searchEngine";
import type { DocGroup, ParsedLitePage, SourceFile } from "../state/types";

function makeParsedPage(pageIndex: number, text: string, words: Array<{ text: string; x: number }>): ParsedLitePage {
  return {
    pageIndex,
    width: 612,
    height: 792,
    text,
    markdown: text,
    words: words.map((w) => ({
      text: w.text,
      rect: { x: w.x, y: 0.2, width: 0.1, height: 0.03 },
      lineIndex: 0,
    })),
    lines: [{ text, rect: { x: 0.1, y: 0.2, width: 0.8, height: 0.03 }, isRunningBand: false }],
    blocks: [],
    figureBoxes: [],
  };
}

function makeSource(id: string, pages: ParsedLitePage[], scanPages: number[] = []): SourceFile {
  const map = new Map<number, ParsedLitePage>();
  for (const p of pages) map.set(p.pageIndex, p);
  return {
    id,
    name: `${id}.pdf`,
    kind: "pdf",
    bytes: new Uint8Array(),
    pageCount: pages.length,
    pages: pages.map(() => ({
      box: { x: 0, y: 0, width: 612, height: 792 },
      intrinsicRotation: 0,
    })),
    signals: pages.map((_, idx) => ({
      needsOcr: scanPages.includes(idx),
      fullPageImage: scanPages.includes(idx),
      textLength: pages[idx].text.length,
      reasons: scanPages.includes(idx) ? ["scanned"] : [],
    })),
    liteParsePages: map,
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };
}

describe("CrossDocSearchIndex", () => {
  it("tokenizes non-spaced CJK text using Intl.Segmenter", () => {
    const tokens = segmentWords("東京都の報告書");
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    expect(tokens.join("")).toContain("東京");
  });

  it("ranks exact matches ahead of fuzzy matches and supports quoted phrases", () => {
    const src = makeSource("a", [
      makeParsedPage(0, "Invoice payment due net 30 days", [
        { text: "Invoice", x: 0.1 },
        { text: "payment", x: 0.2 },
        { text: "due", x: 0.3 },
        { text: "net", x: 0.4 },
        { text: "30", x: 0.5 },
        { text: "days", x: 0.6 },
      ]),
      makeParsedPage(1, "Quarterly summary report net 60", [
        { text: "Quarterly", x: 0.1 },
        { text: "summary", x: 0.2 },
        { text: "net", x: 0.3 },
        { text: "60", x: 0.4 },
      ]),
    ]);
    const groups: DocGroup[] = [
      {
        id: "g1",
        name: "Docs",
        colorToken: "#2A4BD7",
        pages: [
          { id: "p0", sourceId: "a", sourcePageIndex: 0, rotation: 0, redactions: [] },
          { id: "p1", sourceId: "a", sourcePageIndex: 1, rotation: 0, redactions: [] },
        ],
      },
    ];

    const idx = new CrossDocSearchIndex();
    idx.upsertSource(src);

    // Exact typo query triggers fuzzy match on page 0
    const fuzzy = idx.search("invocie", groups, { a: src });
    expect(fuzzy.orderedHits).toHaveLength(1);
    expect(fuzzy.orderedHits[0].pageId).toBe("p0");
    expect(fuzzy.orderedHits[0].matchType).toBe("fuzzy");

    // Quoted exact phrase matches only page 0
    const phrase = idx.search('"net 30"', groups, { a: src });
    expect(phrase.isPhrase).toBe(true);
    expect(phrase.orderedHits.map((h) => h.pageId)).toEqual(["p0"]);
    expect(phrase.orderedHits[0].highlightRects).toHaveLength(2);
  });

  it("projects search live over deleted pages and counts unsearched scans", () => {
    const src = makeSource(
      "b",
      [
        makeParsedPage(0, "Milestone alpha", [{ text: "Milestone", x: 0.1 }, { text: "alpha", x: 0.2 }]),
        makeParsedPage(1, "", []),
      ],
      [1]
    );
    const fullGroups: DocGroup[] = [
      {
        id: "g1",
        name: "Mixed",
        colorToken: "#9A6E22",
        pages: [
          { id: "p0", sourceId: "b", sourcePageIndex: 0, rotation: 0, redactions: [] },
          { id: "p1", sourceId: "b", sourcePageIndex: 1, rotation: 0, redactions: [] },
        ],
      },
    ];

    const idx = new CrossDocSearchIndex();
    const res1 = idx.search("Milestone", fullGroups, { b: src });
    expect(res1.orderedHits).toHaveLength(1);
    expect(res1.unsearchedScanCount).toBe(1);

    // Delete page 0: hit disappears without re-indexing
    const trimmedGroups: DocGroup[] = [
      { ...fullGroups[0], pages: [fullGroups[0].pages[1]] },
    ];
    const res2 = idx.search("Milestone", trimmedGroups, { b: src });
    expect(res2.orderedHits).toHaveLength(0);
    expect(res2.unsearchedScanCount).toBe(1);
  });

  it("finds CJK keywords inside multi-page text", () => {
    const src = makeSource("c", [
      makeParsedPage(0, "請求書番号 2026年 合計金額", [{ text: "請求書番号", x: 0.1 }]),
    ]);
    const groups: DocGroup[] = [
      {
        id: "g1",
        name: "JP",
        colorToken: "#1E7F57",
        pages: [{ id: "p0", sourceId: "c", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];
    const idx = new CrossDocSearchIndex();
    const res = idx.search("請求書", groups, { c: src });
    expect(res.orderedHits).toHaveLength(1);
  });

  it("indexes ocrOverlay on scanned pages for exact and fuzzy search with highlights", () => {
    const src = makeSource("scan", [makeParsedPage(0, "", [])], [0]);
    const beforeGroups: DocGroup[] = [
      {
        id: "g1",
        name: "ScanDoc",
        colorToken: "#2A4BD7",
        pages: [{ id: "p0", sourceId: "scan", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];
    const idx = new CrossDocSearchIndex();
    const before = idx.search("Quarterly", beforeGroups, { scan: src });
    expect(before.orderedHits).toHaveLength(0);
    expect(before.unsearchedScanCount).toBe(1);

    const ocrBox = { x: 0.12, y: 0.25, width: 0.45, height: 0.04 };
    const afterGroups: DocGroup[] = [
      {
        ...beforeGroups[0],
        pages: [
          {
            ...beforeGroups[0].pages[0],
            ocrOverlay: [{ text: "Quarterly receipt total 420", bbox: ocrBox, confidence: 0.96 }],
            ocrStale: false,
          },
        ],
      },
    ];

    const wordRect = { x: 0.12, y: 0.25, width: 0.45 / 4, height: 0.04 };
    const exact = idx.search("Quarterly", afterGroups, { scan: src });
    expect(exact.unsearchedScanCount).toBe(0);
    expect(exact.orderedHits).toHaveLength(1);
    expect(exact.orderedHits[0].highlightRects).toContainEqual(wordRect);

    const fuzzy = idx.search("Quartely", afterGroups, { scan: src });
    expect(fuzzy.orderedHits).toHaveLength(1);
    expect(fuzzy.orderedHits[0].matchType).toBe("fuzzy");
    expect(fuzzy.orderedHits[0].highlightRects).toContainEqual(wordRect);
  });

  it("counts image sources as unsearched scans and indexes their OCR overlay", () => {
    const imgSrc: SourceFile = {
      id: "img1",
      name: "scan-page.png",
      kind: "image",
      imageMime: "image/png",
      bytes: new Uint8Array(),
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };
    const groupsBefore: DocGroup[] = [
      {
        id: "g-img",
        name: "scan-page",
        colorToken: "#2A4BD7",
        pages: [{ id: "p-img", sourceId: "img1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];

    const idx = new CrossDocSearchIndex();
    const before = idx.search("INVOICE", groupsBefore, { img1: imgSrc });
    expect(before.unsearchedScanCount).toBe(1);
    expect(before.orderedHits).toHaveLength(0);

    // Also counts when query is empty so SearchBar shows the notice immediately
    const emptyQuery = idx.search("", groupsBefore, { img1: imgSrc });
    expect(emptyQuery.unsearchedScanCount).toBe(1);

    const ocrBox = { x: 0.1, y: 0.1, width: 0.6, height: 0.05 };
    const groupsAfter: DocGroup[] = [
      {
        ...groupsBefore[0],
        pages: [
          {
            ...groupsBefore[0].pages[0],
            ocrOverlay: [{ text: "SCANNED INVOICE 1042", bbox: ocrBox, confidence: 0.95 }],
            ocrStale: false,
          },
        ],
      },
    ];

    const exact = idx.search("INVOICE", groupsAfter, { img1: imgSrc });
    expect(exact.unsearchedScanCount).toBe(0);
    expect(exact.orderedHits).toHaveLength(1);
    const rect = exact.orderedHits[0].highlightRects[0];
    expect(rect.x).toBeCloseTo(0.3, 6);
    expect(rect.y).toBeCloseTo(0.1, 6);
    expect(rect.width).toBeCloseTo(0.2, 6);
    expect(rect.height).toBeCloseTo(0.05, 6);
  });
});
