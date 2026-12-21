import { cleanScanImageData, type CleanScanOptions } from "../pdf/cleanScan";

export interface CleanScanWorkerRequest {
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  options: CleanScanOptions;
}

export type CleanScanWorkerResponse =
  | { id: number; ok: true; buffer: ArrayBuffer; width: number; height: number; angleDeg: number }
  | { id: number; ok: false; error: string };

self.onmessage = (event: MessageEvent<CleanScanWorkerRequest>) => {
  const { id, buffer, width, height, options } = event.data;
  try {
    const rgba = new Uint8ClampedArray(buffer);
    const result = cleanScanImageData(rgba, width, height, options);
    const outBuffer = result.data.buffer as ArrayBuffer;
    const reply: CleanScanWorkerResponse = {
      id,
      ok: true,
      buffer: outBuffer,
      width: result.width,
      height: result.height,
      angleDeg: result.angleDeg,
    };
    self.postMessage(reply, { transfer: [outBuffer] });
  } catch (err: unknown) {
    const reply: CleanScanWorkerResponse = {
      id,
      ok: false,
      error: (err as Error)?.message || "Clean Scan failed",
    };
    self.postMessage(reply);
  }
};
