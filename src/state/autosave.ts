import type { CleanOptions, DocGroup, SourceFile, StampSpec } from "./types";

export const AUTOSAVE_PREF_KEY = "pdfdoco-autosave";
export const AUTOSAVE_DB_NAME = "pdfdoco";
export const AUTOSAVE_DB_VERSION = 1;
export const AUTOSAVE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SavedSourceRecord {
  id: string;
  name: string;
  kind: "pdf" | "image";
  imageMime?: "image/png" | "image/jpeg";
  bytes: Blob;
  wasEncrypted?: boolean;
  savedAt: number;
}

export interface SavedWorkspaceRecord {
  schema: 1;
  savedAt: number;
  groups: DocGroup[];
  stamps?: StampSpec;
  cleanOnExport: CleanOptions;
  sourceIds: string[];
}

export interface SavedWorkspaceSummary {
  fileCount: number;
  pageCount: number;
  savedAt: number;
  workspace: SavedWorkspaceRecord;
}

export function isAutosaveEnabled(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAutosavePreference(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(AUTOSAVE_PREF_KEY, "1");
    else localStorage.removeItem(AUTOSAVE_PREF_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * True when the workspace database already exists. Opening IndexedDB creates the database,
 * so read-only checks call this first: nothing is stored unless the user turns saving on.
 * Where the browser can't list databases, assume it exists only if saving is on.
 */
async function autosaveDbExists(): Promise<boolean> {
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      return dbs.some((d) => d.name === AUTOSAVE_DB_NAME);
    }
  } catch {
    // fall through
  }
  return isAutosaveEnabled();
}

/** Removes the whole workspace database, leaving nothing behind in the browser. */
function deleteAutosaveDb(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(AUTOSAVE_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function openAutosaveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(AUTOSAVE_DB_NAME, AUTOSAVE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("sources")) {
        db.createObjectStore("sources", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("workspace")) {
        db.createObjectStore("workspace");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "SecurityError" ||
    e.name === "InvalidStateError" ||
    e.code === 22 ||
    e.code === 1014
  );
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Checks whether `bytesNeeded` fits inside available storage quota (with a 2 MB safety margin).
 */
export async function hasStorageHeadroom(bytesNeeded: number): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === "number" && typeof est.usage === "number") {
        const available = est.quota - est.usage;
        return available > bytesNeeded + 2 * 1024 * 1024;
      }
    }
  } catch {
    // ignore and attempt write directly
  }
  return true;
}

/**
 * Writes a single source file once (immutable bytes). NEVER stores passwords!
 */
export async function saveSourceToAutosave(
  source: SourceFile,
  onQuotaExceeded?: () => void
): Promise<boolean> {
  const bytesCopy = source.bytes.slice();
  const fits = await hasStorageHeadroom(bytesCopy.byteLength);
  if (!fits) {
    setAutosavePreference(false);
    await clearSavedWorkspace().catch(() => {});
    onQuotaExceeded?.();
    return false;
  }

  const record: SavedSourceRecord = {
    id: source.id,
    name: source.name,
    kind: source.kind,
    imageMime: source.imageMime,
    bytes: new Blob([bytesCopy.buffer as ArrayBuffer], {
      type: source.kind === "pdf" ? "application/pdf" : (source.imageMime ?? "image/png"),
    }),
    wasEncrypted: source.wasEncrypted,
    savedAt: Date.now(),
  };

  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction("sources", "readwrite");
    tx.objectStore("sources").put(record);
    await txDone(tx);
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      setAutosavePreference(false);
      await clearSavedWorkspace().catch(() => {});
      onQuotaExceeded?.();
      return false;
    }
    throw err;
  } finally {
    db?.close();
  }
}

