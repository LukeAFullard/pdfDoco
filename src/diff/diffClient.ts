import type { DiffPageInput, WordDiffResult } from "./textDiffMapper";
import type { DiffWorkerResponse } from "../workers/diff.worker";

let worker: Worker | null = null;
let currentGeneration = 0;

/**
 * Runs word-level diffing in a dedicated Web Worker.
 * Terminates and restarts any superseded in-flight worker so rapid changes cancel immediately.
 */
export function runDiffInWorker(
  pagesA: DiffPageInput[],
  pagesB: DiffPageInput[]
): Promise<WordDiffResult> {
  const gen = ++currentGeneration;

  if (worker) {
    worker.terminate();
    worker = null;
  }

  const w = new Worker(new URL("../workers/diff.worker.ts", import.meta.url), {
    type: "module",
  });
  worker = w;

  return new Promise<WordDiffResult>((resolve, reject) => {
    w.onmessage = (event: MessageEvent<DiffWorkerResponse>) => {
      if (gen !== currentGeneration) return;
      const msg = event.data;
      if (msg.ok) resolve(msg.result);
      else reject(new Error(msg.error));
    };
    w.onerror = (err) => {
      if (gen !== currentGeneration) return;
      reject(new Error(err.message || "Diff worker crashed"));
    };
    w.postMessage({ id: gen, pagesA, pagesB });
  });
}

export function terminateDiffWorker(): void {
  currentGeneration++;
  if (worker) {
    worker.terminate();
    worker = null;
  }
}
