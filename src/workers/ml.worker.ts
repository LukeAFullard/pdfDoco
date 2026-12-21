import * as ort from "onnxruntime-web";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import ortMjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { PaddleOcrService } from "ppu-paddle-ocr/web";
import { FormulaService } from "../vendor/ppu-paddle-ocr/formula/formula.service.js";
import { parseFormulaTokenizer } from "../vendor/ppu-paddle-ocr/formula/tokenizer.js";
import { TableService, SLANET_SIZE } from "../vendor/ppu-paddle-ocr/table/table.service.js";
import type { CoreCanvas, PlatformProvider } from "../vendor/ppu-paddle-ocr/platform";
import type { ModelPackId } from "../ml/modelRegistry";
import type { OcrLine, SrcRect } from "../state/types";

// Pin local Vite-bundled ONNX Runtime WASM artifacts (15 MB < 25 MiB Cloudflare Pages cap, zero CDN calls).
// Also overrides the jsDelivr fallback set by ppu-paddle-ocr/web/platform.web.js on import.
ort.env.wasm.wasmPaths = {
  wasm: ortWasmUrl,
  mjs: ortMjsUrl,
};
// Auto-enable multi-threaded WASM SIMD when crossOriginIsolated (COOP/COEP); single-threaded works everywhere.
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, Math.max(1, navigator.hardwareConcurrency || 1))
  : 1;

const workerPlatform: PlatformProvider = {
  ort,
  createCanvas(width: number, height: number): CoreCanvas {
    return new OffscreenCanvas(Math.max(1, width), Math.max(1, height)) as unknown as CoreCanvas;
  },
};

async function createSessionSafe(bytes: ArrayBuffer): Promise<ort.InferenceSession> {
  // Always use the WASM EP to match the pinned non-JSEP ort-wasm-simd-threaded.wasm binary (15 MB).
  return ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
  });
}

