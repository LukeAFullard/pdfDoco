import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildEquationSvg,
  copyEquationForWord,
  formatLatexForCopy,
  renderLatexToMathML,
} from "./equationClipboard";

describe("equationClipboard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("converts LaTeX into valid Presentation MathML via Temml", () => {
    const mathml = renderLatexToMathML("\\frac{a^2 + b^2}{c}", true);
    expect(mathml).toContain("<math");
    expect(mathml).toContain('xmlns="http://www.w3.org/1998/Math/MathML"');
    expect(mathml).toContain("<mfrac>");
    expect(mathml).toContain("<msup>");
  });

  it("wraps LaTeX cleanly for plain, inline ($), and display ($$) copy", () => {
    expect(formatLatexForCopy(" E=mc^2 ", "plain")).toBe("E=mc^2");
    expect(formatLatexForCopy("E=mc^2", "inline")).toBe("$E=mc^2$");
    expect(formatLatexForCopy("E=mc^2", "display")).toBe("$$\nE=mc^2\n$$");
  });

  it("writes both text/html and text/plain MathML blobs for Microsoft Word paste", async () => {
    const written: Array<Record<string, unknown>> = [];
    class FakeClipboardItem {
      data: Record<string, unknown>;
      constructor(data: Record<string, unknown>) {
        this.data = data;
      }
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("navigator", {
      clipboard: {
        write: vi.fn(async (items: FakeClipboardItem[]) => {
          written.push(items[0].data);
        }),
      },
    });

    await copyEquationForWord("\\sqrt{x}", true);
    expect(written).toHaveLength(1);
    expect(Object.keys(written[0])).toEqual(expect.arrayContaining(["text/html", "text/plain"]));

    const htmlBlob = (await written[0]["text/html"]) as Blob;
    const htmlText = await htmlBlob.text();
    expect(htmlText).toContain("<math");
    expect(htmlText).toContain("<msqrt>");
  });

  it("emits self-contained SVG markup containing MathML", () => {
    const svg = buildEquationSvg("x + 1 = 2");
    expect(svg).toContain("<svg");
    expect(svg).toContain("<foreignObject");
    expect(svg).toContain("<math");
  });
});
