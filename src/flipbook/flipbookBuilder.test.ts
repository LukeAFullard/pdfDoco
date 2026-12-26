import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import {
  buildFlipbookBundle,
  buildFlipbookContents,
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

  it("drops words, OCR lines, stale OCR, and links under redaction boxes and blocks unsafe URLs", () => {
    const { group, sources } = makeTestGroupAndSources();
    sources.s1.links![0].push(
      { rect: { x: 0.4, y: 0.1, width: 0.2, height: 0.05 }, uri: "javascript:alert(1)" },
      { rect: { x: 0.4, y: 0.2, width: 0.2, height: 0.05 }, uri: "data:text/html,hi" },
      { rect: { x: 0.4, y: 0.3, width: 0.2, height: 0.05 }, uri: "mailto:hello@example.com" },
      { rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.05 }, uri: "http://example.org" }
    );
    sources.s1.liteParsePages.get(0)!.words.push({
      text: "SecretWord",
      rect: { x: 0.12, y: 0.11, width: 0.15, height: 0.03 },
      lineIndex: 1,
    });
    // Redact over https://example.com AND SecretWord
    group.pages[0].redactions = [{ x: 0.1, y: 0.1, width: 0.2, height: 0.05 }];

    const prepared = prepareFlipbookPages(group, sources);
    expect(prepared[0].textSpans.map((t) => t.text)).toEqual(["Welcome"]);
    expect(prepared[0].links.map((l) => l.href ?? `p:${l.targetPage}`)).toEqual([
      "p:2",
      "mailto:hello@example.com",
      "http://example.org",
    ]);

    // Verify playerTemplate also strips javascript: URLs even if passed directly
    const html = createFlipbookIndexHtml({
      title: "Safe Test",
      bgColor: "#ffffff",
      isDark: false,
      pages: [
        {
          pageNumber: 1,
          aspectRatio: 0.75,
          src: "pages/page-001.webp",
          links: [
            { xPct: 1, yPct: 1, wPct: 10, hPct: 5, href: "javascript:alert(1)" },
            { xPct: 1, yPct: 10, wPct: 10, hPct: 5, href: "https://ok.example" },
          ],
          textSpans: [],
        },
      ],
      includeSearchText: true,
      includeDownloadPdf: false,
      inlineAssets: false,
    });
    expect(html).not.toContain("javascript:");
    expect(html).toContain("https://ok.example");

    // Stale OCR must be dropped; fresh OCR lines touching redaction must be dropped
    group.pages[0].ocrOverlay = [
      { text: "Redacted OCR line", bbox: { x: 0.1, y: 0.11, width: 0.5, height: 0.03 }, confidence: 0.9 },
      { text: "Public OCR line", bbox: { x: 0.1, y: 0.6, width: 0.5, height: 0.03 }, confidence: 0.9 },
    ];
    group.pages[0].ocrStale = false;
    expect(prepareFlipbookPages(group, sources)[0].textSpans.map((s) => s.text)).toEqual([
      "Public OCR line",
    ]);

    group.pages[0].ocrStale = true;
    expect(prepareFlipbookPages(group, sources)[0].textSpans).toEqual([]);
  });

  it("builds Contents from bookmarks, pointing at surviving pages", () => {
    const { group, sources } = makeTestGroupAndSources();
    sources.s1.outline = [
      { title: "Welcome", sourcePageIndex: 0, children: [] },
      // Source page 1 was deleted: the entry goes, its child keeps the section
      {
        title: "Deleted section",
        sourcePageIndex: 1,
        children: [{ title: "Rotated chart", sourcePageIndex: 2, children: [] }],
      },
      { title: "Unresolved", sourcePageIndex: null, children: [] },
    ];
    expect(buildFlipbookContents(group, sources)).toEqual([
      { title: "Welcome", page: 1, children: [] },
      {
        title: "Deleted section",
        page: 2,
        children: [{ title: "Rotated chart", page: 2, children: [] }],
      },
    ]);
  });

  it("leaves bookmarks that name redacted text out of Contents", () => {
    const { group, sources } = makeTestGroupAndSources();
    sources.s1.outline = [
      { title: "Welcome", sourcePageIndex: 0, children: [] },
      { title: "Letter to Jordan Ellis", sourcePageIndex: 2, children: [] },
    ];
    sources.s1.liteParsePages.get(0)!.words.push(
      { text: "Jordan", rect: { x: 0.5, y: 0.5, width: 0.1, height: 0.03 }, lineIndex: 2 },
      { text: "Ellis", rect: { x: 0.61, y: 0.5, width: 0.08, height: 0.03 }, lineIndex: 2 }
    );
    group.pages[0].redactions = [{ x: 0.49, y: 0.49, width: 0.22, height: 0.05 }];
    expect(buildFlipbookContents(group, sources).map((t) => t.title)).toEqual(["Welcome"]);

    // A redacted page whose text was never read: no Contents rather than a risky list
    sources.s1.liteParsePages = new Map();
    expect(buildFlipbookContents(group, sources)).toEqual([]);
  });

  it("stores each page image once and renders the Contents panel", async () => {
    const { group, sources } = makeTestGroupAndSources();
    sources.s1.outline = [{ title: "Welcome <b>", sourcePageIndex: 0, children: [] }];
    const bundle = await buildFlipbookBundle({
      group,
      sources,
      title: "Deck",
      bgColor: "#ffffff",
      quality: "small",
      includeSearchText: true,
      includeDownloadPdf: false,
      singleFile: true,
      renderPageImage: async () => ({ bytes: new Uint8Array([9, 8, 7, 6]), mime: "image/webp" }),
    });
    const html = strFromU8(bundle.bytes);
    const uri = "data:image/webp;base64,CQgHBg==";
    // Two pages, each image once: thumbnails reuse the page's data-src at run time
    expect(html.split(uri).length - 1).toBe(2);
    expect(html).toContain('id="fb-toc"');
    expect(html).toContain('data-goto-page="1"><span>Welcome &lt;b&gt;</span>');
    expect(html).toContain('id="fb-view-btn"');
    expect(html).toContain('id="fb-page-input"');

    const noToc = createFlipbookIndexHtml({
      title: "Plain",
      bgColor: "#ffffff",
      isDark: false,
      pages: [{ pageNumber: 1, aspectRatio: 0.75, src: "pages/page-001.webp", links: [], textSpans: [] }],
      includeSearchText: false,
      includeDownloadPdf: false,
      inlineAssets: false,
    });
    expect(noToc).not.toContain('id="fb-toc"');
    expect(noToc).not.toContain('id="fb-search"');
  });

  it("encodes single-file HTML without trailing buffer padding and uses Blob download for embedded PDFs", async () => {
    const { group, sources } = makeTestGroupAndSources();
    const bundle = await buildFlipbookBundle({
      group,
      sources,
      title: "Café Report — Q4 ✓",
      bgColor: "#ffffff",
      quality: "small",
      includeSearchText: false,
      includeDownloadPdf: true,
      singleFile: true,
      renderPageImage: async () => ({ bytes: new Uint8Array([1, 2, 3, 4]), mime: "image/webp" }),
      buildDownloadPdfBytes: async () => new Uint8Array([37, 80, 68, 70]),
    });

    expect(bundle.bytes.byteOffset).toBe(0);
    expect(bundle.bytes.byteLength).toBe(bundle.bytes.buffer.byteLength);
    const html = strFromU8(bundle.bytes);
    expect(html).toContain('id="fb-download"');
    expect(html).toContain("URL.createObjectURL");
    expect(html).toContain("data:application/pdf;base64,");
  });
});
