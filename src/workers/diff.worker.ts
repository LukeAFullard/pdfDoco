import { buildTokens, computeWordDiff, type DiffPageInput, type WordDiffResult } from "../diff/textDiffMapper";

export interface DiffWorkerRequest {
  id: number;
  pagesA: DiffPageInput[];
  pagesB: DiffPageInput[];
}

export type DiffWorkerResponse =
  | { id: number; ok: true; result: WordDiffResult }
  | { id: number; ok: false; error: string };

self.onmessage = (event: MessageEvent<DiffWorkerRequest>) => {
  const { id, pagesA, pagesB } = event.data;
  try {
    const tokensA = buildTokens(pagesA);
    const tokensB = buildTokens(pagesB);
    const result = computeWordDiff(tokensA, tokensB);
    const reply: DiffWorkerResponse = { id, ok: true, result };
    self.postMessage(reply);
  } catch (err: unknown) {
    const reply: DiffWorkerResponse = {
      id,
      ok: false,
      error: (err as Error)?.message || "Diff computation failed",
    };
    self.postMessage(reply);
  }
};
