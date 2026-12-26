import type { InkColor, SignatureStroke } from "./types";

export const SIG_PREF_KEY = "pdfdoco-saved-signatures";
export const SIG_DB_NAME = "pdfdoco-signatures";
export const SIG_DB_VERSION = 1;
const STORE_NAME = "signatures";

export type SavedSignature =
  | {
      id: string;
      slot: "signature" | "initials";
      kind: "vector";
      color: InkColor;
      strokes: SignatureStroke[];
      aspectRatio: number;
      createdAt: number;
      persisted?: boolean;
    }
  | {
      id: string;
      slot: "signature" | "initials";
      kind: "image";
      pngBytes: Uint8Array;
      aspectRatio: number;
      createdAt: number;
      persisted?: boolean;
    };

function hasSavedPref(): boolean {
  try {
    return localStorage.getItem(SIG_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

function setSavedPref(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(SIG_PREF_KEY, "1");
    else localStorage.removeItem(SIG_PREF_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Checks whether the signature database already exists without creating it.
 * Zero IndexedDB or localStorage state is created unless the user opts in.
 */
async function signatureDbExists(): Promise<boolean> {
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      return dbs.some((d) => d.name === SIG_DB_NAME);
    }
  } catch {
    // fall through
  }
  return hasSavedPref();
}

function openSigDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SIG_DB_NAME, SIG_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open signatures database"));
  });
}

function deleteSigDb(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(SIG_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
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

function isStorageBlockedError(err: unknown): boolean {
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

/**
 * Loads user-saved signatures if (and only if) the DB already exists.
 * Never creates IndexedDB or writes to localStorage on normal visits.
 */
export async function loadPersistedSignatures(): Promise<SavedSignature[]> {
  if (!(await signatureDbExists())) return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openSigDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const rows = (await reqPromise(tx.objectStore(STORE_NAME).getAll())) as SavedSignature[];
    if (!Array.isArray(rows) || rows.length === 0) return [];
    return rows
      .map((row) => ({ ...row, persisted: true }))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/**
 * Explicitly saves a signature on this device (only called when the user ticks
 * "Remember on this device"). Returns false if storage is blocked or full.
 */
export async function savePersistedSignature(sig: SavedSignature): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    const toStore: SavedSignature =
      sig.kind === "image"
        ? { ...sig, pngBytes: sig.pngBytes.slice(), persisted: true }
        : {
            ...sig,
            strokes: sig.strokes.map((s) => ({ points: s.points.map((pt) => ({ ...pt })) })),
            persisted: true,
          };
    db = await openSigDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(toStore);
    await txDone(tx);
    setSavedPref(true);
    return true;
  } catch (err) {
    if (isStorageBlockedError(err)) return false;
    return false;
  } finally {
    db?.close();
  }
}

/**
 * Deletes a single persisted signature. Removes the database & pref flag if none remain.
 */
export async function deletePersistedSignature(id: string): Promise<void> {
  if (!(await signatureDbExists())) return;
  let db: IDBDatabase | null = null;
  let remaining = 0;
  try {
    db = await openSigDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    remaining = await reqPromise(store.count());
    await txDone(tx);
  } catch {
    return;
  } finally {
    db?.close();
  }
  if (remaining === 0) {
    await clearPersistedSignatures();
  }
}

/** Removes all persisted signatures and deletes the database & preference key. */
export async function clearPersistedSignatures(): Promise<void> {
  setSavedPref(false);
  if (!(await signatureDbExists())) return;
  await deleteSigDb();
}

export async function getPersistedSignaturesSummary(): Promise<{ count: number; bytes: number }> {
  if (!(await signatureDbExists())) return { count: 0, bytes: 0 };
  let db: IDBDatabase | null = null;
  try {
    db = await openSigDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const rows = (await reqPromise(tx.objectStore(STORE_NAME).getAll())) as SavedSignature[];
    let bytes = 0;
    for (const r of rows) {
      if (r.kind === "image") {
        bytes += r.pngBytes.byteLength;
      } else {
        bytes += r.strokes.reduce((n, s) => n + s.points.length * 24, 0);
      }
    }
    return { count: rows.length, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  } finally {
    db?.close();
  }
}
