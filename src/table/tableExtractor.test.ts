import { describe, expect, it } from "vitest";
import {
  extractTableFromRegion,
  formatTableCsv,
  formatTableHtml,
  formatTableLatex,
  formatTableMarkdown,
  latexEscape,
  rebucketWordsIntoGrid,
  type EditableTable,
} from "./tableExtractor";
import type { ParsedLitePage } from "../state/types";

describe("tableExtractor", () => {
  const sample: EditableTable = {
    rows: [
      ["Item", "Rate ($)", "Notes"],
      ['Widget, "Pro"', "100%", "A | B\nLine 2"],
      ["<tag> & 'q'", "a_b #1 ~ ^", "\\path{x}"],
    ],
    hasHeader: true,
    colSplits: [0.33, 0.66],
    rowSplits: [0.33, 0.66],
    source: "liteparse",
  };

  it("formats RFC 4180 CSV with proper quoting and escaping", () => {
    const csv = formatTableCsv(sample);
    expect(csv).toContain('"Widget, ""Pro"""');
    expect(csv).toContain('"A | B\nLine 2"');
  });

  it("formats aligned Markdown table escaping pipes and normalizing newlines", () => {
    const md = formatTableMarkdown(sample);
    expect(md).toContain("A \\| B Line 2");
    expect(md.split("\n")).toHaveLength(4);
    expect(md.split("\n")[1]).toMatch(/^\| -+ \| -+ \| -+ \|$/);
  });

  it("escapes all 10 LaTeX special characters and emits booktabs tabular", () => {
    const escaped = latexEscape("\\ { } % & $ _ # ~ ^");
    expect(escaped).toBe(
      "\\textbackslash{} \\{ \\} \\% \\& \\$ \\_ \\# \\textasciitilde{} \\textasciicircum{}"
    );
    const tex = formatTableLatex(sample);
    expect(tex).toContain("\\begin{tabular}{lll}");
    expect(tex).toContain("\\toprule");
    expect(tex).toContain("\\midrule");
    expect(tex).toContain("\\bottomrule");
    expect(tex).toContain("100\\%");
    expect(tex).toContain("a\\_b \\#1 \\textasciitilde{} \\textasciicircum{}");
    expect(tex).toContain("\\textbackslash{}path\\{x\\}");
  });

  it("formats semantic HTML table with thead/tbody and full entity escaping", () => {
    const html = formatTableHtml(sample);
    expect(html).toContain("<thead>");
    expect(html).toContain("<tbody>");
    expect(html).toContain("<th>Item</th>");
    expect(html).toContain("&lt;tag&gt; &amp; &#39;q&#39;");
  });

  it("extracts LiteParse table blocks and re-buckets words live when split lines move", () => {
    const parsedPage: ParsedLitePage = {
      pageIndex: 0,
      width: 600,
      height: 800,
      text: "ColA ColB 1 2",
      markdown: "",
      words: [],
      lines: [],
      figureBoxes: [],
      blocks: [
        {
          kind: "table",
          rect: { x: 0.1, y: 0.1, width: 0.6, height: 0.2 },
          header: [
            { text: "ColA", bbox: { x: 0.1, y: 0.1, width: 0.3, height: 0.1 } },
            { text: "ColB", bbox: { x: 0.4, y: 0.1, width: 0.3, height: 0.1 } },
          ],
          rows: [
            [
              { text: "1", bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 } },
              { text: "2", bbox: { x: 0.4, y: 0.2, width: 0.3, height: 0.1 } },
            ],
          ],
        },
      ],
    };

    const extracted = extractTableFromRegion(parsedPage, undefined, {
      x: 0.08,
      y: 0.08,
      width: 0.65,
      height: 0.25,
    });
    expect(extracted.source).toBe("liteparse");
    expect(extracted.hasHeader).toBe(true);
    expect(extracted.rows).toEqual([
      ["ColA", "ColB"],
      ["1", "2"],
    ]);

    const words = [
      { text: "A", rect: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 } },
      { text: "B", rect: { x: 0.45, y: 0.1, width: 0.1, height: 0.1 } },
      { text: "C", rect: { x: 0.8, y: 0.1, width: 0.1, height: 0.1 } },
    ];
    expect(rebucketWordsIntoGrid(words, [0.35, 0.7], [])).toEqual([["A", "B", "C"]]);
    expect(rebucketWordsIntoGrid(words, [0.65], [])).toEqual([["A B", "C"]]);
  });
});
