/** Where a page sits: its document (group) and its position in that document. */
export interface PageLocation {
  groupId: string;
  index: number;
}

/**
 * The MOVE_PAGES `targetIndex` for a page dropped onto another page. It matches what the
 * drag preview shows (dnd-kit's sortable strategy): the dropped page takes the place of the
 * page it was dropped on. Within one document, dragging forward means landing after that
 * page, because MOVE_PAGES inserts before the target index once the moved pages are taken
 * out.
 */
export function pageDropIndex(active: PageLocation | null | undefined, over: PageLocation): number {
  if (active && active.groupId === over.groupId && active.index < over.index) return over.index + 1;
  return over.index;
}

/**
 * Computes the MOVE_PAGES `targetIndex` in `targetPageIds` so that after removing any
 * moved pages already in the target document, the moved pages land starting at 1-based
 * position `oneBasedPosition` (clamped to [1, remainingCount + 1]).
 */
export function indexForFinalPosition(
  targetPageIds: readonly string[],
  movingIds: Iterable<string>,
  oneBasedPosition: number
): number {
  const moving = movingIds instanceof Set ? movingIds : new Set(movingIds);
  const desiredSlot = Math.max(0, Math.floor(oneBasedPosition) - 1);
  let seenRemaining = 0;
  for (let i = 0; i < targetPageIds.length; i++) {
    if (moving.has(targetPageIds[i])) continue;
    if (seenRemaining === desiredSlot) return i;
    seenRemaining++;
  }
  return targetPageIds.length;
}

/**
 * Computes the MOVE_PAGES `targetIndex` immediately after the target document's current
 * 1-based page number `oneBasedPageNumber`.
 */
export function indexAfterPage(targetPageCount: number, oneBasedPageNumber: number): number {
  return Math.max(0, Math.min(targetPageCount, Math.floor(oneBasedPageNumber)));
}
