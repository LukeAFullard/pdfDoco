import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown, Scissors, ZoomIn, ZoomOut } from "lucide-react";
import { GroupHeader } from "./GroupHeader";
import { PageCard } from "./PageCard";
import { pageDropIndex } from "./dragDrop";
import { PageActionsMenu, type PageAction } from "./PageActionsMenu";
import type { StudioMode } from "./QuickPeekModal";
import type { DocGroup, SourceFile, StampSpec } from "../state/types";
import type { PageSearchHit } from "../search/searchEngine";
import type { XRayReport } from "../xray/types";

function formatStampPreview(spec: StampSpec, index: number, total: number): string | null {
  if (!spec.enabled) return null;
  if (spec.mode === "pageNumbers") {
    if (spec.skipFirstPage && index === 0) return null;
    const off = spec.skipFirstPage && !spec.countSkipped ? -1 : 0;
    const n = spec.startAt + index + off;
    const tot = spec.startAt + Math.max(0, total - 1) + off;
    if (spec.format === "n") return `${n}`;
    if (spec.format === "page-n") return `Page ${n}`;
    if (spec.format === "n-slash-total") return `${n} / ${tot}`;
    return `Page ${n} of ${tot}`;
  }
  const digits = Math.max(1, Math.min(12, Math.round(spec.batesDigits || 6)));
  return `${spec.batesPrefix}${String(spec.batesStart + index).padStart(digits, "0")}${spec.batesSuffix}`;
}

const THUMB_SIZE_KEY = "pdfdoco-thumb-size";
export const THUMB_MIN = 110;
export const THUMB_MAX = 300;
const THUMB_DEFAULT = 150;

function getInitialThumbSize(): number {
  try {
    const n = Number(localStorage.getItem(THUMB_SIZE_KEY));
    if (Number.isFinite(n) && n >= THUMB_MIN && n <= THUMB_MAX) return n;
  } catch {
    // ignore
  }
  return THUMB_DEFAULT;
}

interface OrganizerCanvasProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  selectedIds: string[];
  searchHits?: Map<string, PageSearchHit>;
  hasActiveSearch?: boolean;
  blankBadges?: Record<string, "blank" | "nearly-blank">;
  stamps?: StampSpec;
  xrayReports?: Record<string, XRayReport>;
  collapsedGroupIds: string[];
  onToggleCollapse: (groupId: string) => void;
  onSetAllCollapsed: (collapsed: boolean) => void;
  onSelectPage: (pageId: string, e: React.MouseEvent) => void;
  onRotatePage: (pageId: string, delta: 90 | -90) => void;
  onOpenPageTool: (pageId: string, mode: StudioMode) => void;
  onDeletePage: (pageId: string) => void;
  onSplitGroup: (groupId: string, index: number) => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onDownloadGroup: (groupId: string) => void;
  onOpenFlipbook: (groupId: string) => void;
  onOpenCleanScan: (pageId: string) => void;
  onMakeSearchable: (groupId: string) => void;
  onOpenXRay: (groupId: string) => void;
  onMovePages: (
    pageIds: string[],
    targetGroupId: string,
    targetIndex: number,
    toastMessage?: string
  ) => void;
  onOpenMoveModal?: (pageIds: string[], initialGroupId: string) => void;
  onReorderGroups: (activeGroupId: string, overGroupId: string) => void;
  onToggleSelectGroup?: (groupId: string) => void;
  onClearSelection: () => void;
}

