import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPersistedSignatures,
  deletePersistedSignature,
  getPersistedSignaturesSummary,
  loadPersistedSignatures,
  savePersistedSignature,
  SIG_DB_NAME,
  SIG_PREF_KEY,
  type SavedSignature,
} from "./signatureStore";

function makeLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe("signatureStore (opt-in IndexedDB persistence)", () => {
  beforeEach(async () => {
    vi.stubGlobal("localStorage", makeLocalStorageMock());
    await clearPersistedSignatures();
  });

  it("never creates IndexedDB or writes localStorage when loading before opt-in", async () => {
    const loaded = await loadPersistedSignatures();
    expect(loaded).toEqual([]);
    const summary = await getPersistedSignaturesSummary();
    expect(summary).toEqual({ count: 0, bytes: 0 });
    expect(localStorage.getItem(SIG_PREF_KEY)).toBeNull();
    const dbs = (await indexedDB.databases()).map((d) => d.name);
    expect(dbs).not.toContain(SIG_DB_NAME);
  });

  it("saves, loads, and cleanly deletes the DB when the last signature is removed", async () => {
    const vecSig: SavedSignature = {
      id: "sig-vec-1",
      slot: "signature",
      kind: "vector",
      color: "#163E9C",
      strokes: [
        {
          points: [
            { x: 0.1, y: 0.5, p: 0.3 },
            { x: 0.9, y: 0.4, p: 0.8 },
          ],
        },
      ],
      aspectRatio: 3.2,
      createdAt: 1000,
    };
    const imgSig: SavedSignature = {
      id: "sig-img-1",
      slot: "initials",
      kind: "image",
      pngBytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      aspectRatio: 1.5,
      createdAt: 2000,
    };

    expect(await savePersistedSignature(vecSig)).toBe(true);
    expect(await savePersistedSignature(imgSig)).toBe(true);
    expect(localStorage.getItem(SIG_PREF_KEY)).toBe("1");

    const loaded = await loadPersistedSignatures();
    expect(loaded).toHaveLength(2);
    expect(loaded[0].id).toBe("sig-img-1"); // newest first
    expect(loaded[0].persisted).toBe(true);
    expect(loaded[1].id).toBe("sig-vec-1");

    const summary = await getPersistedSignaturesSummary();
    expect(summary.count).toBe(2);
    expect(summary.bytes).toBeGreaterThan(0);

    await deletePersistedSignature("sig-img-1");
    expect(await loadPersistedSignatures()).toHaveLength(1);
    expect(localStorage.getItem(SIG_PREF_KEY)).toBe("1");

    await deletePersistedSignature("sig-vec-1");
    expect(await loadPersistedSignatures()).toEqual([]);
    expect(localStorage.getItem(SIG_PREF_KEY)).toBeNull();
    const dbsAfter = (await indexedDB.databases()).map((d) => d.name);
    expect(dbsAfter).not.toContain(SIG_DB_NAME);
  });
});
