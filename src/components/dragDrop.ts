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
