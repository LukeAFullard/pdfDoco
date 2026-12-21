import type { ModelPackId } from "./modelRegistry";
import { loadCachedModelPack } from "./modelStore";
import type { MlWorkerResponse, SlanetCellOut } from "../workers/ml.worker";
import type { OcrLine } from "../state/types";
import { tidyModelLatex } from "../math/tidyLatex";

let worker: Worker | null = null;
let loadedOcrPack: ModelPackId | null = null;
let loadedTable = false;
let loadedFormula = false;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (v: MlWorkerResponse) => void; reject: (e: Error) => void }
>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("../workers/ml.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<MlWorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg);
      else entry.reject(new Error(msg.error));
    };
    worker.onerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(new Error(err.message || "ML worker crashed"));
      }
      pending.clear();
      worker = null;
      loadedOcrPack = null;
      loadedTable = false;
      loadedFormula = false;
    };
  }
  return worker;
}

export async function recognizeOcrInWorker(
  imagePng: Uint8Array,
  packId: ModelPackId = "pp-ocrv6-tiny",
  signal?: AbortSignal
): Promise<OcrLine[]> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const assets = loadedOcrPack === packId ? undefined : await loadCachedModelPack(packId);
  const id = nextId++;
  const copy = imagePng.slice().buffer;
  const transfer: Transferable[] = [copy];
  if (assets) {
    for (const buf of Object.values(assets)) transfer.push(buf);
  }

  const res = await new Promise<MlWorkerResponse>((resolve, reject) => {
    const onAbort = () => {
      pending.delete(id);
      terminateMlWorker();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    pending.set(id, {
      resolve: (v) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(v);
      },
      reject: (e) => {
        signal?.removeEventListener("abort", onAbort);
        reject(e);
      },
    });
    getWorker().postMessage({ id, type: "recognizeOcr", packId, imagePng: copy, assets }, transfer);
  });

  if (!res.ok || res.type !== "recognizeOcr") {
    throw new Error(res.ok ? "Unexpected ML reply" : res.error);
  }
  loadedOcrPack = packId;
  return res.lines;
}

export async function recognizeTableInWorker(
  imagePng: Uint8Array
): Promise<{ cells: SlanetCellOut[]; score: number }> {
  const assets = loadedTable ? undefined : await loadCachedModelPack("slanet-plus");
  const id = nextId++;
  const copy = imagePng.slice().buffer;
  const transfer: Transferable[] = [copy];
  if (assets) {
    for (const buf of Object.values(assets)) transfer.push(buf);
  }
  const res = await new Promise<MlWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: "recognizeTable", imagePng: copy, assets }, transfer);
  });
  if (!res.ok || res.type !== "recognizeTable") {
    throw new Error(res.ok ? "Unexpected ML reply" : res.error);
  }
  loadedTable = true;
  return { cells: res.cells, score: res.score };
}

export async function recognizeFormulaInWorker(
  imagePng: Uint8Array
): Promise<{ latex: string; confidence: number; truncated: boolean }> {
  const assets = loadedFormula ? undefined : await loadCachedModelPack("pix2text-mfr-int8");
  const id = nextId++;
  const copy = imagePng.slice().buffer;
  const transfer: Transferable[] = [copy];
  if (assets) {
    for (const buf of Object.values(assets)) transfer.push(buf);
  }
  const res = await new Promise<MlWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: "recognizeFormula", imagePng: copy, assets }, transfer);
  });
  if (!res.ok || res.type !== "recognizeFormula") {
    throw new Error(res.ok ? "Unexpected ML reply" : res.error);
  }
  loadedFormula = true;
  return { latex: tidyModelLatex(res.latex), confidence: res.confidence, truncated: res.truncated };
}

export function terminateMlWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  loadedOcrPack = null;
  loadedTable = false;
  loadedFormula = false;
  for (const [, entry] of pending) {
    entry.reject(new Error("ML worker terminated"));
  }
  pending.clear();
}

export function getMlRuntimeInfo(): {
  crossOriginIsolated: boolean;
  threads: number;
  label: string;
} {
  const crossOriginIsolated =
    typeof globalThis !== "undefined" && Boolean(globalThis.crossOriginIsolated);
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 1 : 1;
  const threads = crossOriginIsolated ? Math.min(4, Math.max(1, cores)) : 1;
  return {
    crossOriginIsolated,
    threads,
    label:
      threads > 1 ? `Multi-threaded WASM (${threads} threads)` : "Single-threaded WASM",
  };
}
