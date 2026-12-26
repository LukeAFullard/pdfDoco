import { describe, expect, it } from "vitest";
import { initialWorkspaceState, workspaceReducer } from "./workspaceReducer";
import type { SourceFile } from "./types";

function makeSource(id: string, name: string, pageCount: number, kind: "pdf" | "image" = "pdf"): SourceFile {
  return {
    id,
    name,
    kind,
    bytes: new Uint8Array([1, 2, 3]),
    pageCount,
    pages: Array.from({ length: pageCount }, () => ({
      box: { x: 0, y: 0, width: 612, height: 792 },
      intrinsicRotation: 0,
    })),
    liteParsePages: new Map(),
    outline: [],
    hasForm: false,
    signatureCount: 0,
  };
}

describe("workspaceReducer", () => {
  it("adds PDFs as separate named groups and supports Undo/Redo", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [
        { source: makeSource("a", "alpha.pdf", 3) },
        { source: makeSource("b", "beta.pdf", 2) },
      ],
    });
    expect(s1.groups).toHaveLength(2);
    expect(s1.groups[0].name).toBe("alpha");
    expect(s1.groups[0].pages).toHaveLength(3);
    expect(s1.groups[1].name).toBe("beta");
    expect(s1.groups[1].pages).toHaveLength(2);

    const undone = workspaceReducer(s1, { type: "UNDO" });
    expect(undone.groups).toHaveLength(0);
    const redone = workspaceReducer(undone, { type: "REDO" });
    expect(redone.groups).toHaveLength(2);
  });

  it("splits a group at a desired page index", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "report.pdf", 5) }],
    });
    const grpId = s1.groups[0].id;
    const s2 = workspaceReducer(s1, { type: "SPLIT_GROUP_AT", groupId: grpId, index: 2 });
    expect(s2.groups).toHaveLength(2);
    expect(s2.groups[0].pages).toHaveLength(2);
    expect(s2.groups[1].pages).toHaveLength(3);
    expect(s2.groups[0].name).toBe("report (part 1)");
    expect(s2.groups[1].name).toBe("report (part 2)");
  });

  it("moves multiple selected pages across groups and extracts selection", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [
        { source: makeSource("a", "one.pdf", 3) },
        { source: makeSource("b", "two.pdf", 2) },
      ],
    });
    const [p1, p2] = s1.groups[0].pages;
    const s2 = workspaceReducer(s1, {
      type: "MOVE_PAGES",
      pageIds: [p1.id, p2.id],
      targetGroupId: s1.groups[1].id,
      targetIndex: 1,
    });
    expect(s2.groups[0].pages).toHaveLength(1);
    expect(s2.groups[1].pages).toHaveLength(4);
    expect(s2.groups[1].pages[1].id).toBe(p1.id);
    expect(s2.groups[1].pages[2].id).toBe(p2.id);

    const s3 = workspaceReducer(s2, { type: "SELECT_SINGLE", pageId: p1.id });
    const s4 = workspaceReducer(s3, { type: "SELECT_RANGE", pageId: p2.id });
    expect(s4.selectedIds).toEqual([p1.id, p2.id]);

    const s5 = workspaceReducer(s4, { type: "EXTRACT_SELECTED_TO_GROUP", name: "Picked" });
    expect(s5.groups).toHaveLength(3);
    expect(s5.groups[2].name).toBe("Picked");
    expect(s5.groups[2].pages.map((p) => p.id)).toEqual([p1.id, p2.id]);
  });

  it("rotates and deletes pages cleanly", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "doc.pdf", 2) }],
    });
    const [p1, p2] = s1.groups[0].pages;
    const s2 = workspaceReducer(s1, { type: "ROTATE_PAGES", pageIds: [p1.id], delta: -90 });
    expect(s2.groups[0].pages[0].rotation).toBe(270);

    const s3 = workspaceReducer(s2, { type: "DELETE_PAGES", pageIds: [p1.id] });
    expect(s3.groups[0].pages.map((p) => p.id)).toEqual([p2.id]);

    const s4 = workspaceReducer(s3, { type: "DELETE_PAGES", pageIds: [p2.id] });
    expect(s4.groups).toHaveLength(0);
  });

  it("reorders whole groups and renames inline", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [
        { source: makeSource("a", "first.pdf", 1) },
        { source: makeSource("b", "second.pdf", 1) },
      ],
    });
    const s2 = workspaceReducer(s1, {
      type: "REORDER_GROUPS",
      activeGroupId: s1.groups[1].id,
      overGroupId: s1.groups[0].id,
    });
    expect(s2.groups[0].name).toBe("second");

    const s3 = workspaceReducer(s2, {
      type: "RENAME_GROUP",
      groupId: s2.groups[0].id,
      name: "renamed-doc",
    });
    expect(s3.groups[0].name).toBe("renamed-doc");
  });

  it("applies SET_CROP converting visual insets for rotated pages and supports Undo/Redo", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "crop.pdf", 1) }],
    });
    const pgId = s1.groups[0].pages[0].id;
    const rotated = workspaceReducer(s1, { type: "ROTATE_PAGES", pageIds: [pgId], delta: 90 });
    const cropped = workspaceReducer(rotated, {
      type: "SET_CROP",
      pageIds: [pgId],
      visualInsets: { top: 20, right: 10, bottom: 30, left: 40 },
      sources: rotated.sources,
    });
    // At 90° clockwise, visual top=20 maps to source left=20
    expect(cropped.groups[0].pages[0].crop).toEqual({
      top: 10,
      right: 30,
      bottom: 40,
      left: 20,
    });
    const undone = workspaceReducer(cropped, { type: "UNDO" });
    expect(undone.groups[0].pages[0].crop).toBeUndefined();
    const cleared = workspaceReducer(cropped, {
      type: "SET_CROP",
      pageIds: [pgId],
      visualInsets: undefined,
      sources: cropped.sources,
    });
    expect(cleared.groups[0].pages[0].crop).toBeUndefined();
  });

  it("supports SELECT_IDS for cross-document search results", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "s.pdf", 3) }],
    });
    const ids = [s1.groups[0].pages[0].id, s1.groups[0].pages[2].id];
    const s2 = workspaceReducer(s1, { type: "SELECT_IDS", pageIds: [...ids, "nonexistent"] });
    expect(s2.selectedIds).toEqual(ids);
  });

  it("manages redaction boxes with single-step batch undo/redo", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "r.pdf", 2) }],
    });
    const [p1, p2] = s1.groups[0].pages;
    const box1 = { x: 0.1, y: 0.2, width: 0.3, height: 0.05 };
    const box2 = { x: 0.2, y: 0.4, width: 0.25, height: 0.04 };

    const s2 = workspaceReducer(s1, { type: "ADD_REDACTION", pageId: p1.id, rect: box1 });
    expect(s2.groups[0].pages[0].redactions).toEqual([box1]);

    const s3 = workspaceReducer(s2, {
      type: "UPDATE_REDACTION",
      pageId: p1.id,
      index: 0,
      rect: box2,
    });
    expect(s3.groups[0].pages[0].redactions).toEqual([box2]);

    const s4 = workspaceReducer(s3, {
      type: "ADD_REDACTIONS_BATCH",
      items: [
        { pageId: p1.id, rect: box1 },
        { pageId: p2.id, rect: box1 },
      ],
    });
    expect(s4.groups[0].pages[0].redactions).toHaveLength(2);
    expect(s4.groups[0].pages[1].redactions).toHaveLength(1);

    // Undo reverts the entire batch in one step
    const undoneBatch = workspaceReducer(s4, { type: "UNDO" });
    expect(undoneBatch.groups[0].pages[0].redactions).toHaveLength(1);
    expect(undoneBatch.groups[0].pages[1].redactions).toHaveLength(0);

    const deleted = workspaceReducer(undoneBatch, {
      type: "DELETE_REDACTION",
      pageId: p1.id,
      index: 0,
    });
    expect(deleted.groups[0].pages[0].redactions).toHaveLength(0);
  });

  it("applies SET_CLEAN_SCAN, increments revision, flags ocrStale, clears, and supports Undo/Redo", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "scan.pdf", 1) }],
    });
    const pgId = s1.groups[0].pages[0].id;
    // Simulate existing OCR overlay on the page
    const withOcr = {
      ...s1,
      groups: s1.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => ({
          ...p,
          ocrOverlay: [{ text: "hello", bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.04 }, confidence: 0.9 }],
        })),
      })),
    };

    const s2 = workspaceReducer(withOcr, {
      type: "SET_CLEAN_SCAN",
      pageIds: [pgId],
      preset: "auto",
      deskew: true,
      angleByPageId: { [pgId]: 2.4 },
    });
    expect(s2.groups[0].pages[0].cleanScan).toEqual({
      preset: "auto",
      deskew: true,
      angleDeg: 2.4,
      revision: 1,
    });
    expect(s2.groups[0].pages[0].ocrStale).toBe(true);

    const s3 = workspaceReducer(s2, {
      type: "SET_CLEAN_SCAN",
      pageIds: [pgId],
      preset: "bw",
    });
    expect(s3.groups[0].pages[0].cleanScan?.revision).toBe(2);
    expect(s3.groups[0].pages[0].cleanScan?.preset).toBe("bw");

    const undone = workspaceReducer(s3, { type: "UNDO" });
    expect(undone.groups[0].pages[0].cleanScan?.revision).toBe(1);
    expect(undone.groups[0].pages[0].cleanScan?.preset).toBe("auto");

    const cleared = workspaceReducer(s3, { type: "SET_CLEAN_SCAN", pageIds: [pgId], clear: true });
    expect(cleared.groups[0].pages[0].cleanScan).toBeUndefined();
  });

  it("handles SET_PAGE_OCR by setting ocrOverlay, clearing ocrStale, and preserving Undo history", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "scan.pdf", 1) }],
    });
    const pgId = s1.groups[0].pages[0].id;
    const withStale = {
      ...s1,
      groups: s1.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => ({
          ...p,
          ocrOverlay: [{ text: "old", bbox: { x: 0.1, y: 0.1, width: 0.1, height: 0.03 }, confidence: 0.7 }],
          ocrStale: true,
        })),
      })),
    };
    const pastLenBefore = withStale.history.past.length;
    const newLines = [
      { text: "fresh scan text", bbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.04 }, confidence: 0.98 },
    ];
    const updated = workspaceReducer(withStale, {
      type: "SET_PAGE_OCR",
      pageId: pgId,
      lines: newLines,
    });
    expect(updated.groups[0].pages[0].ocrOverlay).toEqual(newLines);
    expect(updated.groups[0].pages[0].ocrStale).toBe(false);
    expect(updated.editRevision).toBe(withStale.editRevision + 1);
    expect(updated.history.past.length).toBe(pastLenBefore);
  });

  it("preserves OCR overlay across UNDO/REDO when Clean Scan revision matches", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "scan.pdf", 1) }],
    });
    const pgId = s1.groups[0].pages[0].id;
    const rotated = workspaceReducer(s1, { type: "ROTATE_PAGES", pageIds: [pgId], delta: 90 });
    const lines = [
      { text: "keep me", bbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.04 }, confidence: 0.99 },
    ];
    const withOcr = workspaceReducer(rotated, { type: "SET_PAGE_OCR", pageId: pgId, lines });
    const undone = workspaceReducer(withOcr, { type: "UNDO" });
    expect(undone.groups[0].pages[0].rotation).toBe(0);
    expect(undone.groups[0].pages[0].ocrOverlay).toEqual(lines);
    expect(undone.groups[0].pages[0].ocrStale).toBe(false);
    const redone = workspaceReducer(undone, { type: "REDO" });
    expect(redone.groups[0].pages[0].rotation).toBe(90);
    expect(redone.groups[0].pages[0].ocrOverlay).toEqual(lines);
  });

  it("handles SET_SOURCE_SIGNALS without changing parseStatus or overwriting completed LiteParse signals", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "scan.pdf", 1) }],
    });
    const previewSignals = [
      { needsOcr: true, fullPageImage: true, textLength: 0, reasons: ["scanned"] },
    ];
    const withSignals = workspaceReducer(s1, {
      type: "SET_SOURCE_SIGNALS",
      sourceId: "a",
      signals: previewSignals,
    });
    expect(withSignals.sources.a.signals).toEqual(previewSignals);
    expect(withSignals.sources.a.parseStatus ?? "idle").toBe("idle");

    const fullSignals = [
      { needsOcr: false, fullPageImage: true, textLength: 42, reasons: [] },
    ];
    const parsed = workspaceReducer(withSignals, {
      type: "UPDATE_SOURCE_PARSE",
      sourceId: "a",
      signals: fullSignals,
      pages: [],
    });
    expect(parsed.sources.a.parseStatus).toBe("done");
    expect(parsed.sources.a.signals).toEqual(fullSignals);

    // Late pdf.js signal update must not clobber full LiteParse signals
    const afterLateSignal = workspaceReducer(parsed, {
      type: "SET_SOURCE_SIGNALS",
      sourceId: "a",
      signals: previewSignals,
    });
    expect(afterLateSignal.sources.a.signals).toEqual(fullSignals);
    expect(afterLateSignal.sources.a.parseStatus).toBe("done");
  });

  it("tracks editRevision and lastExportedRevision without dirtying on ADD_FILES (4.4a)", () => {
    const loaded = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("a", "doc.pdf", 2) }],
    });
    expect(loaded.editRevision).toBe(loaded.lastExportedRevision);

    const rotated = workspaceReducer(loaded, {
      type: "ROTATE_PAGES",
      pageIds: [loaded.groups[0].pages[0].id],
      delta: 90,
    });
    expect(rotated.editRevision).toBeGreaterThan(rotated.lastExportedRevision);

    const exported = workspaceReducer(rotated, { type: "MARK_EXPORTED" });
    expect(exported.editRevision).toBe(exported.lastExportedRevision);

    const stamped = workspaceReducer(exported, {
      type: "SET_STAMPS",
      stamps: {
        enabled: true,
        mode: "bates",
        position: "bottom-right",
        format: "n",
        startAt: 1,
        skipFirstPage: false,
        countSkipped: true,
        batesPrefix: "ACME",
        batesStart: 1,
        batesDigits: 6,
        batesSuffix: "",
        legend: "CONFIDENTIAL",
        fontSizePt: 9,
        marginPt: 24,
        whiteBacking: true,
        setPageLabels: true,
      },
    });
    expect(stamped.stamps?.batesPrefix).toBe("ACME");
    expect(stamped.editRevision).toBeGreaterThan(stamped.lastExportedRevision);

    const undoneStamp = workspaceReducer(stamped, { type: "UNDO" });
    expect(undoneStamp.stamps).toBeUndefined();
    const redoneStamp = workspaceReducer(undoneStamp, { type: "REDO" });
    expect(redoneStamp.stamps?.batesPrefix).toBe("ACME");
  });

  it("supports undo/redo for SET_GROUP_DOCINFO and batch docInfo copy without clobbering Title", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [
        { source: makeSource("a", "one.pdf", 1) },
        { source: makeSource("b", "two.pdf", 1) },
      ],
    });
    const [g1] = s1.groups;
    const s2 = workspaceReducer(s1, {
      type: "SET_GROUP_DOCINFO",
      groupId: g1.id,
      docInfo: { title: "Title One", author: "Jane", language: "en-NZ", keywords: "alpha" },
    });
    expect(s2.groups[0].docInfo?.title).toBe("Title One");

    const s3 = workspaceReducer(s2, {
      type: "SET_ALL_GROUPS_DOCINFO_BATCH",
      patch: { author: "Jane", language: "en-NZ", keywords: "alpha" },
    });
    expect(s3.groups[1].docInfo?.author).toBe("Jane");
    expect(s3.groups[1].docInfo?.title).toBeUndefined();

    const undone = workspaceReducer(s3, { type: "UNDO" });
    expect(undone.groups[1].docInfo).toBeUndefined();
    expect(undone.groups[0].docInfo?.title).toBe("Title One");
  });

  it("handles Fill & Sign items, mirrored form values, keepFormFieldsEditable, and undo/redo", () => {
    const s1 = workspaceReducer(initialWorkspaceState, {
      type: "ADD_FILES",
      entries: [{ source: makeSource("f1", "form.pdf", 2) }],
    });
    const grp = s1.groups[0];
    const [p1, p2] = grp.pages;

    const s2 = workspaceReducer(s1, {
      type: "ADD_FILL_ITEM",
      pageId: p1.id,
      item: {
        id: "fs-1",
        kind: "text",
        rect: { x: 0.1, y: 0.2, width: 0.2, height: 0.04 },
        text: "Hello",
        fontSizePt: 12,
        color: "#111827",
      },
    });
    expect(s2.groups[0].pages[0].fillItems).toHaveLength(1);

    // recordHistory: false updates live without pushing a new undo entry
    const s3 = workspaceReducer(s2, {
      type: "UPDATE_FILL_ITEM",
      pageId: p1.id,
      itemId: "fs-1",
      patch: { text: "Signed" },
      recordHistory: false,
    });
    expect(s3.groups[0].pages[0].fillItems?.[0].kind === "text" && s3.groups[0].pages[0].fillItems[0].text).toBe("Signed");
    expect(s3.history.past.length).toBe(s2.history.past.length);

    // SET_FORM_VALUE syncs across pages sharing the same sourceId in the group
    const s4 = workspaceReducer(s3, {
      type: "SET_FORM_VALUE",
      groupId: grp.id,
      sourceId: "f1",
      fieldName: "full_name",
      value: "Jane Doe",
    });
    expect(s4.groups[0].pages[0].formValues?.full_name).toBe("Jane Doe");
    expect(s4.groups[0].pages[1].formValues?.full_name).toBe("Jane Doe");
    expect(p2.id).toBeTruthy();

    const s5 = workspaceReducer(s4, {
      type: "SET_KEEP_FORM_FIELDS_EDITABLE",
      groupId: grp.id,
      keepEditable: true,
    });
    expect(s5.groups[0].keepFormFieldsEditable).toBe(true);

    const undoneKeep = workspaceReducer(s5, { type: "UNDO" });
    expect(undoneKeep.groups[0].keepFormFieldsEditable).toBeUndefined();

    const deleted = workspaceReducer(undoneKeep, {
      type: "DELETE_FILL_ITEM",
      pageId: p1.id,
      itemId: "fs-1",
    });
    expect(deleted.groups[0].pages[0].fillItems).toBeUndefined();
    const restored = workspaceReducer(deleted, { type: "UNDO" });
    expect(restored.groups[0].pages[0].fillItems).toHaveLength(1);
  });
});
