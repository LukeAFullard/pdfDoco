import temml from "temml";

export type LatexWrap = "plain" | "inline" | "display";

/**
 * Converts LaTeX into clean Presentation MathML via Temml (MIT, zero external calls).
 */
export function renderLatexToMathML(latex: string, displayMode = true): string {
  return temml.renderToString(latex, {
    displayMode,
    xml: true,
    throwOnError: false,
  });
}

export function formatLatexForCopy(latex: string, wrap: LatexWrap): string {
  const trimmed = latex.trim();
  if (!trimmed) return "";
  if (wrap === "inline") return `$${trimmed}$`;
  if (wrap === "display") return `$$\n${trimmed}\n$$`;
  return trimmed;
}

/**
 * Writes Presentation MathML (wrapped in minimal HTML + plain fallback) so
 * Microsoft Word converts it straight into a native editable Equation object.
 * Uses Promise-valued ClipboardItem blobs to satisfy Safari gesture rules.
 */
export async function copyEquationForWord(latex: string, displayMode = true): Promise<void> {
  const mathml = renderLatexToMathML(latex, displayMode);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${mathml}</body></html>`;

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": Promise.resolve(new Blob([html], { type: "text/html" })),
        "text/plain": Promise.resolve(new Blob([mathml], { type: "text/plain" })),
      }),
    ]);
  } else {
    await navigator.clipboard.writeText(mathml);
  }
}

/**
 * Builds a self-contained SVG document wrapping Temml Presentation MathML inside
 * <foreignObject> for clean SVG downloads.
 */
export function buildEquationSvg(latex: string, displayMode = true): string {
  const mathml = renderLatexToMathML(latex, displayMode);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="120" viewBox="0 0 520 120">`,
    `  <foreignObject width="100%" height="100%">`,
    `    <div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;align-items:center;justify-content:center;height:100%;font-size:22px;color:#16202b;">`,
    `      ${mathml}`,
    `    </div>`,
    `  </foreignObject>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Copies a crisp high-DPI transparent PNG onto the clipboard for pasting into
 * Google Docs / Slides (falls back to PNG download when ClipboardItem image/png is unsupported).
 */
export async function copyCanvasPng(
  canvas: HTMLCanvasElement,
  fallbackFilename = "equation.png"
): Promise<"copied" | "fallback-download"> {
  const pngPromise = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encode failed"))),
      "image/png"
    );
  });

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
    return "copied";
  }

  const blob = await pngPromise;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: fallbackFilename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "fallback-download";
}
