import { MODEL_REGISTRY, type ModelPackId } from "./modelRegistry";

const CACHE_NAME = "pdfdoco-ml-models-v1";
const META_PREFIX = "https://pdfdoco.local/ml-meta/";
const ASSET_PREFIX = "https://pdfdoco.local/ml-asset/";

interface CachedAssetMeta {
  packId: ModelPackId;
  key: string;
  bytes: number;
  sha256: string;
  cachedAt: number;
}

export interface CachedModelSummary {
  packId: ModelPackId;
  name: string;
  license: string;
  bytes: number;
  cachedAt: number;
}

// In-memory fallback when Cache API is unavailable (e.g., Node/Vitest without mocks)
const memoryStore = new Map<string, ArrayBuffer>();
const memoryMeta = new Map<string, CachedAssetMeta>();

const blockedCaches = new WeakSet<object>();

function hasCacheApi(): boolean {
  return typeof caches !== "undefined" && typeof caches.open === "function";
}

async function tryOpenCache(): Promise<Cache | null> {
  if (!hasCacheApi()) return null;
  if (blockedCaches.has(caches)) return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    blockedCaches.add(caches);
    return null;
  }
}

function assetCacheUrl(packId: ModelPackId, key: string): string {
  return `${ASSET_PREFIX}${packId}/${key}`;
}

function metaCacheUrl(packId: ModelPackId, key: string): string {
  return `${META_PREFIX}${packId}/${key}`;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

async function putEntry(url: string, buffer: ArrayBuffer): Promise<void> {
  const cache = await tryOpenCache();
  if (cache) {
    try {
      await cache.put(
        url,
        new Response(buffer.slice(0), {
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(buffer.byteLength),
          },
        })
      );
      return;
    } catch {
      // fall through to in-memory store (e.g. quota exceeded or private browsing)
    }
  }
  memoryStore.set(url, buffer.slice(0));
}

async function getEntry(url: string): Promise<ArrayBuffer | null> {
  const cache = await tryOpenCache();
  if (cache) {
    try {
      const res = await cache.match(url);
      if (res) return await res.arrayBuffer();
    } catch {
      // fall through to in-memory store
    }
  }
  const hit = memoryStore.get(url);
  return hit ? hit.slice(0) : null;
}

async function putMeta(meta: CachedAssetMeta): Promise<void> {
  const url = metaCacheUrl(meta.packId, meta.key);
  const cache = await tryOpenCache();
  if (cache) {
    try {
      await cache.put(
        url,
        new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } })
      );
      return;
    } catch {
      // fall through to in-memory store
    }
  }
  memoryMeta.set(url, meta);
}

async function getMeta(packId: ModelPackId, key: string): Promise<CachedAssetMeta | null> {
  const url = metaCacheUrl(packId, key);
  const cache = await tryOpenCache();
  if (cache) {
    try {
      const res = await cache.match(url);
      if (res) return (await res.json()) as CachedAssetMeta;
    } catch {
      // fall through to in-memory store
    }
  }
  return memoryMeta.get(url) ?? null;
}

async function deleteEntry(url: string): Promise<void> {
  const cache = await tryOpenCache();
  if (cache) {
    try {
      await cache.delete(url);
    } catch {
      // ignore cache delete errors and still clear in-memory fallback
    }
  }
  memoryStore.delete(url);
  memoryMeta.delete(url);
}

async function fetchWithProgress(
  url: string,
  onBytes: (received: number, total: number) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal, mode: "cors" });
  if (!res.ok) {
    throw new Error(`Model download failed (${res.status}) for ${url}`);
  }
  const totalHeader = Number(res.headers.get("content-length") ?? "0") || 0;
  if (!res.body || typeof res.body.getReader !== "function") {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, totalHeader || buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onBytes(received, totalHeader);
    }
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged.buffer;
}

/**
 * Downloads and caches a full model pack with streaming progress and SHA-256 verification.
 * Refuses to cache any asset whose SHA-256 does not match a pinned hash.
 */
