import { describe, expect, it } from "vitest";
import { pageDropIndex } from "./dragDrop";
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
