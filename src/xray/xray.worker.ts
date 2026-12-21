import { scanPdf } from "./scanPdf";
import type { XRayReport } from "./types";

interface ScanRequest {
  id: number;
  sourceId: string;
  bytes: Uint8Array;
  password?: string;
}

type ScanResponse =
  | { id: number; ok: true; report: XRayReport }
  | { id: number; ok: false; error: string };

self.onmessage = async (event: MessageEvent<ScanRequest>) => {
  const { id, sourceId, bytes, password } = event.data;
  try {
    const report = await scanPdf(sourceId, bytes, { password });
    const msg: ScanResponse = { id, ok: true, report };
    (self as unknown as Worker).postMessage(msg);
  } catch (err) {
    const msg: ScanResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : "Privacy X-Ray scan failed.",
    };
    (self as unknown as Worker).postMessage(msg);
  }
};
