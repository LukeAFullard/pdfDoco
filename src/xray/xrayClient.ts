import type { XRayReport } from "./types";

interface PendingRequest {
  resolve: (r: XRayReport) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingRequest>();

function ensureWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (worker) return worker;
  worker = new Worker(new URL("./xray.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (
    event: MessageEvent<{ id: number; ok: boolean; report?: XRayReport; error?: string }>
  ) => {
    const { id, ok, report, error } = event.data;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok && report) entry.resolve(report);
    else entry.reject(new Error(error || "X-Ray scan failed"));
  };
  worker.onerror = (err) => {
    const message = err.message || "X-Ray worker crashed";
    for (const [, p] of pending.entries()) p.reject(new Error(message));
    pending.clear();
  };
  return worker;
}

export async function scanPdfInWorker(
  sourceId: string,
  bytes: Uint8Array,
  password?: string
): Promise<XRayReport> {
  const w = ensureWorker();
  if (!w) {
    const { scanPdf } = await import("./scanPdf");
    return scanPdf(sourceId, bytes, { password });
  }
  const id = nextId++;
  // Always clone bytes before transferring so SourceFile.bytes is never detached
  const copy = bytes.slice();
  return new Promise<XRayReport>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, sourceId, bytes: copy, password }, [copy.buffer]);
  });
}

export function clearXRayWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  pending.clear();
}
