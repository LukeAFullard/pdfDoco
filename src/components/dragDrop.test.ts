import { describe, expect, it } from "vitest";
import { indexAfterPage, indexForFinalPosition, pageDropIndex } from "./dragDrop";
import { initialWorkspaceState, workspaceReducer, type WorkspaceState } from "../state/workspaceReducer";
import type { PageRef } from "../state/types";

function stateWith(ids: string[]): WorkspaceState {
  const pages = ids.map((id) => ({ id, sourceId: "s", sourcePageIndex: 0, rotation: 0, redactions: [] }));
  return {
    ...initialWorkspaceState,
    groups: [{ ...(initialWorkspaceState.groups[0] ?? {}), id: "g", name: "Doc", pages: pages as unknown as PageRef[] }],
  } as WorkspaceState;
}

function drop(ids: string[], from: number, onto: number): string[] {
  const s = stateWith(ids);
  const target = pageDropIndex({ groupId: "g", index: from }, { groupId: "g", index: onto });
  const next = workspaceReducer(s, { type: "MOVE_PAGES", pageIds: [ids[from]], targetGroupId: "g", targetIndex: target });
  return next.groups[0].pages.map((p) => p.id);
}

describe("pageDropIndex", () => {
  it("moves a page onto the next page (they swap)", () => {
    expect(drop(["a", "b", "c", "d"], 0, 1)).toEqual(["b", "a", "c", "d"]);
  });
  it("moves a page forward into the place of the page it was dropped on", () => {
    expect(drop(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(drop(["a", "b", "c", "d"], 1, 3)).toEqual(["a", "c", "d", "b"]);
  });
  it("moves a page backward into the place of the page it was dropped on", () => {
    expect(drop(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(drop(["a", "b", "c", "d"], 2, 1)).toEqual(["a", "c", "b", "d"]);
  });
  it("lands before the page when dropped into another document", () => {
    expect(pageDropIndex({ groupId: "g1", index: 0 }, { groupId: "g2", index: 2 })).toBe(2);
    expect(pageDropIndex(undefined, { groupId: "g2", index: 2 })).toBe(2);
  });
});

describe("indexForFinalPosition & indexAfterPage", () => {
  it("places a single page at the exact 1-based position moving forward or backward", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const moveTo = (moving: string[], pos: number) => {
      const s = stateWith(ids);
      const targetIndex = indexForFinalPosition(ids, moving, pos);
      const next = workspaceReducer(s, {
        type: "MOVE_PAGES",
        pageIds: moving,
        targetGroupId: "g",
        targetIndex,
      });
      return next.groups[0].pages.map((p) => p.id);
    };

    // Moving forward: 'a' becomes page 3
    expect(moveTo(["a"], 3)).toEqual(["b", "c", "a", "d", "e"]);
    // Moving backward: 'e' becomes page 3
    expect(moveTo(["e"], 3)).toEqual(["a", "b", "e", "c", "d"]);
    // Front & back
    expect(moveTo(["d"], 1)).toEqual(["d", "a", "b", "c", "e"]);
    expect(moveTo(["b"], 5)).toEqual(["a", "c", "d", "e", "b"]);
    // Multi-page block lands starting at page 3
    expect(moveTo(["a", "b"], 3)).toEqual(["c", "d", "a", "b", "e"]);
  });

  it("places pages from another document at the exact 1-based position or after a page", () => {
    const pagesA = ["a1", "a2", "a3"].map((id) => ({
      id,
      sourceId: "s",
      sourcePageIndex: 0,
      rotation: 0,
      redactions: [],
    })) as unknown as PageRef[];
    const pagesB = ["b1", "b2"].map((id) => ({
      id,
      sourceId: "s",
      sourcePageIndex: 0,
      rotation: 0,
      redactions: [],
    })) as unknown as PageRef[];
    const state = {
      ...initialWorkspaceState,
      groups: [
        { id: "ga", name: "A", colorToken: "#000", pages: pagesA },
        { id: "gb", name: "B", colorToken: "#111", pages: pagesB },
      ],
    } as WorkspaceState;

    const toPage2 = workspaceReducer(state, {
      type: "MOVE_PAGES",
      pageIds: ["b1"],
      targetGroupId: "ga",
      targetIndex: indexForFinalPosition(["a1", "a2", "a3"], ["b1"], 2),
    });
    expect(toPage2.groups[0].pages.map((p) => p.id)).toEqual(["a1", "b1", "a2", "a3"]);

    const afterPage2 = workspaceReducer(state, {
      type: "MOVE_PAGES",
      pageIds: ["b1", "b2"],
      targetGroupId: "ga",
      targetIndex: indexAfterPage(3, 2),
    });
    expect(afterPage2.groups[0].pages.map((p) => p.id)).toEqual(["a1", "a2", "b1", "b2", "a3"]);
  });
});
