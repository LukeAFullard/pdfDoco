import { describe, expect, it } from "vitest";
import {
  computeAutoTrimVisualInsets,
  computeGhostUnionBounds,
  evaluateCropCollisions,
  ptToUnit,
  unitToPt,
} from "./smartCrop";
import type { PageRef, ParsedLitePage, SourceFile } from "../state/types";

function makeCropFixture(): { source: SourceFile; pages: PageRef[] } {
  const p0: ParsedLitePage = {
    pageIndex: 0,
    width: 600,
    height: 800,
    text: "Header\nBody 1",
    markdown: "",
    words: [],
    lines: [
      { text: "Header", rect: { x: 0.15, y: 0.04, width: 0.3, height: 0.02 }, isRunningBand: true },
      { text: "Body 1", rect: { x: 0.15, y: 0.25, width: 0.4, height: 0.03 }, isRunningBand: false },
    ],
    blocks: [],
    figureBoxes: [],
  };
  const p1: ParsedLitePage = {
    pageIndex: 1,
    width: 600,
    height: 800,
    text: "Header\nWide body",
    markdown: "",
    words: [],
    lines: [
      { text: "Header", rect: { x: 0.15, y: 0.04, width: 0.3, height: 0.02 }, isRunningBand: true },
      { text: "Wide body", rect: { x: 0.08, y: 0.5, width: 0.84, height: 0.03 }, isRunningBand: false },
    ],
    blocks: [],
    figureBoxes: [{ x: 0.1, y: 0.65, width: 0.8, height: 0.2 }],
  };
  const map = new Map<number, ParsedLitePage>([
    [0, p0],
    [1, p1],
  ]);
  const source: SourceFile = {
    id: "s1",
    name: "sample.pdf",
    kind: "pdf",
    bytes: new Uint8Array(),
    pageCount: 2,
    pages: [
      { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
      { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
    ],
    liteParsePages: map,
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };
  const pages: PageRef[] = [
    { id: "pg0", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
    { id: "pg1", sourceId: "s1", sourcePageIndex: 1, rotation: 0, redactions: [] },
  ];
  return { source, pages };
}

describe("smartCrop", () => {
  it("converts between pt, mm, and in accurately", () => {
    expect(ptToUnit(72, "in")).toBeCloseTo(1, 5);
    expect(unitToPt(25.4, "mm")).toBeCloseTo(72, 4);
    expect(ptToUnit(unitToPt(15, "mm"), "mm")).toBeCloseTo(15, 5);
  });

  it("classifies amber header/footer clips separately from red body/image clips", () => {
    const { source, pages } = makeCropFixture();
    // Crop top by 60 pt (0.075 > 0.04+0.02=0.06) -> clips header on both pages (amber)
    const headerOnly = evaluateCropCollisions(
      { top: 60, right: 0, bottom: 0, left: 0 },
      [
        { page: pages[0], pageNumber: 1 },
        { page: pages[1], pageNumber: 2 },
      ],
      "pg0",
      { s1: source }
    );
    expect(headerOnly.affectedHeaderPages).toHaveLength(2);
    expect(headerOnly.affectedBodyPages).toHaveLength(0);
    expect(headerOnly.amberBoxes).toHaveLength(1);
    expect(headerOnly.redBoxes).toHaveLength(0);

    // Crop left by 70 pt (0.1167) -> misses p1 body (x=0.15) but clips p2 wide body (x=0.08) + figure (x=0.1)
    const bodyClip = evaluateCropCollisions(
      { top: 0, right: 0, bottom: 0, left: 70 },
      [
        { page: pages[0], pageNumber: 1 },
        { page: pages[1], pageNumber: 2 },
      ],
      "pg1",
      { s1: source }
    );
    expect(bodyClip.affectedBodyPages).toEqual([
      { pageId: "pg1", pageNumber: 2, textClips: 1, imageClips: 1 },
    ]);
    expect(bodyClip.redBoxes).toHaveLength(2);
  });

  it("computes multi-page ghost union bounds and safe auto-trim insets", () => {
    const { source, pages } = makeCropFixture();
    const union = computeGhostUnionBounds(pages, { s1: source });
    expect(union).toBeDefined();
    expect(union!.x).toBeCloseTo(0.08, 4);
    expect(union!.y).toBeCloseTo(0.04, 4);
    expect(union!.x + union!.width).toBeCloseTo(0.92, 4);

    // Auto-trim with 12 pt padding must never clip body or figures
    const auto = computeAutoTrimVisualInsets(pages, { s1: source }, 12);
    expect(auto.left).toBeCloseTo(0.08 * 600 - 12, 1);
    const check = evaluateCropCollisions(
      auto,
      [
        { page: pages[0], pageNumber: 1 },
        { page: pages[1], pageNumber: 2 },
      ],
      "pg0",
      { s1: source }
    );
    expect(check.affectedBodyPages).toHaveLength(0);
    expect(check.affectedHeaderPages).toHaveLength(0);
  });

  it("protects vector graphics via contentBounds even when text/figure boxes are narrower", () => {
    const { source, pages } = makeCropFixture();
    // Simulate a vector chart extending far past text boxes on page 0
    source.liteParsePages.get(0)!.contentBounds = { x: 0.03, y: 0.1, width: 0.94, height: 0.8 };

    const auto = computeAutoTrimVisualInsets([pages[0]], { s1: source }, 12);
    expect(auto.left).toBeCloseTo(0.03 * 600 - 12, 1);

    const check = evaluateCropCollisions(
      { top: 0, right: 0, bottom: 0, left: 40 },
      [{ page: pages[0], pageNumber: 1 }],
      "pg0",
      { s1: source }
    );
    expect(check.affectedBodyPages).toHaveLength(1);
    expect(check.totalImageClips).toBe(1);
    expect(check.redBoxes.length).toBeGreaterThanOrEqual(1);
  });

  it("ignores full-page background contentBounds when text or figure boxes exist so Auto-Trim still trims", () => {
    const { source, pages } = makeCropFixture();
    // Simulate a full-page white background rectangle painted across the whole page
    source.liteParsePages.get(0)!.contentBounds = { x: 0, y: 0, width: 1, height: 1 };

    const auto = computeAutoTrimVisualInsets([pages[0]], { s1: source }, 12);
    expect(auto.left).toBeGreaterThan(20);
    expect(auto.right).toBeGreaterThan(20);

    const check = evaluateCropCollisions(
      { top: 10, right: 10, bottom: 10, left: 10 },
      [{ page: pages[0], pageNumber: 1 }],
      "pg0",
      { s1: source }
    );
    expect(check.affectedBodyPages).toHaveLength(0);
    expect(check.redBoxes).toHaveLength(0);
  });

  it("protects a vector chart via vectorBounds even when full-page background contentBounds is skipped", () => {
    const { source, pages } = makeCropFixture();
    // Both a full-page background fill AND a narrower vector chart extending wider than text
    source.liteParsePages.get(0)!.contentBounds = { x: 0, y: 0, width: 1, height: 1 };
    source.liteParsePages.get(0)!.vectorBounds = { x: 0.05, y: 0.1, width: 0.88, height: 0.75 };

    const auto = computeAutoTrimVisualInsets([pages[0]], { s1: source }, 12);
    // Trims past the full-page background, but stops at vectorBounds (0.05 * 600 - 12 = 18pt)
    expect(auto.left).toBeCloseTo(0.05 * 600 - 12, 1);

    const check = evaluateCropCollisions(
      { top: 0, right: 0, bottom: 0, left: 45 },
      [{ page: pages[0], pageNumber: 1 }],
      "pg0",
      { s1: source }
    );
    expect(check.affectedBodyPages).toHaveLength(1);
    expect(check.totalImageClips).toBeGreaterThanOrEqual(1);
    expect(check.redBoxes.length).toBeGreaterThanOrEqual(1);
  });
});
