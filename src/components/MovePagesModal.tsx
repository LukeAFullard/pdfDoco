import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeftToLine, ArrowRightLeft, ArrowRightToLine, Hash, X } from "lucide-react";
import type { DocGroup } from "../state/types";
import { indexAfterPage, indexForFinalPosition } from "./dragDrop";
import { useNativeDialog } from "./useNativeDialog";

const NEW_GROUP_ID = "__new__";

type PositionMode = "front" | "back" | "to-page" | "after-page";

interface MovePagesModalProps {
  groups: DocGroup[];
  movingPageIds: string[];
  initialGroupId: string;
  onMove: (targetGroupId: string, targetIndex: number, description: string) => void;
  onMoveToNewGroup: (name: string) => void;
  onClose: () => void;
}

export function MovePagesModal({
  groups,
  movingPageIds,
  initialGroupId,
  onMove,
  onMoveToNewGroup,
  onClose,
}: MovePagesModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  useNativeDialog(dialogRef, onClose);

  const destId = useId();
  const pageNumId = useId();
  const newNameId = useId();

  const [targetGroupId, setTargetGroupId] = useState<string>(
    () => groups.find((g) => g.id === initialGroupId)?.id ?? groups[0]?.id ?? NEW_GROUP_ID
  );
  const [positionMode, setPositionMode] = useState<PositionMode>("to-page");
  const [pageNumberInput, setPageNumberInput] = useState<string>("1");
  const [newGroupName, setNewGroupName] = useState<string>("Extracted");

  const movingSet = useMemo(() => new Set(movingPageIds), [movingPageIds]);
  const targetGroup = useMemo(
    () => groups.find((g) => g.id === targetGroupId) ?? null,
    [groups, targetGroupId]
  );

  // Remaining page count in the target group after taking out any moving pages already in it
  const remainingCount = useMemo(() => {
    if (!targetGroup) return 0;
    let count = 0;
    for (const p of targetGroup.pages) {
      if (!movingSet.has(p.id)) count++;
    }
    return count;
  }, [targetGroup, movingSet]);

  const maxToPage = Math.max(1, remainingCount + 1);
  const maxAfterPage = Math.max(1, targetGroup?.pages.length ?? 1);
  const maxInput = positionMode === "after-page" ? maxAfterPage : maxToPage;

  // Focus page input when switching to a numeric mode, or name input when selecting New document
  useEffect(() => {
    if (targetGroupId === NEW_GROUP_ID) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    } else if (positionMode === "to-page" || positionMode === "after-page") {
      pageInputRef.current?.focus();
      pageInputRef.current?.select();
    }
  }, [targetGroupId, positionMode]);

  const parsedNum = Number.parseInt(pageNumberInput, 10);
  const clampedNum = Number.isFinite(parsedNum)
    ? Math.max(1, Math.min(maxInput, parsedNum))
    : 1;

  const count = movingPageIds.length;
  const pageWord = count === 1 ? "page" : "pages";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (targetGroupId === NEW_GROUP_ID) {
      onMoveToNewGroup(newGroupName.trim() || "Extracted");
      onClose();
      return;
    }
    if (!targetGroup) return;

    const targetIds = targetGroup.pages.map((p) => p.id);
    if (positionMode === "front") {
      onMove(targetGroup.id, 0, `Moved ${count} ${pageWord} to start of ${targetGroup.name}`);
    } else if (positionMode === "back") {
      onMove(
        targetGroup.id,
        targetIds.length,
        `Moved ${count} ${pageWord} to end of ${targetGroup.name}`
      );
    } else if (positionMode === "to-page") {
      const idx = indexForFinalPosition(targetIds, movingSet, clampedNum);
      onMove(
        targetGroup.id,
        idx,
        `Moved ${count} ${pageWord} to page ${clampedNum} of ${targetGroup.name}`
      );
    } else {
      const idx = indexAfterPage(targetIds.length, clampedNum);
      onMove(
        targetGroup.id,
        idx,
        `Moved ${count} ${pageWord} after page ${clampedNum} of ${targetGroup.name}`
      );
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Move pages"
      className="m-auto w-full max-w-md rounded-panel border border-line bg-sheet p-0 text-ink shadow-xl backdrop:bg-ink/50 backdrop:backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <form onSubmit={handleSubmit} className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-4 w-4 text-cobalt" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Move {count} {pageWord}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close move dialog"
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor={destId} className="block text-xs font-medium text-ink">
              Destination document
            </label>
            <select
              id={destId}
              value={targetGroupId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTargetGroupId(nextId);
                if (nextId !== NEW_GROUP_ID) {
                  const g = groups.find((x) => x.id === nextId);
                  if (g && nextId !== initialGroupId) {
                    setPositionMode("back");
                  }
                }
              }}
              className="mt-1.5 h-9 w-full rounded-control border border-line bg-page px-2.5 text-xs text-ink focus:border-cobalt focus:outline-none"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.pages.length} {g.pages.length === 1 ? "page" : "pages"})
                </option>
              ))}
              <option value={NEW_GROUP_ID}>+ New document…</option>
            </select>
          </div>

          {targetGroupId === NEW_GROUP_ID ? (
            <div>
              <label htmlFor={newNameId} className="block text-xs font-medium text-ink">
                New document name
              </label>
              <input
                ref={nameInputRef}
                id={newNameId}
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Extracted"
                className="mt-1.5 h-9 w-full rounded-control border border-line bg-page px-2.5 text-xs text-ink focus:border-cobalt focus:outline-none"
              />
            </div>
          ) : (
            <fieldset>
              <legend className="text-xs font-medium text-ink">Position</legend>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPositionMode("front")}
                  aria-pressed={positionMode === "front"}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors ${
                    positionMode === "front"
                      ? "border-cobalt bg-cobalt-subtle text-cobalt"
                      : "border-line bg-page text-ink-soft hover:border-cobalt/60 hover:text-ink"
                  }`}
                >
                  <ArrowLeftToLine className="h-3.5 w-3.5" aria-hidden="true" />
                  Front (page 1)
                </button>
                <button
                  type="button"
                  onClick={() => setPositionMode("back")}
                  aria-pressed={positionMode === "back"}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors ${
                    positionMode === "back"
                      ? "border-cobalt bg-cobalt-subtle text-cobalt"
                      : "border-line bg-page text-ink-soft hover:border-cobalt/60 hover:text-ink"
                  }`}
                >
                  <ArrowRightToLine className="h-3.5 w-3.5" aria-hidden="true" />
                  Back (end)
                </button>
                <button
                  type="button"
                  onClick={() => setPositionMode("to-page")}
                  aria-pressed={positionMode === "to-page"}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors ${
                    positionMode === "to-page"
                      ? "border-cobalt bg-cobalt-subtle text-cobalt"
                      : "border-line bg-page text-ink-soft hover:border-cobalt/60 hover:text-ink"
                  }`}
                >
                  <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                  Send to page
                </button>
                <button
                  type="button"
                  onClick={() => setPositionMode("after-page")}
                  aria-pressed={positionMode === "after-page"}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors ${
                    positionMode === "after-page"
                      ? "border-cobalt bg-cobalt-subtle text-cobalt"
                      : "border-line bg-page text-ink-soft hover:border-cobalt/60 hover:text-ink"
                  }`}
                >
                  <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                  After page
                </button>
              </div>

              {(positionMode === "to-page" || positionMode === "after-page") && (
                <div className="mt-3 flex items-center gap-2.5 rounded-control border border-line bg-page px-3 py-2">
                  <label htmlFor={pageNumId} className="text-xs font-medium text-ink">
                    {positionMode === "to-page" ? "Page number" : "After page"}
                  </label>
                  <input
                    ref={pageInputRef}
                    id={pageNumId}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={maxInput}
                    value={pageNumberInput}
                    onChange={(e) => setPageNumberInput(e.target.value)}
                    className="tabular h-8 w-20 rounded-control border border-line bg-sheet px-2 font-mono text-xs text-ink focus:border-cobalt focus:outline-none"
                  />
                  <span className="tabular text-[11px] text-ink-soft">of 1–{maxInput}</span>
                </div>
              )}
            </fieldset>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-8 rounded-control bg-cobalt px-3.5 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
          >
            Move {count === 1 ? "page" : `${count} pages`}
          </button>
        </div>
      </form>
    </dialog>
  );
}