export async function downloadAndCacheModelPack(
  packId: ModelPackId,
  onProgress?: (progress: { loaded: number; total: number; assetKey: string }) => void,
  signal?: AbortSignal,
  expectedHashes?: Record<string, string>
): Promise<void> {
  const pack = MODEL_REGISTRY[packId];
  const downloaded: Array<{ key: string; buffer: ArrayBuffer; sha256: string }> = [];
  let priorLoaded = 0;
  const estTotal = pack.approxBytes;

  for (const asset of pack.assets) {
    const buf = await fetchWithProgress(
      asset.url,
      (received, total) => {
        onProgress?.({
          loaded: priorLoaded + received,
          total: Math.max(estTotal, priorLoaded + total),
          assetKey: asset.key,
        });
      },
      signal
    );
    const actualHash = await sha256Hex(buf);
    const expected = expectedHashes?.[asset.key] ?? asset.sha256;
    if (!expected) {
      throw new Error(`Missing pinned SHA-256 digest for ${pack.id}/${asset.key}`);
    }
    if (actualHash !== expected.toLowerCase()) {
      throw new Error(
        `Integrity check failed for ${pack.id}/${asset.key}: expected SHA-256 ${expected}, got ${actualHash}`
      );
    }
    priorLoaded += buf.byteLength;
    downloaded.push({ key: asset.key, buffer: buf, sha256: actualHash });
  }

  // Commit atomically after every asset verified
  const now = Date.now();
  for (const item of downloaded) {
    await putEntry(assetCacheUrl(packId, item.key), item.buffer);
    await putMeta({
      packId,
      key: item.key,
      bytes: item.buffer.byteLength,
      sha256: item.sha256,
      cachedAt: now,
    });
  }
}

export async function isModelPackCached(packId: ModelPackId): Promise<boolean> {
  const pack = MODEL_REGISTRY[packId];
  for (const asset of pack.assets) {
    const meta = await getMeta(packId, asset.key);
    if (!meta) return false;
  }
  return true;
}

export async function loadCachedModelAsset(
  packId: ModelPackId,
  assetKey: string
): Promise<ArrayBuffer> {
  const buf = await getEntry(assetCacheUrl(packId, assetKey));
  if (!buf) {
    throw new Error(`model-not-cached:${packId}/${assetKey}`);
  }
  return buf;
}

export async function loadCachedModelPack(
  packId: ModelPackId
): Promise<Record<string, ArrayBuffer>> {
  const pack = MODEL_REGISTRY[packId];
  const out: Record<string, ArrayBuffer> = {};
  for (const asset of pack.assets) {
    out[asset.key] = await loadCachedModelAsset(packId, asset.key);
  }
  return out;
}

export async function getCachedModelSummary(): Promise<CachedModelSummary[]> {
  const summaries: CachedModelSummary[] = [];
  for (const pack of Object.values(MODEL_REGISTRY)) {
    let bytes = 0;
    let cachedAt = 0;
    let allPresent = true;
    for (const asset of pack.assets) {
      const meta = await getMeta(pack.id, asset.key);
      if (!meta) {
        allPresent = false;
        break;
      }
      bytes += meta.bytes;
      cachedAt = Math.max(cachedAt, meta.cachedAt);
    }
    if (allPresent) {
      summaries.push({
        packId: pack.id,
        name: pack.name,
        license: pack.license,
        bytes,
        cachedAt,
      });
    }
  }
  return summaries;
}

export async function clearModelPack(packId: ModelPackId): Promise<void> {
  const pack = MODEL_REGISTRY[packId];
  for (const asset of pack.assets) {
    await deleteEntry(assetCacheUrl(packId, asset.key));
    await deleteEntry(metaCacheUrl(packId, asset.key));
  }
}

export async function clearAllCachedModels(): Promise<void> {
  for (const packId of Object.keys(MODEL_REGISTRY) as ModelPackId[]) {
    await clearModelPack(packId);
  }
}
