import { describe, expect, it } from "vitest";
import { runZipExportBatches } from "./zipContinuation";
import type { DocGroup } from "../state/types";

function makeGroup(id: string, name: string, pageCount = 1): DocGroup {
  return {
    id,
    name,
    colorToken: "#2A4BD7",
    pages: Array.from({ length: pageCount }, (_, i) => ({
      id: `${id}-p${i}`,
      sourceId: id,
      sourcePageIndex: i,
      rotation: 0,
      redactions: [],
    })),
  };
}

describe("runZipExportBatches", () => {
  it("pauses on 'elsewhere' match and resumes to include both the paused PDF and all remaining PDFs", async () => {
    const g1 = makeGroup("g1", "contract");
    const g2 = makeGroup("g2", "appendix");
    const g3 = makeGroup("g3", "invoice");

    const exportOne = async (g: DocGroup) => {
      if (g.id === "g1") {
        return {
          bytes: new Uint8Array([1, 2, 3]),
          warnings: ["warn-1"],
          isRedacted: true,
          elsewhereMatches: [{ text: "Alice", pages: [2] }],
        };
      }
      return {
        bytes: new Uint8Array([g.id === "g2" ? 4 : 5]),
        warnings: g.id === "g3" ? ["warn-3"] : [],
        isRedacted: false,
      };
    };

    const first = await runZipExportBatches(
      { files: {}, warnings: [], remainingGroups: [g1, g2, g3], totalGroupCount: 3 },
      exportOne
    );
    expect(first.paused).toBeDefined();
    expect(first.paused!.filename).toBe("contract-redacted.pdf");
    expect(first.paused!.continuation.remainingGroups.map((g) => g.id)).toEqual(["g2", "g3"]);

    // User clicks "Download anyway" -> inject paused PDF and resume remaining groups
    const resumed = await runZipExportBatches(
      {
        ...first.paused!.continuation,
        files: {
          ...first.paused!.continuation.files,
          [first.paused!.filename]: first.paused!.bytes,
        },
      },
      exportOne
    );
    expect(resumed.paused).toBeUndefined();
    expect(Object.keys(resumed.files ?? {}).sort()).toEqual([
      "appendix.pdf",
      "contract-redacted.pdf",
      "invoice.pdf",
    ]);
    expect(resumed.files!["contract-redacted.pdf"]).toEqual(new Uint8Array([1, 2, 3]));
    expect(resumed.files!["appendix.pdf"]).toEqual(new Uint8Array([4]));
    expect(resumed.files!["invoice.pdf"]).toEqual(new Uint8Array([5]));
    expect(resumed.warnings).toEqual(["warn-1", "warn-3"]);
  });

  it("preserves all batesIndex rows across paused ZIP exports including -redacted and deduplicated filenames", async () => {
    const g1 = makeGroup("g1", "exhibit", 2);
    const g2 = makeGroup("g2", "exhibit", 3);
    const g3 = makeGroup("g3", "appendix", 1);

    const exportOne = async (g: DocGroup) => {
      if (g.id === "g1") {
        return {
          bytes: new Uint8Array([1]),
          warnings: [],
          isRedacted: false,
          batesRange: { first: "EX-001", last: "EX-002" },
        };
      }
      if (g.id === "g2") {
        return {
          bytes: new Uint8Array([2]),
          warnings: [],
          isRedacted: true,
          batesRange: { first: "EX-003", last: "EX-005" },
          elsewhereMatches: [{ text: "Secret", pages: [1] }],
        };
      }
      return {
        bytes: new Uint8Array([3]),
        warnings: [],
        isRedacted: false,
        batesRange: { first: "EX-006", last: "EX-006" },
      };
    };

    const first = await runZipExportBatches(
      { files: {}, warnings: [], remainingGroups: [g1, g2, g3], totalGroupCount: 3 },
      exportOne
    );
    expect(first.paused).toBeDefined();
    expect(first.paused!.filename).toBe("exhibit-redacted.pdf");
    expect(first.paused!.continuation.batesIndex).toEqual([
      { file: "exhibit.pdf", first: "EX-001", last: "EX-002", pages: 2 },
    ]);
    expect(first.paused!.batesEntry).toEqual({
      file: "exhibit-redacted.pdf",
      first: "EX-003",
      last: "EX-005",
      pages: 3,
    });

    const resumed = await runZipExportBatches(
      {
        ...first.paused!.continuation,
        files: {
          ...first.paused!.continuation.files,
          [first.paused!.filename]: first.paused!.bytes,
        },
        batesIndex: [
          ...(first.paused!.continuation.batesIndex ?? []),
          ...(first.paused!.batesEntry ? [first.paused!.batesEntry] : []),
        ],
      },
      exportOne
    );
    expect(resumed.batesIndex).toEqual([
      { file: "exhibit.pdf", first: "EX-001", last: "EX-002", pages: 2 },
      { file: "exhibit-redacted.pdf", first: "EX-003", last: "EX-005", pages: 3 },
      { file: "appendix.pdf", first: "EX-006", last: "EX-006", pages: 1 },
    ]);
  });
});
