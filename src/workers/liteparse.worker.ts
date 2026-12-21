import initLiteParse, { LiteParse } from "@llamaindex/liteparse-wasm";

export type LiteParseWorkerRequest = {
  id: number;
  type: "isComplex";
  bytes: ArrayBuffer;
  password?: string;
};

export type LiteParseWorkerResponse =
  | {
      id: number;
      ok: true;
      signals: Array<{
        pageNum: number;
        needsOcr: boolean;
        fullPageImage: boolean;
        textLength: number;
        reasons: string[];
      }>;
    }
  | { id: number; ok: false; error: string };

let initPromise: Promise<void> | null = null;
async function ensureInit() {
  if (!initPromise) {
    initPromise = initLiteParse().then(() => undefined);
  }
  return initPromise;
}

self.onmessage = async (event: MessageEvent<LiteParseWorkerRequest>) => {
  const msg = event.data;
  try {
    await ensureInit();
    if (msg.type === "isComplex") {
      const parser = new LiteParse({
        ocrEnabled: false,
        password: msg.password || undefined,
      });
      const stats = await parser.isComplex(new Uint8Array(msg.bytes));
      const signals = stats.map((s) => ({
        pageNum: s.pageNumber,
        needsOcr: s.needsOcr,
        fullPageImage: s.fullPageImage,
        textLength: s.textLength,
        reasons: s.reasons,
      }));
      const reply: LiteParseWorkerResponse = { id: msg.id, ok: true, signals };
      self.postMessage(reply);
    }
  } catch (err: unknown) {
    const reply: LiteParseWorkerResponse = {
      id: msg.id,
      ok: false,
      error: (err as Error)?.message || "LiteParse worker error",
    };
    self.postMessage(reply);
  }
};