export async function saveWorkspaceSnapshot(
  groups: DocGroup[],
  stamps: StampSpec | undefined,
  cleanOnExport: CleanOptions,
  onQuotaExceeded?: () => void
): Promise<boolean> {
  const sourceIds = [
    ...new Set(groups.flatMap((g) => g.pages.map((p) => p.sourceId))),
  ];
  const record: SavedWorkspaceRecord = {
    schema: 1,
    savedAt: Date.now(),
    groups: groups.map((g) => ({
      ...g,
      docInfo: g.docInfo ? { ...g.docInfo } : undefined,
      keepFormFieldsEditable: g.keepFormFieldsEditable,
      pages: g.pages.map((p) => ({
        ...p,
        cleanScan: p.cleanScan ? { ...p.cleanScan } : undefined,
        redactions: p.redactions.map((r) => ({ ...r })),
        ocrOverlay: p.ocrOverlay ? p.ocrOverlay.map((l) => ({ ...l, bbox: { ...l.bbox } })) : undefined,
        fillItems: p.fillItems
          ? p.fillItems.map((it) =>
              it.kind === "signature-vector"
                ? {
                    ...it,
                    rect: { ...it.rect },
                    strokes: it.strokes.map((s) => ({
                      points: s.points.map((pt) => ({ ...pt })),
                    })),
                  }
                : it.kind === "signature-image"
                  ? { ...it, rect: { ...it.rect }, pngBytes: it.pngBytes.slice() }
                  : { ...it, rect: { ...it.rect } }
            )
          : undefined,
        formValues: p.formValues ? { ...p.formValues } : undefined,
      })),
    })),
    stamps: stamps ? { ...stamps } : undefined,
    cleanOnExport: { ...cleanOnExport },
    sourceIds,
  };

  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction(["workspace", "sources"], "readwrite");
    tx.objectStore("workspace").put(record, "current");
    const sourcesStore = tx.objectStore("sources");
    const keepSet = new Set(sourceIds);
    const existingKeys = await reqPromise(sourcesStore.getAllKeys());
    for (const key of existingKeys) {
      if (typeof key !== "string" || !keepSet.has(key)) {
        sourcesStore.delete(key);
      }
    }
    await txDone(tx);
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      setAutosavePreference(false);
      await clearSavedWorkspace().catch(() => {});
      onQuotaExceeded?.();
      return false;
    }
    throw err;
  } finally {
    db?.close();
  }
}

export async function loadSavedWorkspaceSummary(
  now = Date.now()
): Promise<SavedWorkspaceSummary | null> {
  if (!(await autosaveDbExists())) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction("workspace", "readonly");
    const rec = (await reqPromise(tx.objectStore("workspace").get("current"))) as
      | SavedWorkspaceRecord
      | undefined;
    if (!rec || rec.schema !== 1 || !Array.isArray(rec.groups) || rec.groups.length === 0) {
      if (!isAutosaveEnabled()) {
        // Nothing saved and saving is off (e.g. the empty database older versions created
        // on every visit): remove it
        db.close();
        db = null;
        await deleteAutosaveDb();
      }
      return null;
    }
    if (now - rec.savedAt > AUTOSAVE_MAX_AGE_MS) {
      db.close();
      db = null;
      await clearSavedWorkspace();
      return null;
    }
    return {
      fileCount: rec.sourceIds.length,
      pageCount: rec.groups.reduce((n, g) => n + g.pages.length, 0),
      savedAt: rec.savedAt,
      workspace: rec,
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function loadSavedSources(ids: string[]): Promise<SavedSourceRecord[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction("sources", "readonly");
    const store = tx.objectStore("sources");
    const out: SavedSourceRecord[] = [];
    for (const id of ids) {
      const rec = (await reqPromise(store.get(id))) as SavedSourceRecord | undefined;
      if (rec) out.push(rec);
    }
    return out;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function clearSavedWorkspace(): Promise<void> {
  if (!(await autosaveDbExists())) return;
  if (!isAutosaveEnabled()) {
    await deleteAutosaveDb();
    return;
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction(["sources", "workspace"], "readwrite");
    tx.objectStore("sources").clear();
    tx.objectStore("workspace").clear();
    await txDone(tx);
  } catch {
    // ignore cleanup error
  } finally {
    db?.close();
  }
}

export async function getSavedWorkspaceSizeBytes(): Promise<number> {
  if (!(await autosaveDbExists())) return 0;
  let db: IDBDatabase | null = null;
  try {
    db = await openAutosaveDb();
    const tx = db.transaction(["sources", "workspace"], "readonly");
    const sources = (await reqPromise(tx.objectStore("sources").getAll())) as SavedSourceRecord[];
    let total = 0;
    for (const s of sources) {
      total += s.bytes?.size ?? 0;
    }
    return total;
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

/**
 * Attempts to acquire the single-tab autosave Web Lock without blocking.
 * Returns a release function if acquired, or `null` when another tab holds the lock.
 */
export async function tryAcquireAutosaveLock(
  onStatus: (acquired: boolean) => void
): Promise<(() => void) | null> {
  if (typeof navigator === "undefined" || !navigator.locks?.request) {
    onStatus(true);
    return () => {};
  }

  let releaseFn: (() => void) | null = null;
  let acquired = false;

  await new Promise<void>((resolveStarted) => {
    void navigator.locks.request("pdfdoco-autosave", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        acquired = false;
        onStatus(false);
        resolveStarted();
        return;
      }
      acquired = true;
      onStatus(true);
      await new Promise<void>((resolveRelease) => {
        releaseFn = resolveRelease;
        resolveStarted();
      });
    });
  });

  return acquired ? () => releaseFn?.() : null;
}

export function formatRelativeSavedTime(savedAt: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.round((now - savedAt) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays} ${diffDays === 1 ? "day" : "days"} ago`;
}
