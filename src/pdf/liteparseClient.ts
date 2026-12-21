import type {
  ExtractedPageImage,
  PageSignals,
  ParsedLitePage,
  Rotation,
  SourcePageGeom,
} from "../state/types";
import type { LiteParseWorkerResponse } from "../workers/liteparse.worker";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  {
    resolve: (v: LiteParseWorkerResponse) => void;
    reject: (e: Error) => void;
  }
>();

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
        entry.resolve(msg);
      } else {
        entry.reject(new Error(msg.error));
      }
    };
    worker.onerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(new Error(err.message || "LiteParse worker crashed"));
      }
      pending.clear();
    };
  }
  return worker;
}

/**
 * Runs LiteParse's cheap `isComplex()` check in a lazy Web Worker.
 * Copies bytes before transfer so the caller retains ownership of SourceFile.bytes.
 */
export async function checkPdfComplexity(
  bytes: Uint8Array,
  password?: string
): Promise<PageSignals[]> {
  const id = nextId++;
  const copy = bytes.slice().buffer;
  const res = await new Promise<LiteParseWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: "isComplex", bytes: copy, password }, [copy]);
  });
  if (!res.ok || res.type !== "isComplex") {
    throw new Error(res.ok ? "Unexpected worker reply" : res.error);
  }
  return res.signals;
}

/**
 * Parses a full PDF (using 25-page batched sessions automatically for large files)
 * inside the lazy LiteParse Web Worker.
 */
export async function parseDocumentInWorker(
  bytes: Uint8Array,
  pageGeoms: SourcePageGeom[],
  password?: string
): Promise<{ signals: PageSignals[]; pages: ParsedLitePage[] }> {
  const id = nextId++;
  const copy = bytes.slice().buffer;
  const res = await new Promise<LiteParseWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage(
      { id, type: "parseDocument", bytes: copy, password, pageGeoms },
      [copy]
    );
  });
  if (!res.ok || res.type !== "parseDocument") {
    throw new Error(res.ok ? "Unexpected worker reply" : res.error);
  }
  return { signals: res.signals, pages: res.pages };
}

/**
 * Extracts embedded raster images from a single page (never whole doc) with raw bytes.
 */
export async function extractPageImagesInWorker(
  bytes: Uint8Array,
  pageIndex: number,
  intrinsicRotation: Rotation,
  password?: string
): Promise<ExtractedPageImage[]> {
  const id = nextId++;
  const copy = bytes.slice().buffer;
  const res = await new Promise<LiteParseWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage(
      { id, type: "extractPageImages", bytes: copy, password, pageIndex, intrinsicRotation },
      [copy]
    );
  });
  if (!res.ok || res.type !== "extractPageImages") {
    throw new Error(res.ok ? "Unexpected worker reply" : res.error);
  }
  return res.images;
}

/**
 * Re-parses exported redacted PDF bytes in the LiteParse worker to verify no redacted
 * phrases remain in page text, annotations, form fields, or metadata.
 */
export async function verifyRedactionInWorker(
  bytes: Uint8Array
): Promise<{ pageTexts: string[]; metaText: string; pageExtraTexts?: string[] }> {
  const id = nextId++;
  const copy = bytes.slice().buffer;
  const res = await new Promise<LiteParseWorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type: "verifyRedaction", bytes: copy }, [copy]);
  });
  if (!res.ok || res.type !== "verifyRedaction") {
    throw new Error(res.ok ? "Unexpected worker reply" : res.error);
  }
  return {
    pageTexts: res.pageTexts,
    metaText: res.metaText,
    pageExtraTexts: res.pageExtraTexts,
  };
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
