import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";

const PAGE_COUNT = 10;
const PAYLOAD_PER_PAGE = 20.5 * 1024 * 1024; // ~205 MiB total (incompressible random bytes)
const MIN_BYTES = 200 * 1024 * 1024;

const rssMb = () => `${(process.memoryUsage().rss / (1024 * 1024)).toFixed(1)} MiB`;

async function buildLargePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  // Fill with incompressible pseudo-random bytes so PDF stays > 200 MiB on disk/in memory
  for (let i = 0; i < PAGE_COUNT; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Stress 200MB page ${i + 1} of ${PAGE_COUNT}`, {
      x: 72,
      y: 720,
      size: 16,
      font,
    });
    const blob = randomBytes(Math.ceil(PAYLOAD_PER_PAGE));
    const streamRef = doc.context.register(doc.context.stream(blob));
    page.node.set(
      doc.context.obj("PDFDocoStressPayload"),
      streamRef
    );
  }
  return await doc.save({ useObjectStreams: false });
}

const t0 = performance.now();
console.log(`Building >200 MiB PDF (${PAGE_COUNT} pages x 20.5 MiB random streams)...`);
const bytes = await buildLargePdf();
const buildMs = Math.round(performance.now() - t0);
const sizeMb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
console.log(`  built ${sizeMb} MiB in ${buildMs} ms (RSS: ${rssMb()})`);

if (bytes.byteLength < MIN_BYTES) {
  throw new Error(`Expected >= 200 MiB PDF, got ${sizeMb} MiB`);
}

// 1. Test LiteParse WASM batched session (exercising > 50 MiB batch path)
const wasmBytes = readFileSync(
  join(
    process.cwd(),
    "node_modules",
    "@llamaindex",
    "liteparse-wasm",
    "pkg",
    "liteparse_wasm_bg.wasm"
  )
);
await initLiteParse({ module_or_path: wasmBytes });

const tParse = performance.now();
const parser = new LiteParse({ ocrEnabled: false, outputFormat: "json" });
let parsedPages = 0;
let batches = 0;
try {
  const session = await parser.openBatchSession(bytes, 5);
  try {
    while (true) {
      const batch = await session.nextBatch();
      if (!batch) break;
      batches++;
      for (const pg of batch.result.pages) {
        parsedPages++;
        const expected = `Stress 200MB page ${pg.pageNum}`;
        if (!pg.text.includes(expected)) {
          throw new Error(`Page ${pg.pageNum} missing expected text "${expected}"`);
        }
      }
    }
  } finally {
    session.free();
  }
} finally {
  parser.free();
}
console.log(
  `  LiteParse openBatchSession: ${parsedPages} pages in ${batches} batches, ${Math.round(
    performance.now() - tParse
  )} ms (RSS: ${rssMb()})`
);
if (parsedPages !== PAGE_COUNT) {
  throw new Error(`Expected ${PAGE_COUNT} parsed pages, got ${parsedPages}`);
}

// 2. Test @cantoo/pdf-lib load + single-batch copyPages export
const tExport = performance.now();
const loaded = await PDFDocument.load(bytes);
const outDoc = await PDFDocument.create();
const indices = Array.from({ length: loaded.getPageCount() }, (_, i) => i);
const copied = await outDoc.copyPages(loaded, indices);
for (const p of copied) outDoc.addPage(p);
const outBytes = await outDoc.save({ useObjectStreams: true });
const outDocVerify = await PDFDocument.load(outBytes);
console.log(
  `  pdf-lib copyPages export: ${outDocVerify.getPageCount()} pages, ${(
    outBytes.byteLength /
    (1024 * 1024)
  ).toFixed(1)} MiB in ${Math.round(performance.now() - tExport)} ms (RSS: ${rssMb()})`
);
if (outDocVerify.getPageCount() !== PAGE_COUNT) {
  throw new Error(`Expected ${PAGE_COUNT} exported pages, got ${outDocVerify.getPageCount()}`);
}

console.log(`OK: 200 MB stress test passed in ${Math.round(performance.now() - t0)} ms.`);