/** Sticky document chip: click to jump straight to a document, or drop dragged pages onto it. */
function JumpDropChip({
  group,
  isDraggingPage,
  onJump,
}: {
  group: DocGroup;
  isDraggingPage: boolean;
  onJump: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `jump-drop:${group.id}`,
    data: { type: "group-drop", groupId: group.id },
  });

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onJump}
      title={
        isDraggingPage
          ? `Drop here to move pages to end of ${group.name}`
          : `Jump to ${group.name} (${group.pages.length} ${group.pages.length === 1 ? "page" : "pages"})`
      }
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors ${
        isOver
          ? "border-cobalt bg-cobalt text-white shadow-sm dark:text-[#0F141A]"
          : isDraggingPage
            ? "border-dashed border-cobalt/60 bg-cobalt-subtle/70 text-cobalt"
            : "border-line bg-sheet text-ink hover:border-cobalt hover:text-cobalt"
      }`}
    >
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: isOver ? "currentColor" : group.colorToken }}
        aria-hidden="true"
      />
      <span className="max-w-[11rem] truncate">{group.name}</span>
      <span
        className={`tabular font-mono text-[10px] ${
          isOver ? "opacity-90" : "text-ink-soft"
        }`}
      >
        {group.pages.length}
      </span>
    </button>
  );
}

function SortableGroup({
  group,
  sources,
  selectedSet,
  searchHits,
  hasActiveSearch,
  blankBadges,
  stamps,
  xrayReports,
  stampGroupOffset,
  totalWorkspacePages,
  thumbSize,
  collapsed,
  onToggleCollapse,
  onOpenMenu,
  onSelectPage,
  onRotatePage,
  onOpenPageTool,
  onSplitGroup,
  onRenameGroup,
  onRemoveGroup,
  onDownloadGroup,
  onOpenFlipbook,
  onOpenCleanScan,
  onMakeSearchable,
  onOpenXRay,
  onToggleSelectGroup,
}: {
  group: DocGroup;
  sources: Record<string, SourceFile>;
  selectedSet: Set<string>;
  searchHits?: Map<string, PageSearchHit>;
  hasActiveSearch?: boolean;
  blankBadges?: Record<string, "blank" | "nearly-blank">;
  stamps?: StampSpec;
  xrayReports?: Record<string, XRayReport>;
  stampGroupOffset: number;
  totalWorkspacePages: number;
  thumbSize: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenMenu: (pageId: string, x: number, y: number) => void;
  onSelectPage: (pageId: string, e: React.MouseEvent) => void;
  onRotatePage: (pageId: string, delta: 90 | -90) => void;
  onOpenPageTool: (pageId: string, mode: StudioMode) => void;
  onSplitGroup: (groupId: string, index: number) => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onDownloadGroup: (groupId: string) => void;
  onOpenFlipbook: (groupId: string) => void;
  onOpenCleanScan: (pageId: string) => void;
  onMakeSearchable: (groupId: string) => void;
  onOpenXRay: (groupId: string) => void;
  onToggleSelectGroup?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.id,
    data: { type: "group", groupId: group.id },
  });

  const groupSourceIds = new Set(group.pages.map((p) => p.sourceId));
  const isSigned = [...groupSourceIds].some((id) => (sources[id]?.signatureCount ?? 0) > 0);
  const hasForm = [...groupSourceIds].some((id) => sources[id]?.hasForm);
  const isEncrypted = [...groupSourceIds].some((id) => sources[id]?.wasEncrypted);
  // Feature 9: strictly surface Clean Scan on fullPageImage scans (or image sources), NOT needsOcr
  const scanPages = group.pages.filter((p) => {
    const src = sources[p.sourceId];
    return src?.kind === "image" || Boolean(src?.signals?.[p.sourcePageIndex]?.fullPageImage);
  });
  const ocrPendingCount = group.pages.filter((p) => {
    const src = sources[p.sourceId];
    const needs = src?.kind === "image" || Boolean(src?.signals?.[p.sourcePageIndex]?.needsOcr);
    return needs && (!p.ocrOverlay?.length || Boolean(p.ocrStale));
  }).length;

  // Quiet X-Ray badge on GroupHeader only when a report already exists with notable notes
  let xrayBadgeLabel: string | undefined;
  let xrayBadgeTone: "amber" | "neutral" = "amber";
  if (xrayReports) {
    const firstPdfId = [...groupSourceIds].find((id) => sources[id]?.kind === "pdf");
    const rep = firstPdfId ? xrayReports[firstPdfId] : undefined;
    if (rep) {
      if (rep.unreadable) {
        xrayBadgeLabel = "Encrypted — can't inspect";
        xrayBadgeTone = "neutral";
      } else if (rep.revisions.length > 1) {
        xrayBadgeLabel = `Saved ${rep.revisions.length} times`;
      } else {
        const count = rep.findings.filter(
          (f) => f.category !== "publishing" && f.severity !== "info"
        ).length;
        if (count > 0) {
          xrayBadgeLabel = `${count} privacy ${count === 1 ? "note" : "notes"}`;
        }
      }
    }
  }

  return (
    <section
      ref={setNodeRef}
      data-group-id={group.id}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      className={`scroll-mt-28 rounded-panel border border-line bg-sheet/60 ${collapsed ? "px-4 py-2.5" : "p-4"}`}
    >
      <GroupHeader
        group={group}
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        selectedCount={group.pages.filter((p) => selectedSet.has(p.id)).length}
        allSelected={
          group.pages.length > 0 && group.pages.every((p) => selectedSet.has(p.id))
        }
        onToggleSelectGroup={onToggleSelectGroup}
        searchHitCount={
          hasActiveSearch ? group.pages.filter((p) => searchHits?.has(p.id)).length : 0
        }
        isSigned={isSigned}
        hasForm={hasForm}
        isEncrypted={isEncrypted}
        scanCount={scanPages.length}
        ocrPendingCount={ocrPendingCount}
        xrayBadgeLabel={xrayBadgeLabel}
        xrayBadgeTone={xrayBadgeTone}
        dragHandleProps={{ ...attributes, ...listeners }}
        onRename={(name) => onRenameGroup(group.id, name)}
        onDownload={() => onDownloadGroup(group.id)}
        onOpenFlipbook={() => onOpenFlipbook(group.id)}
        onOpenCleanScan={() => {
          if (scanPages[0]) onOpenCleanScan(scanPages[0].id);
        }}
        onMakeSearchable={() => onMakeSearchable(group.id)}
        onOpenXRay={() => onOpenXRay(group.id)}
        onOpenFillSign={() => {
          if (group.pages[0]) onOpenPageTool(group.pages[0].id, "fill-sign");
        }}
        onRemove={() => onRemoveGroup(group.id)}
      />

      {!collapsed && (
      <SortableContext items={group.pages.map((p) => p.id)} strategy={rectSortingStrategy}>
        <div
          className="grid gap-3"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(${thumbSize}px, calc(50% - 6px)), 1fr))`,
          }}
        >
          {group.pages.map((page, idx) => {
            const source = sources[page.sourceId];
            if (!source) return null;
            const hit = searchHits?.get(page.id);
            const stampLabel = stamps?.enabled
              ? formatStampPreview(stamps, stampGroupOffset + idx, totalWorkspacePages)
              : null;
            return (
              <div key={page.id} className="relative">
                <PageCard
                  page={page}
                  pageNumberInGroup={idx + 1}
                  source={source}
                  groupColor={group.colorToken}
                  isSelected={selectedSet.has(page.id)}
                  searchMatchCount={hit?.matchCount}
                  isSearchDimmed={Boolean(hasActiveSearch && !hit)}
                  blankStatus={blankBadges?.[page.id]}
                  stampLabel={stampLabel}
                  stampLegend={stamps?.enabled && stamps.mode === "bates" ? stamps.legend.trim() || undefined : undefined}
                  stampPosition={stamps?.position}
                  stampWhiteBacking={stamps?.whiteBacking}
                  thumbSize={thumbSize}
                  onSelect={(e) => {
                    e.stopPropagation();
                    onSelectPage(page.id, e);
                  }}
                  onRotate={() => onRotatePage(page.id, 90)}
                  onPeek={() => onOpenPageTool(page.id, "preview")}
                  onMagicCopy={() => onOpenPageTool(page.id, "magic-copy")}
                  onOpenMenu={(x, y) => onOpenMenu(page.id, x, y)}
                />

                {/* Hover-between-pages scissors split divider */}
                {idx < group.pages.length - 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSplitGroup(group.id, idx + 1);
                    }}
                    title="Split document here"
                    aria-label={`Split ${group.name} after page ${idx + 1}`}
                    className="group/split absolute -right-3 top-1/2 z-10 flex h-8 w-3 -translate-y-1/2 items-center justify-center rounded-control text-transparent transition-all hover:w-7 hover:border hover:border-cobalt hover:bg-sheet hover:text-cobalt hover:shadow-sm focus:w-7 focus:border focus:border-cobalt focus:bg-sheet focus:text-cobalt coarse:hidden"
                  >
                    <Scissors className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover/split:opacity-100 group-focus/split:opacity-100" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </SortableContext>
      )}
    </section>
  );
}

