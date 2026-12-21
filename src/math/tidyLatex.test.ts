import { describe, expect, it } from "vitest";
import { tidyModelLatex } from "./tidyLatex";
import { renderLatexToMathML } from "./equationClipboard";

describe("tidyModelLatex", () => {
  const cases: Array<[string, string]> = [
    ["x = \\frac { - b \\pm \\sqrt { b ^ { 2 } - 4 a c } } { 2 a }", "x = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}"],
    ["E = m c ^ { 2 }", "E = mc^{2}"],
    ["f ( x ) = \\frac { a + b } { c }", "f(x) = \\frac{a + b}{c}"],
    ["\\sum _ { i \\ = 1 } ^ { n } x _ { i } = 1", "\\sum_{i = 1}^{n}x_{i} = 1"],
    ["\\int _ { 0 } ^ { \\infty } e ^ { - x ^ { 2 } } d x", "\\int_{0}^{\\infty}e^{-x^{2}}dx"],
  ];

  it.each(cases)("joins model tokens: %s", (raw, expected) => {
    expect(tidyModelLatex(raw)).toBe(expected);
  });

  it("keeps the space TeX needs between a command and a letter", () => {
    expect(tidyModelLatex("\\pm b")).toBe("\\pm b");
    expect(tidyModelLatex("\\alpha x")).toBe("\\alpha x");
    expect(tidyModelLatex("\\mathrm { d } x")).toBe("\\mathrm{d}x");
  });

  it("returns an empty string for empty output", () => {
    expect(tidyModelLatex("   ")).toBe("");
  });

  it("produces LaTeX that renders without errors", () => {
    for (const [raw] of cases) {
      const mathml = renderLatexToMathML(tidyModelLatex(raw), true);
      expect(mathml).toContain("<math");
      expect(mathml).not.toMatch(/merror|ParseError/);
    }
  });
});