async function pngBytesToOffscreenCanvas(pngBytes: ArrayBuffer): Promise<OffscreenCanvas> {
  const blob = new Blob([pngBytes], { type: "image/png" });
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

let cachedOcrPack: ModelPackId | null = null;
let cachedOcrService: PaddleOcrService | null = null;
let cachedTableService: TableService | null = null;
let cachedFormulaService: FormulaService | null = null;

async function ensureOcrService(
  packId: ModelPackId,
  assets: Record<string, ArrayBuffer>
): Promise<PaddleOcrService> {
  if (cachedOcrService && cachedOcrPack === packId) return cachedOcrService;
  if (cachedOcrService) {
    try {
      await cachedOcrService.destroy();
    } catch {
      // ignore
    }
    cachedOcrService = null;
  }
  const service = new PaddleOcrService({
    model: {
      detection: assets.det,
      recognition: assets.rec,
      charactersDictionary: assets.dict,
    },
    session: {
      executionProviders: ["wasm"],
    },
  });
  await service.initialize();
  cachedOcrService = service;
  cachedOcrPack = packId;
  return service;
}

async function ensureTableService(assets: Record<string, ArrayBuffer>): Promise<TableService> {
  if (cachedTableService) return cachedTableService;
  const session = await createSessionSafe(assets.table);
  cachedTableService = new TableService(workerPlatform, session, SLANET_SIZE);
  return cachedTableService;
}

async function ensureFormulaService(assets: Record<string, ArrayBuffer>): Promise<FormulaService> {
  if (cachedFormulaService) return cachedFormulaService;
  const [encoder, first, next] = await Promise.all([
    createSessionSafe(assets.encoder),
    createSessionSafe(assets.decoder),
    createSessionSafe(assets.decoderWithPast),
  ]);
  const tokenizer = parseFormulaTokenizer(assets.tokenizer);
  cachedFormulaService = new FormulaService(
    workerPlatform,
    encoder,
    { kind: "cached", first, next },
    tokenizer
  );
  return cachedFormulaService;
}

export type MlWorkerRequest =
  | {
      id: number;
      type: "recognizeOcr";
      packId: ModelPackId;
      imagePng: ArrayBuffer;
      assets?: Record<string, ArrayBuffer>;
    }
  | {
      id: number;
      type: "recognizeTable";
      imagePng: ArrayBuffer;
      assets?: Record<string, ArrayBuffer>;
    }
  | {
      id: number;
      type: "recognizeFormula";
      imagePng: ArrayBuffer;
      assets?: Record<string, ArrayBuffer>;
    };

export interface SlanetCellOut {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  header: boolean;
  bbox: SrcRect;
}

export type MlWorkerResponse =
  | { id: number; ok: true; type: "recognizeOcr"; lines: OcrLine[] }
  | { id: number; ok: true; type: "recognizeTable"; cells: SlanetCellOut[]; score: number }
  | { id: number; ok: true; type: "recognizeFormula"; latex: string; confidence: number; truncated: boolean }
  | { id: number; ok: false; error: string };

self.onmessage = async (event: MessageEvent<MlWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "recognizeOcr") {
      if (!cachedOcrService || cachedOcrPack !== msg.packId) {
        if (!msg.assets) throw new Error("Missing cached OCR model assets");
        await ensureOcrService(msg.packId, msg.assets);
      }
      const canvas = await pngBytesToOffscreenCanvas(msg.imagePng);
      const w = Math.max(1, canvas.width);
      const h = Math.max(1, canvas.height);
      const res = await cachedOcrService!.recognize(msg.imagePng.slice(0), { flatten: true });
      const lines: OcrLine[] = res.results.map((r) => ({
        text: r.text,
        bbox: {
          x: Math.max(0, Math.min(1, r.box.x / w)),
          y: Math.max(0, Math.min(1, r.box.y / h)),
          width: Math.max(0, Math.min(1, r.box.width / w)),
          height: Math.max(0, Math.min(1, r.box.height / h)),
        },
        confidence: r.confidence,
      }));
      const reply: MlWorkerResponse = { id: msg.id, ok: true, type: "recognizeOcr", lines };
      self.postMessage(reply);
      return;
    }

    if (msg.type === "recognizeTable") {
      if (!cachedTableService) {
        if (!msg.assets) throw new Error("Missing cached SLANet_plus model assets");
        await ensureTableService(msg.assets);
      }
      const canvas = await pngBytesToOffscreenCanvas(msg.imagePng);
      const w = Math.max(1, canvas.width);
      const h = Math.max(1, canvas.height);
      const structure = await cachedTableService!.run(canvas as unknown as CoreCanvas, {
        x: 0,
        y: 0,
        width: w,
        height: h,
      });
      const cells: SlanetCellOut[] = structure.cells.map((c) => ({
        row: c.row,
        column: c.column,
        rowSpan: c.rowSpan,
        columnSpan: c.columnSpan,
        header: c.header,
        bbox: {
          x: Math.max(0, Math.min(1, c.box.x / w)),
          y: Math.max(0, Math.min(1, c.box.y / h)),
          width: Math.max(0, Math.min(1, c.box.width / w)),
          height: Math.max(0, Math.min(1, c.box.height / h)),
        },
      }));
      const reply: MlWorkerResponse = {
        id: msg.id,
        ok: true,
        type: "recognizeTable",
        cells,
        score: structure.score,
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === "recognizeFormula") {
      if (!cachedFormulaService) {
        if (!msg.assets) throw new Error("Missing cached pix2text-mfr-int8 model assets");
        await ensureFormulaService(msg.assets);
      }
      const canvas = await pngBytesToOffscreenCanvas(msg.imagePng);
      const result = await cachedFormulaService!.run(canvas as unknown as CoreCanvas, {
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
      });
      const reply: MlWorkerResponse = {
        id: msg.id,
        ok: true,
        type: "recognizeFormula",
        latex: result.latex,
        confidence: result.confidence,
        truncated: result.latex.trim().length === 0,
      };
      self.postMessage(reply);
    }
  } catch (err: unknown) {
    const reply: MlWorkerResponse = {
      id: msg.id,
      ok: false,
      error: (err as Error)?.message || "ML worker inference failed",
    };
    self.postMessage(reply);
  }
};