export function OrganizerCanvas({
  groups,
  sources,
  selectedIds,
  searchHits,
  hasActiveSearch,
  blankBadges,
  stamps,
  xrayReports,
  collapsedGroupIds,
  onToggleCollapse,
  onSetAllCollapsed,
  onSelectPage,
  onRotatePage,
  onOpenPageTool,
  onDeletePage,
  onSplitGroup,
  onRenameGroup,
  onRemoveGroup,
  onDownloadGroup,
  onOpenFlipbook,
  onOpenCleanScan,
  onMakeSearchable,
  onOpenXRay,
  onMovePages,
  onOpenMoveModal,
  onReorderGroups,
  onToggleSelectGroup,
  onClearSelection,
}: OrganizerCanvasProps) {
  const [thumbSize, setThumbSize] = useState<number>(getInitialThumbSize);
  const [menu, setMenu] = useState<{ pageId: string; x: number; y: number } | null>(null);
  const collapsedSet = new Set(collapsedGroupIds);
  const totalPages = groups.reduce((n, g) => n + g.pages.length, 0);
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsedSet.has(g.id));

  // Remembered only when the user changes it, so nothing is stored by default
  const changeThumbSize = useCallback((update: (v: number) => number) => {
    setThumbSize((v) => {
      const next = Math.min(THUMB_MAX, Math.max(THUMB_MIN, update(v)));
      try {
        localStorage.setItem(THUMB_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);
  const menuPage = menu
    ? groups
        .flatMap((g) => g.pages.map((p, i) => ({ p, i, g })))
        .find((x) => x.p.id === menu.pageId)
    : undefined;
  const menuIsScan = Boolean(
    menuPage &&
      (sources[menuPage.p.sourceId]?.kind === "image" ||
        sources[menuPage.p.sourceId]?.signals?.[menuPage.p.sourcePageIndex]?.fullPageImage)
  );
  const [activeDrag, setActiveDrag] = useState<{ type: "page" | "group"; id: string; count: number } | null>(
    null
  );
  const selectedSet = new Set(selectedIds);

  const runMenuAction = (pageId: string, action: PageAction) => {
    if (action.kind === "tool") onOpenPageTool(pageId, action.mode);
    else if (action.kind === "rotate") onRotatePage(pageId, action.delta);
    else if (action.kind === "splitAfter") {
      if (menuPage) onSplitGroup(menuPage.g.id, menuPage.i + 1);
    } else if (action.kind === "moveFront") {
      if (!menuPage) return;
      const movingIds = selectedSet.has(pageId) ? selectedIds : [pageId];
      const w = movingIds.length === 1 ? "page" : "pages";
      onMovePages(
        movingIds,
        menuPage.g.id,
        0,
        `Moved ${movingIds.length} ${w} to start of ${menuPage.g.name}`
      );
    } else if (action.kind === "moveBack") {
      if (!menuPage) return;
      const movingIds = selectedSet.has(pageId) ? selectedIds : [pageId];
      const w = movingIds.length === 1 ? "page" : "pages";
      onMovePages(
        movingIds,
        menuPage.g.id,
        menuPage.g.pages.length,
        `Moved ${movingIds.length} ${w} to end of ${menuPage.g.name}`
      );
    } else if (action.kind === "moveTo") {
      if (!menuPage) return;
      const movingIds = selectedSet.has(pageId) ? selectedIds : [pageId];
      onOpenMoveModal?.(movingIds, menuPage.g.id);
    } else if (action.kind === "moveSelectedBefore") {
      if (!menuPage || selectedIds.length === 0) return;
      const w = selectedIds.length === 1 ? "page" : "pages";
      onMovePages(
        selectedIds,
        menuPage.g.id,
        menuPage.i,
        `Moved ${selectedIds.length} ${w} before page ${menuPage.i + 1} of ${menuPage.g.name}`
      );
    } else if (action.kind === "moveSelectedAfter") {
      if (!menuPage || selectedIds.length === 0) return;
      const w = selectedIds.length === 1 ? "page" : "pages";
      onMovePages(
        selectedIds,
        menuPage.g.id,
        menuPage.i + 1,
        `Moved ${selectedIds.length} ${w} after page ${menuPage.i + 1} of ${menuPage.g.name}`
      );
    } else onDeletePage(pageId);
  };

  // Mouse: drag after moving 6 px. Touch: press and hold, then drag, so a quick swipe still
  // scrolls the page list.
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    })
  );

  // Prioritize sticky jump-strip chips ONLY when the pointer is directly over one;
  // otherwise exclude jump chips from closestCenter so grid reordering is unaffected.
  const collisionDetection: CollisionDetection = useCallback((args) => {
    if (args.active.data.current?.type === "page") {
      const pointerHits = pointerWithin(args).filter(
        (c) => c.data?.droppableContainer?.data?.current?.type === "group-drop"
      );
      if (pointerHits.length > 0) return pointerHits;
    }
    const gridContainers = args.droppableContainers.filter(
      (c) => c.data.current?.type !== "group-drop"
    );
    return closestCenter({ ...args, droppableContainers: gridContainers });
  }, []);

  const findPageLocation = (pageId: string) => {
    for (const g of groups) {
      const idx = g.pages.findIndex((p) => p.id === pageId);
      if (idx !== -1) return { groupId: g.id, index: idx };
    }
    return null;
  };

  const handleJumpToGroup = (groupId: string) => {
    if (collapsedSet.has(groupId)) {
      onToggleCollapse(groupId);
    }
    requestAnimationFrame(() => {
      const el = Array.from(document.querySelectorAll<HTMLElement>("[data-group-id]")).find(
        (node) => node.dataset.groupId === groupId
      );
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as { type?: "page" | "group" } | undefined;
    const id = String(event.active.id);
    if (data?.type === "group") {
      setActiveDrag({ type: "group", id, count: 1 });
    } else {
      const count = selectedSet.has(id) ? selectedIds.length : 1;
      setActiveDrag({ type: "page", id, count });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDrag(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeData = active.data.current as { type?: "page" | "group" } | undefined;
    const overData = over.data.current as
      | { type?: "page" | "group" | "group-drop"; groupId?: string }
      | undefined;

    if (activeData?.type === "group") {
      const targetGroupId =
        overData?.type === "group"
          ? String(over.id)
          : findPageLocation(String(over.id))?.groupId;
      if (targetGroupId && targetGroupId !== String(active.id)) {
        onReorderGroups(String(active.id), targetGroupId);
      }
      return;
    }

    // Dragging page(s)
    const activePageId = String(active.id);
    const movingIds = selectedSet.has(activePageId) ? selectedIds : [activePageId];

    if (overData?.type === "group-drop" && overData.groupId) {
      const targetGroup = groups.find((g) => g.id === overData.groupId);
      if (targetGroup) {
        const w = movingIds.length === 1 ? "page" : "pages";
        onMovePages(
          movingIds,
          targetGroup.id,
          targetGroup.pages.length,
          `Moved ${movingIds.length} ${w} to end of ${targetGroup.name}`
        );
      }
      return;
    }

    if (overData?.type === "group") {
      const targetGroup = groups.find((g) => g.id === String(over.id));
      if (targetGroup) {
        onMovePages(movingIds, targetGroup.id, targetGroup.pages.length);
      }
      return;
    }

    const overLoc = findPageLocation(String(over.id));
    if (overLoc) {
      onMovePages(movingIds, overLoc.groupId, pageDropIndex(findPageLocation(activePageId), overLoc));
    }
  };

  return (
    <main
      onClick={() => onClearSelection()}
      className="mx-auto max-w-[1440px] space-y-4 px-3 pb-28 pt-3 sm:px-4"
    >
      {/* View controls: collapse documents and size thumbnails */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1 text-xs text-ink-soft"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="tabular">
          <span className="font-medium text-ink">
            {groups.length} {groups.length === 1 ? "document" : "documents"}
          </span>{" "}
          · {totalPages} {totalPages === 1 ? "page" : "pages"}
          <span className="hidden lg:inline">
            {" "}
            · Click a page for tools, double-click to open, right-click for everything
          </span>
        </p>
        <div className="flex items-center gap-3">
          {groups.length > 1 && (
            <button
              type="button"
              onClick={() => onSetAllCollapsed(!allCollapsed)}
              className="inline-flex h-7 items-center gap-1.5 rounded-control px-2 font-medium text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              )}
              {allCollapsed ? "Expand all" : "Collapse all"}
            </button>
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => changeThumbSize((v) => v - 30)}
              aria-label="Smaller thumbnails"
              title="Smaller thumbnails"
              className="rounded-control p-1 hover:bg-cobalt-subtle hover:text-ink"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={THUMB_MIN}
              max={THUMB_MAX}
              step={10}
              value={thumbSize}
              onChange={(e) => {
                const n = Number(e.target.value);
                changeThumbSize(() => n);
              }}
              aria-label="Thumbnail size"
              className="h-1 w-24 cursor-pointer accent-cobalt sm:w-32"
            />
            <button
              type="button"
              onClick={() => changeThumbSize((v) => v + 30)}
              aria-label="Larger thumbnails"
              title="Larger thumbnails"
              className="rounded-control p-1 hover:bg-cobalt-subtle hover:text-ink"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {menu && menuPage && (
        <PageActionsMenu
          x={menu.x}
          y={menu.y}
          title={`Page ${menuPage.i + 1} · ${menuPage.g.name}`}
          isScan={menuIsScan}
          canSplitAfter={menuPage.i < menuPage.g.pages.length - 1}
          canMoveFront={selectedSet.has(menuPage.p.id) ? true : menuPage.i > 0}
          canMoveBack={
            selectedSet.has(menuPage.p.id) ? true : menuPage.i < menuPage.g.pages.length - 1
          }
          insertSelectedCount={
            selectedIds.length > 0 && !selectedSet.has(menuPage.p.id) ? selectedIds.length : 0
          }
          onAction={(action) => runMenuAction(menu.pageId, action)}
          onClose={closeMenu}
        />
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {groups.length >= 2 && (
          <nav
            aria-label="Jump to document"
            onClick={(e) => e.stopPropagation()}
            className="sticky top-14 z-20 -mx-1 flex items-center gap-1.5 overflow-x-auto rounded-panel border border-line/80 bg-page/95 px-2 py-1.5 backdrop-blur-sm"
          >
            <span className="shrink-0 text-[11px] font-medium text-ink-soft">
              {activeDrag?.type === "page" ? "Drop into:" : "Documents:"}
            </span>
            {groups.map((group) => (
              <JumpDropChip
                key={group.id}
                group={group}
                isDraggingPage={activeDrag?.type === "page"}
                onJump={() => handleJumpToGroup(group.id)}
              />
            ))}
          </nav>
        )}
        <SortableContext items={groups.map((g) => g.id)} strategy={verticalListSortingStrategy}>
          {(() => {
            const totalWorkspacePages = groups.reduce((n, g) => n + g.pages.length, 0);
            let runningOffset = 0;
            return groups.map((group) => {
              const offset = runningOffset;
              runningOffset += group.pages.length;
              return (
                <SortableGroup
                  key={group.id}
                  group={group}
                  sources={sources}
                  selectedSet={selectedSet}
                  searchHits={searchHits}
                  hasActiveSearch={hasActiveSearch}
                  blankBadges={blankBadges}
                  stamps={stamps}
                  xrayReports={xrayReports}
                  stampGroupOffset={offset}
                  totalWorkspacePages={totalWorkspacePages}
                  thumbSize={thumbSize}
                  collapsed={collapsedSet.has(group.id)}
                  onToggleCollapse={() => onToggleCollapse(group.id)}
                  onOpenMenu={(pageId, x, y) => setMenu({ pageId, x, y })}
                  onSelectPage={onSelectPage}
                  onRotatePage={onRotatePage}
                  onOpenPageTool={onOpenPageTool}
                  onSplitGroup={onSplitGroup}
                  onRenameGroup={onRenameGroup}
                  onRemoveGroup={onRemoveGroup}
                  onDownloadGroup={onDownloadGroup}
                  onOpenFlipbook={onOpenFlipbook}
                  onOpenCleanScan={onOpenCleanScan}
                  onMakeSearchable={onMakeSearchable}
                  onOpenXRay={onOpenXRay}
                  onToggleSelectGroup={
                    onToggleSelectGroup ? () => onToggleSelectGroup(group.id) : undefined
                  }
                />
              );
            });
          })()}
        </SortableContext>

        <DragOverlay>
          {activeDrag?.type === "page" && (
            <div className="flex items-center gap-2 rounded-panel border border-cobalt bg-sheet px-3 py-2 shadow-md">
              <span className="tabular font-mono text-xs font-semibold text-cobalt">
                Moving {activeDrag.count} {activeDrag.count === 1 ? "page" : "pages"}
              </span>
            </div>
          )}
          {activeDrag?.type === "group" && (
            <div className="rounded-panel border border-cobalt bg-sheet px-3 py-2 text-xs font-semibold text-cobalt shadow-md">
              Reordering group
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </main>
  );
}
