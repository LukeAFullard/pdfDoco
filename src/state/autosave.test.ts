import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOSAVE_MAX_AGE_MS,
  clearSavedWorkspace,
  isAutosaveEnabled,
  loadSavedSources,
  loadSavedWorkspaceSummary,
  openAutosaveDb,
  saveSourceToAutosave,
  saveWorkspaceSnapshot,
  setAutosavePreference,
} from "./autosave";
import type { DocGroup, SourceFile } from "./types";

function makeLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe("autosave (4.4b Opt-in IndexedDB Persistence)", () => {
  beforeEach(async () => {
    vi.stubGlobal("localStorage", makeLocalStorageMock());
    await clearSavedWorkspace();
  });

  it("round-trips groups, redactions, and OCR overlays while never saving passwords", async () => {
    const secretPw = "SUPER_SECRET_PASSWORD_12345";
    const src: SourceFile = {
      id: "src-1",
      name: "secret.pdf",
      kind: "pdf",
      bytes: new TextEncoder().encode("%PDF-1.4 fake bytes"),
      password: secretPw,
      wasEncrypted: true,
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 612, height: 792 }, intrinsicRotation: 0 }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    };
    const groups: DocGroup[] = [
      {
        id: "grp-1",
        name: "Contract",
        colorToken: "#2A4BD7",
        pages: [
          {
            id: "pg-1",
            sourceId: "src-1",
            sourcePageIndex: 0,
            rotation: 90,
            redactions: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
            ocrOverlay: [
              {
                text: "Hello OCR",
                bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.03 },
                confidence: 0.99,
              },
            ],
          },
        ],
      },
    ];

    expect(await saveSourceToAutosave(src)).toBe(true);
    expect(await saveWorkspaceSnapshot(groups, undefined, { comments: true })).toBe(true);

    // Scan raw IDB records to prove password is NEVER written
    const db = await openAutosaveDb();
    const rawSource = await new Promise<Record<string, unknown>>((resolve) => {
      const req = db.transaction("sources", "readonly").objectStore("sources").get("src-1");
      req.onsuccess = () => resolve(req.result as Record<string, unknown>);
    });
    const rawWorkspace = await new Promise<Record<string, unknown>>((resolve) => {
      const req = db.transaction("workspace", "readonly").objectStore("workspace").get("current");
      req.onsuccess = () => resolve(req.result as Record<string, unknown>);
    });
    db.close();

    expect(JSON.stringify(rawSource)).not.toContain(secretPw);
    expect("password" in rawSource).toBe(false);
    expect(JSON.stringify(rawWorkspace)).not.toContain(secretPw);

    // Restore round-trip
    const summary = await loadSavedWorkspaceSummary();
    expect(summary).not.toBeNull();
    expect(summary!.fileCount).toBe(1);
    expect(summary!.pageCount).toBe(1);
    expect(summary!.workspace.groups[0].pages[0].rotation).toBe(90);
    expect(summary!.workspace.groups[0].pages[0].redactions).toHaveLength(1);
    expect(summary!.workspace.groups[0].pages[0].ocrOverlay?.[0].text).toBe("Hello OCR");
    expect(summary!.workspace.cleanOnExport.comments).toBe(true);

    const sources = await loadSavedSources(["src-1"]);
    expect(sources).toHaveLength(1);
    expect(sources[0].wasEncrypted).toBe(true);
  });

  it("purges workspaces older than 7 days on load", async () => {
    const groups: DocGroup[] = [
      {
        id: "g1",
        name: "Old",
        colorToken: "#2A4BD7",
        pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];
    await saveWorkspaceSnapshot(groups, undefined, {});
    const futureNow = Date.now() + AUTOSAVE_MAX_AGE_MS + 60_000;
    const summary = await loadSavedWorkspaceSummary(futureNow);
    expect(summary).toBeNull();
    // Should also have deleted from IDB
    expect(await loadSavedWorkspaceSummary(Date.now())).toBeNull();
  });

  it("turns autosave off and cleans up when storage estimate reports no headroom", async () => {
    setAutosavePreference(true);
    expect(isAutosaveEnabled()).toBe(true);

    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      ...origNav,
      storage: {
        estimate: async () => ({ quota: 1_000_000, usage: 990_000 }),
      },
    });

    const onQuota = vi.fn();
    const ok = await saveSourceToAutosave(
      {
        id: "big",
        name: "big.pdf",
        kind: "pdf",
        bytes: new Uint8Array(50_000),
        pageCount: 1,
        pages: [],
        liteParsePages: new Map(),
        outline: [],
        hasForm: false,
        signatureCount: 0,
      },
      onQuota
    );

    expect(ok).toBe(false);
    expect(onQuota).toHaveBeenCalledTimes(1);
    expect(isAutosaveEnabled()).toBe(false);

    vi.stubGlobal("navigator", origNav);
  });

  it("prunes removed sources in the same transaction on saveWorkspaceSnapshot", async () => {
    const makeSrc = (id: string): SourceFile => ({
      id,
      name: `${id}.pdf`,
      kind: "pdf",
      bytes: new Uint8Array([1, 2, 3]),
      pageCount: 1,
      pages: [{ box: { x: 0, y: 0, width: 612, height: 792 }, intrinsicRotation: 0 }],
      liteParsePages: new Map(),
      outline: [],
      hasForm: false,
      signatureCount: 0,
    });
    await saveSourceToAutosave(makeSrc("s1"));
    await saveSourceToAutosave(makeSrc("s2"));

    const bothGroups: DocGroup[] = [
      {
        id: "g1",
        name: "Doc1",
        colorToken: "#2A4BD7",
        pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
      {
        id: "g2",
        name: "Doc2",
        colorToken: "#2A4BD7",
        pages: [{ id: "p2", sourceId: "s2", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];
    await saveWorkspaceSnapshot(bothGroups, undefined, {});
    expect((await loadSavedSources(["s1", "s2"])).map((s) => s.id)).toEqual(["s1", "s2"]);

    // Remove Doc2 and save again — s2 must be pruned from IDB
    await saveWorkspaceSnapshot([bothGroups[0]], undefined, {});
    const db = await openAutosaveDb();
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      const req = db.transaction("sources", "readonly").objectStore("sources").getAllKeys();
      req.onsuccess = () => resolve(req.result);
    });
    db.close();
    expect(keys).toEqual(["s1"]);
  });

  it("returns null after clearSavedWorkspace when all pages are deleted", async () => {
    const groups: DocGroup[] = [
      {
        id: "g1",
        name: "Only",
        colorToken: "#2A4BD7",
        pages: [{ id: "p1", sourceId: "s1", sourcePageIndex: 0, rotation: 0, redactions: [] }],
      },
    ];
    await saveWorkspaceSnapshot(groups, undefined, {});
    expect(await loadSavedWorkspaceSummary()).not.toBeNull();
    await clearSavedWorkspace();
    expect(await loadSavedWorkspaceSummary()).toBeNull();
  });

  it("stores nothing on a normal visit and removes an empty database left by older versions", async () => {
    const names = async () => (await indexedDB.databases()).map((d) => d.name);
    // Saving is off and nothing was saved: checking for a workspace must not create one
    await clearSavedWorkspace();
    expect(await names()).not.toContain("pdfdoco");
    expect(await loadSavedWorkspaceSummary()).toBeNull();
    expect(await names()).not.toContain("pdfdoco");

    // An empty database from an earlier version is deleted on the next check
    (await openAutosaveDb()).close();
    expect(await names()).toContain("pdfdoco");
    expect(await loadSavedWorkspaceSummary()).toBeNull();
    expect(await names()).not.toContain("pdfdoco");
  });
});
