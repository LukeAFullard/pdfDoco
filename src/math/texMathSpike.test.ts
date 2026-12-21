// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts, rgb } from "@cantoo/pdf-lib";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";

/**
 * Checkpoint #2 spike: checks whether LiteParse WASM v2.26.0 emits recovered LaTeX
 * inside its `markdown` output for a PDF containing Computer Modern math font names
 * (/CMMI10, /CMR10) or standard fraction/equation layouts.
 */
describe("Checkpoint #2: LiteParse tex_math spike", () => {
  it("records whether LiteParse v2.26.0 emits LaTeX in markdown output", async () => {
    const doc = await PDFDocument.create();
    const cmr = await doc.embedFont(StandardFonts.TimesRoman);
    const cmmi = await doc.embedFont(StandardFonts.TimesRomanItalic);
    // Attempt to alias font BaseFont names to resemble TeX output
    cmr.ref && doc.context.lookup(cmr.ref) && (doc.context.lookup(cmr.ref) as any).set(PDFName.of("BaseFont"), PDFName.of("CMR10"));
    cmmi.ref && doc.context.lookup(cmmi.ref) && (doc.context.lookup(cmmi.ref) as any).set(PDFName.of("BaseFont"), PDFName.of("CMMI10"));

    const page = doc.addPage([400, 300]);
    page.drawText("E", { x: 80, y: 200, size: 14, font: cmmi, color: rgb(0, 0, 0) });
    page.drawText("= mc", { x: 92, y: 200, size: 14, font: cmr, color: rgb(0, 0, 0) });
    page.drawText("2", { x: 124, y: 206, size: 9, font: cmr, color: rgb(0, 0, 0) });
    page.drawText("a", { x: 200, y: 210, size: 12, font: cmmi, color: rgb(0, 0, 0) });
    page.drawText("b", { x: 200, y: 190, size: 12, font: cmmi, color: rgb(0, 0, 0) });

    const bytes = await doc.save();

    const wasmBytes = readFileSync(
      join(process.cwd(), "node_modules", "@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm")
    );
    await initLiteParse({ module_or_path: wasmBytes });
    const lp = new LiteParse({
      ocrEnabled: false,
      outputFormat: "markdown",
      extractBlocks: true,
    });
    const res = await lp.parse(bytes);
    const md = res.pages[0]?.markdown ?? "";
    const hasLatexFrac = /\\frac|\$\$|\^\{?2\}?/.test(md);
    // Log exact output for Checkpoint #2 record
    console.log(`[Checkpoint #2 tex_math spike] markdown=${JSON.stringify(md)} hasLatex=${hasLatexFrac}`);
    expect(typeof md).toBe("string");
  });
});
