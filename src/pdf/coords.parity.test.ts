// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { liteParseToSrc, normalizeRotation } from "./coords";
import type { Rotation, SrcRect } from "../state/types";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

interface WordHit {
  text: string;
  rect: SrcRect;
}

function pdfjsBoxToSrc(
  tx: number[],
  itemW: number,
  itemH: number,
  pageView: number[], // [x0, y0, x1, y1]
): SrcRect {
  const [vx0, vy0, vx1, vy1] = pageView;
  const vw = vx1 - vx0;
  const vh = vy1 - vy0;
  // pdf.js textItem.transform = [scaleX, skewY, skewX, scaleY, x, y] in unrotated PDF user space
  const x = tx[4];
  const yBaseline = tx[5];
  const h = Math.max(1, itemH || Math.abs(tx[3]) || 12);
  const w = Math.max(1, itemW || h);
  return {
    x: (x - vx0) / vw,
    y: 1 - (yBaseline + h * 0.8 - vy0) / vh,
    width: w / vw,
    height: h / vh,
  };
}

async function extractBoth(fixtureName: string) {
  const bytes = new Uint8Array(readFileSync(join(FIXTURES_DIR, fixtureName)));

  // LiteParse extraction
  const parser = new LiteParse({
    ocrEnabled: false,
    outputFormat: "json",
    emitWordBoxes: true,
    extractContentBounds: true,
  });
  const lpResult = await parser.parse(new Uint8Array(bytes));

  // pdf.js extraction
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;

  const pages = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const view = page.view; // effective CropBox (else MediaBox) [x0, y0, x1, y1]
    const intrinsic = normalizeRotation(page.rotate);
    const content = await page.getTextContent();
    const pdfjsHits: WordHit[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      pdfjsHits.push({
        text: item.str.trim(),
        rect: pdfjsBoxToSrc(item.transform, item.width, item.height, view),
      });
    }

    const lpPage = lpResult.pages[i];
    const lpHits: WordHit[] = [];
    for (const ti of lpPage.textItems) {
      if (ti.words && ti.words.length > 0) {
        for (const w of ti.words) {
          lpHits.push({
            text: w.text.trim(),
            rect: liteParseToSrc(
              { x: w.x, y: w.y, width: w.width, height: w.height },
              lpPage.width,
              lpPage.height,
              intrinsic
            ),
          });
        }
      } else if (ti.text.trim()) {
        lpHits.push({
          text: ti.text.trim(),
          rect: liteParseToSrc(
            { x: ti.x, y: ti.y, width: ti.width, height: ti.height },
            lpPage.width,
            lpPage.height,
            intrinsic
          ),
        });
      }
    }

    pages.push({
      pageIndex: i,
      intrinsic: intrinsic as Rotation,
      pdfjsView: view,
      lpSize: { width: lpPage.width, height: lpPage.height },
      lpContentBounds: lpPage.contentBounds,
      lpRawTextItems: lpPage.textItems.map((t) => ({
        text: t.text,
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
      })),
      pdfjsHits,
      lpHits,
    });
    page.cleanup();
  }
  await loadingTask.destroy();
  return pages;
}

describe("Checkpoint #1 — LiteParse vs pdf.js geometry parity", () => {
  beforeAll(async () => {
    const wasmBytes = readFileSync(
      join(process.cwd(), "node_modules", "@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm")
    );
    await initLiteParse({ module_or_path: wasmBytes });
  });

  const fixtureSpecs = [
    { name: "geom-rotations.pdf", markers: ["TOPLEFT", "CENTER", "BOTRIGHT"] },
    { name: "geom-nonzero-origin.pdf", markers: ["TOPLEFT", "CENTER", "BOTRIGHT"] },
    { name: "geom-cropped.pdf", markers: ["INSIDE_TL", "CENTER", "INSIDE_BR"] },
    { name: "geom-cropped-rotated.pdf", markers: ["INSIDE_TL", "CENTER", "INSIDE_BR"] },
  ];

  for (const spec of fixtureSpecs) {
    it(`matches pdf.js source-space positions on ${spec.name}`, async () => {
      const pages = await extractBoth(spec.name);
      for (const p of pages) {
        console.log(
          `\n[${spec.name} p${p.pageIndex + 1}] rot=${p.intrinsic} pdfjsView=${JSON.stringify(p.pdfjsView)} lpSize=${JSON.stringify(p.lpSize)} lpBounds=${JSON.stringify(p.lpContentBounds)}`
        );
        for (const marker of spec.markers) {
          const pj = p.pdfjsHits.find((h) => h.text.includes(marker));
          const lp = p.lpHits.find((h) => h.text.includes(marker));
          expect(pj, `pdf.js missing ${marker} on ${spec.name} p${p.pageIndex + 1}`).toBeDefined();
          expect(lp, `LiteParse missing ${marker} on ${spec.name} p${p.pageIndex + 1}`).toBeDefined();
          const dx = Math.abs(pj!.rect.x - lp!.rect.x);
          const dy = Math.abs(pj!.rect.y - lp!.rect.y);
          console.log(
            `  ${marker}: pj=(${pj!.rect.x.toFixed(4)}, ${pj!.rect.y.toFixed(4)}) lp=(${lp!.rect.x.toFixed(4)}, ${lp!.rect.y.toFixed(4)}) Δ=(${dx.toFixed(4)}, ${dy.toFixed(4)})`
          );
          expect(dx, `${spec.name} p${p.pageIndex + 1} ${marker} x mismatch`).toBeLessThan(0.03);
          expect(dy, `${spec.name} p${p.pageIndex + 1} ${marker} y mismatch`).toBeLessThan(0.03);
        }
      }
    });
  }
});
