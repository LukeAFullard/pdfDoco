import { cleanScanImageData, type CleanScanOptions } from "./cleanScan";
import type { CleanScanWorkerResponse } from "../workers/cleanScan.worker";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  {
    resolve: (res: { data: Uint8ClampedArray; width: number; height: number; angleDeg: number }) => void;
    reject: (err: Error) => void;
  }
>();

function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("../workers/cleanScan.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event: MessageEvent<CleanScanWorkerResponse>) => {
        const msg = event.data;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve({
            data: new Uint8ClampedArray(msg.buffer),
            width: msg.width,
            height: msg.height,
            angleDeg: msg.angleDeg,
          });
        } else {
          entry.reject(new Error(msg.error));
        }
      };
      worker.onerror = (err) => {
        for (const [, entry] of pending) {
          entry.reject(new Error(err.message || "Clean Scan worker error"));
        }
        pending.clear();
      };
    } catch {
      return null;
    }
  }
  return worker;
}

export async function runCleanScanAsync(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: CleanScanOptions
): Promise<{ data: Uint8ClampedArray; width: number; height: number; angleDeg: number }> {
  const w = getWorker();
  if (!w) {
    return cleanScanImageData(rgba, width, height, options);
  }
  const id = nextId++;
  const copy = rgba.slice().buffer;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, buffer: copy, width, height, options }, [copy]);
  });
}

interface CachedCleanEntry {
  revision: number;
  width: number;
  canvas: HTMLCanvasElement;
  bitmap?: ImageBitmap;
  angleDeg: number;
}

const cleanCache = new Map<string, CachedCleanEntry>();

export function getCachedCleanScan(
  pageId: string,
  revision: number,
  minWidth: number
): CachedCleanEntry | undefined {
  const entry = cleanCache.get(pageId);
  if (!entry) return undefined;
  if (entry.revision !== revision) {
    entry.bitmap?.close();
    entry.canvas.width = 0;
    entry.canvas.height = 0;
    cleanCache.delete(pageId);
    return undefined;
  }
  if (entry.width < minWidth * 0.9) return undefined;
  return entry;
}

export function setCachedCleanScan(
  pageId: string,
  revision: number,
  canvas: HTMLCanvasElement,
  angleDeg: number,
  bitmap?: ImageBitmap
): void {
  const prev = cleanCache.get(pageId);
  if (prev) {
    prev.bitmap?.close();
    if (prev.canvas !== canvas) {
      prev.canvas.width = 0;
      prev.canvas.height = 0;
    }
  }
  cleanCache.set(pageId, { revision, width: canvas.width, canvas, bitmap, angleDeg });
}

export function evictCleanScanCacheForPage(pageId: string): void {
  const prev = cleanCache.get(pageId);
  if (prev) {
    prev.bitmap?.close();
    prev.canvas.width = 0;
    prev.canvas.height = 0;
    cleanCache.delete(pageId);
  }
}

export function evictUnusedCleanScans(activePageIds: Set<string>): void {
  for (const [id, entry] of cleanCache.entries()) {
    if (!activePageIds.has(id)) {
      entry.bitmap?.close();
      entry.canvas.width = 0;
      entry.canvas.height = 0;
      cleanCache.delete(id);
    }
  }
}
