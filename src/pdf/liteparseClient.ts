import type { PageSignals } from "../state/types";
import type { LiteParseWorkerResponse } from "../workers/liteparse.worker";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: PageSignals[]) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("../workers/liteparse.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<LiteParseWorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(
          msg.signals.map(({ needsOcr, fullPageImage, textLength, reasons }) => ({
            needsOcr,
            fullPageImage,
            textLength,
            reasons,
          }))
        );
      } else {
        entry.reject(new Error(msg.error));
      }
    };
  }
  return worker;
}

/**
 * Runs LiteParse's cheap `isComplex()` check in a lazy Web Worker.
 * Copies bytes before transfer so the caller retains ownership of SourceFile.bytes.
 */
export function checkPdfComplexity(bytes: Uint8Array, password?: string): Promise<PageSignals[]> {
  const id = nextId++;
  const copy = bytes.slice().buffer;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: "isComplex", bytes: copy, password }, [copy]);
  });
}

export function terminateLiteParseWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const [, entry] of pending) {
    entry.reject(new Error("LiteParse worker terminated"));
  }
  pending.clear();
}
