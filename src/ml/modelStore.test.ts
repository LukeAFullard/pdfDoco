// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAllCachedModels,
  clearModelPack,
  downloadAndCacheModelPack,
  getCachedModelSummary,
  isModelPackCached,
  loadCachedModelAsset,
  loadCachedModelPack,
  sha256Hex,
} from "./modelStore";

describe("modelStore", () => {
  afterEach(async () => {
    await clearAllCachedModels();
    vi.unstubAllGlobals();
  });

  it("downloads, verifies SHA-256, caches, summarizes, and deletes a model pack", async () => {
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const validHash = await sha256Hex(payload.buffer);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(payload, { status: 200, headers: { "content-length": "8" } }))
    );

    expect(await isModelPackCached("slanet-plus")).toBe(false);
    await downloadAndCacheModelPack("slanet-plus", undefined, undefined, { table: validHash });
    expect(await isModelPackCached("slanet-plus")).toBe(true);

    const loaded = await loadCachedModelAsset("slanet-plus", "table");
    expect(new Uint8Array(loaded)).toEqual(payload);

    const summary = await getCachedModelSummary();
    expect(summary).toHaveLength(1);
    expect(summary[0].packId).toBe("slanet-plus");
    expect(summary[0].bytes).toBe(8);

    await clearModelPack("slanet-plus");
    expect(await isModelPackCached("slanet-plus")).toBe(false);
  });

  it("refuses to cache any asset whose SHA-256 does not match", async () => {
    const payload = new Uint8Array([9, 9, 9]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(payload, { status: 200 }))
    );

    await expect(
      downloadAndCacheModelPack("slanet-plus", undefined, undefined, {
        table: "0000000000000000000000000000000000000000000000000000000000000000",
      })
    ).rejects.toThrow(/Integrity check failed/i);

    expect(await isModelPackCached("slanet-plus")).toBe(false);
  });

  it("falls back to in-memory storage when Cache API rejects with SecurityError", async () => {
    const payload = new Uint8Array([10, 20, 30, 40]);
    const validHash = await sha256Hex(payload.buffer);
    vi.stubGlobal("caches", {
      open: vi.fn(async () => {
        throw new DOMException("The operation is insecure", "SecurityError");
      }),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(payload, { status: 200, headers: { "content-length": "4" } }))
    );

    expect(await isModelPackCached("slanet-plus")).toBe(false);
    await downloadAndCacheModelPack("slanet-plus", undefined, undefined, { table: validHash });
    expect(await isModelPackCached("slanet-plus")).toBe(true);
    const loaded = await loadCachedModelPack("slanet-plus");
    expect(new Uint8Array(loaded.table)).toEqual(payload);
  });

  it("serves every MODEL_REGISTRY asset from pdfDoco's own host at a pinned commit with a SHA-256", async () => {
    const { MODEL_REGISTRY, PINNED_MODEL_COMMIT, UPSTREAM_MODEL_BASE_URL } = await import(
      "./modelRegistry"
    );
    expect(UPSTREAM_MODEL_BASE_URL).toContain(`/resolve/${PINNED_MODEL_COMMIT}`);
    for (const pack of Object.values(MODEL_REGISTRY)) {
      for (const asset of pack.assets) {
        // Same-origin path: no third party sees the visitor's IP address
        expect(asset.url).toMatch(new RegExp(`^/models/${PINNED_MODEL_COMMIT}/`));
        expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });
});
