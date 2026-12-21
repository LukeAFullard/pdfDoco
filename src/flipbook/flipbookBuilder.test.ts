import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import {
  buildFlipbookBundle,
  estimateFlipbookBytes,
  prepareFlipbookPages,
  SINGLE_HTML_SOFT_LIMIT_BYTES,
} from "./flipbookBuilder";
import { createFlipbookIndexHtml } from "./playerTemplate";
import type { DocGroup, SourceFile } from "../state/types";

function makeTestGroupAndSources(): { group: DocGroup; sources: Record<string, SourceFile> } {
  const src: SourceFile = {
    id: "s1",
    name: "brochure.pdf",
    kind: "pdf",
    bytes: new Uint8Array([1, 2, 3]),
    pageCount: 3,
    pages: [
      { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
      { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 0 },
      { box: { x: 0, y: 0, width: 600, height: 800 }, intrinsicRotation: 90 },
    ],
    links: [
      [
        { rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 }, uri: "https://example.com" },
        { rect: { x: 0.1, y: 0.2, width: 0.2, height: 0.05 }, destPageIndex: 1 }, // deleted!
        { rect: { x: 0.1, y: 0.3, width: 0.2, height: 0.05 }, destPageIndex: 2 }, // remaps to page 2!
      ],
      [],
      [],
    ],
    liteParsePages: new Map([
      [
        0,
        {
          pageIndex: 0,
          width: 600,
          height: 800,
          text: "Welcome",
          markdown: "Welcome",
          words: [{ text: "Welcome", rect: { x: 0.1, y: 0.05, width: 0.2, height: 0.04 }, lineIndex: 0 }],
          lines: [],
          blocks: [],
          figureBoxes: [],
        },
      ],
    ]),
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };

  // Delete source page index 1, leaving source pages 0 and 2
  const group: DocGroup = {
    id: "g1",
    name: "My Brochure",
    colorToken: "#2A4BD7",
    pages: [
      { id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] },
      { id: "p3", sourceId: "s1", sourcePageIndex: 2, rotation: 0, redactions: [] },
    ],
  };

  return { group, sources: { s1: src } };
}

describe("flipbookBuilder", () => {
  it("remaps internal links when a page is deleted and drops links targeting deleted pages", () => {
    const { group, sources } = makeTestGroupAndSources();
    const prepared = prepareFlipbookPages(group, sources);
    expect(prepared).toHaveLength(2);
    expect(prepared[0].links).toHaveLength(2);
    expect(prepared[0].links[0].href).toBe("https://example.com");
    expect(prepared[0].links[1].targetPage).toBe(2); // source page 2 -> flipbook page 2
    expect(prepared[0].textSpans[0].text).toBe("Welcome");
    // Page 2 has intrinsic rotation 90°, so width/height swap -> aspect 800/600
    expect(prepared[1].aspectRatio).toBeCloseTo(800 / 600, 3);
  });

  it("omits og:image when hostingUrl is empty and emits absolute URLs when provided", () => {
    const baseCfg = {
      title: "Annual Report",
      bgColor: "#F2F4F7",
      isDark: false,
      pages: [{ pageNumber: 1, aspectRatio: 0.75, src: "pages/page-001.webp", links: [], textSpans: [] }],
      includeSearchText: true,
      includeDownloadPdf: false,
      inlineAssets: false,
    };

    const htmlNoUrl = createFlipbookIndexHtml(baseCfg);
    expect(htmlNoUrl).not.toContain("og:image");
    expect(htmlNoUrl).not.toContain("og:url");

    const htmlWithUrl = createFlipbookIndexHtml({
      ...baseCfg,
      hostingUrl: "https://mysite.org/report/",
    });
    expect(htmlWithUrl).toContain('property="og:url" content="https://mysite.org/report/"');
    expect(htmlWithUrl).toContain(
      'property="og:image" content="https://mysite.org/report/pages/page-001.webp"'
    );
  });

  it("packages ZIP bundle with player assets, WebP pages, README, and optional PDF", async () => {
    const { group, sources } = makeTestGroupAndSources();
    const bundle = await buildFlipbookBundle({
      group,
      sources,
      title: "My Brochure",
      bgColor: "#16202B",
      quality: "balanced",
      includeSearchText: true,
      includeDownloadPdf: true,
      singleFile: false,
      hostingUrl: "https://docs.example.com/b",
      renderPageImage: async () => ({ bytes: new Uint8Array([82, 73, 70, 70]), mime: "image/webp" }),
      buildDownloadPdfBytes: async () => new Uint8Array([37, 80, 68, 70]),
    });

    expect(bundle.mime).toBe("application/zip");
    expect(bundle.filename).toBe("my-brochure-flipbook.zip");
    const unzipped = unzipSync(bundle.bytes);
    expect(Object.keys(unzipped)).toEqual(
      expect.arrayContaining([
        "index.html",
        "player.css",
        "player.js",
        "pages/page-001.webp",
        "pages/page-002.webp",
        "my-brochure.pdf",
        "README.txt",
      ])
    );
    expect(strFromU8(unzipped["README.txt"])).toContain("https://docs.example.com/b/");
  });

  it("builds single-file HTML bundle and flags >25 MB soft warning threshold", async () => {
    const { group, sources } = makeTestGroupAndSources();
    const bundle = await buildFlipbookBundle({
      group,
      sources,
      title: "Tiny Deck",
      bgColor: "#ffffff",
      quality: "small",
      includeSearchText: false,
      includeDownloadPdf: false,
      singleFile: true,
      renderPageImage: async () => ({ bytes: new Uint8Array([1, 2, 3, 4]), mime: "image/webp" }),
    });

    expect(bundle.mime).toBe("text/html");
    const html = strFromU8(bundle.bytes);
    expect(html).toContain("data:image/webp;base64,");
    expect(html).toContain("PageFlip");

    const big = estimateFlipbookBytes(120, "sharp", true, 0);
    expect(big.bytes).toBeGreaterThan(SINGLE_HTML_SOFT_LIMIT_BYTES);
    expect(big.exceedsSingleHtmlSoftLimit).toBe(true);
  });
});
