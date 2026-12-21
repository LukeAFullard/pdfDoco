import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import { Scissors } from "lucide-react";
import { GroupHeader } from "./GroupHeader";
import { PageCard } from "./PageCard";
import type { DocGroup, SourceFile } from "../state/types";
import type { PageSearchHit } from "../search/searchEngine";

interface OrganizerCanvasProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  selectedIds: string[];
  searchHits?: Map<string, PageSearchHit>;
  hasActiveSearch?: boolean;
  onSelectPage: (pageId: string, e: React.MouseEvent) => void;
  onRotatePage: (pageId: string) => void;
  onPeekPage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onSplitGroup: (groupId: string, index: number) => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onDownloadGroup: (groupId: string) => void;
  onOpenFlipbook: (groupId: string) => void;
  onOpenCleanScan: (pageId: string) => void;
  onMakeSearchable: (groupId: string) => void;
  onMovePages: (pageIds: string[], targetGroupId: string, targetIndex: number) => void;
  onReorderGroups: (activeGroupId: string, overGroupId: string) => void;
  onClearSelection: () => void;
}

function SortableGroup({
  group,
  sources,
  selectedSet,
  searchHits,
  hasActiveSearch,
  onSelectPage,
  onRotatePage,
  onPeekPage,
  onDeletePage,
  onSplitGroup,
  onRenameGroup,
  onRemoveGroup,
  onDownloadGroup,
  onOpenFlipbook,
  onOpenCleanScan,
  onMakeSearchable,
}: {
  group: DocGroup;
  sources: Record<string, SourceFile>;
  selectedSet: Set<string>;
  searchHits?: Map<string, PageSearchHit>;
  hasActiveSearch?: boolean;
  onSelectPage: (pageId: string, e: React.MouseEvent) => void;
  onRotatePage: (pageId: string) => void;
  onPeekPage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onSplitGroup: (groupId: string, index: number) => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onDownloadGroup: (groupId: string) => void;
  onOpenFlipbook: (groupId: string) => void;
  onOpenCleanScan: (pageId: string) => void;
  onMakeSearchable: (groupId: string) => void;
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

  return (
    <section
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      className="rounded-panel border border-line bg-sheet/60 p-4"
    >
      <GroupHeader
        group={group}
        isSigned={isSigned}
        hasForm={hasForm}
        isEncrypted={isEncrypted}
        scanCount={scanPages.length}
        ocrPendingCount={ocrPendingCount}
        dragHandleProps={{ ...attributes, ...listeners }}
        onRename={(name) => onRenameGroup(group.id, name)}
        onDownload={() => onDownloadGroup(group.id)}
        onOpenFlipbook={() => onOpenFlipbook(group.id)}
        onOpenCleanScan={() => {
          if (scanPages[0]) onOpenCleanScan(scanPages[0].id);
        }}
        onMakeSearchable={() => onMakeSearchable(group.id)}
        onRemove={() => onRemoveGroup(group.id)}
      />

      <SortableContext items={group.pages.map((p) => p.id)} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {group.pages.map((page, idx) => {
            const source = sources[page.sourceId];
            if (!source) return null;
            const hit = searchHits?.get(page.id);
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
                  onSelect={(e) => {
                    e.stopPropagation();
                    onSelectPage(page.id, e);
                  }}
                  onRotate={() => onRotatePage(page.id)}
                  onPeek={() => onPeekPage(page.id)}
                  onDelete={() => onDeletePage(page.id)}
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
                    className="group/split absolute -right-3 top-1/2 z-10 flex h-8 w-3 -translate-y-1/2 items-center justify-center rounded-control text-transparent transition-all hover:w-7 hover:border hover:border-cobalt hover:bg-sheet hover:text-cobalt hover:shadow-sm focus:w-7 focus:border focus:border-cobalt focus:bg-sheet focus:text-cobalt"
                  >
                    <Scissors className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover/split:opacity-100 group-focus/split:opacity-100" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </SortableContext>
    </section>
  );
}

export function OrganizerCanvas({
  groups,
  sources,
  selectedIds,
  searchHits,
  hasActiveSearch,
  onSelectPage,
  onRotatePage,
  onPeekPage,
  onDeletePage,
  onSplitGroup,
  onRenameGroup,
  onRemoveGroup,
  onDownloadGroup,
  onOpenFlipbook,
  onOpenCleanScan,
  onMakeSearchable,
  onMovePages,
  onReorderGroups,
  onClearSelection,
}: OrganizerCanvasProps) {
  const [activeDrag, setActiveDrag] = useState<{ type: "page" | "group"; id: string; count: number } | null>(
    null
  );
  const selectedSet = new Set(selectedIds);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const findPageLocation = (pageId: string) => {
    for (const g of groups) {
      const idx = g.pages.findIndex((p) => p.id === pageId);
      if (idx !== -1) return { groupId: g.id, index: idx };
    }
    return null;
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
    const overData = over.data.current as { type?: "page" | "group"; groupId?: string } | undefined;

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

    if (overData?.type === "group") {
      const targetGroup = groups.find((g) => g.id === String(over.id));
      if (targetGroup) {
        onMovePages(movingIds, targetGroup.id, targetGroup.pages.length);
      }
      return;
    }

    const overLoc = findPageLocation(String(over.id));
    if (overLoc) {
      onMovePages(movingIds, overLoc.groupId, overLoc.index);
    }
  };

  return (
    <main
      onClick={() => onClearSelection()}
      className="mx-auto max-w-[1440px] space-y-5 px-4 pb-28 pt-5"
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={groups.map((g) => g.id)} strategy={verticalListSortingStrategy}>
          {groups.map((group) => (
            <SortableGroup
              key={group.id}
              group={group}
              sources={sources}
              selectedSet={selectedSet}
              searchHits={searchHits}
              hasActiveSearch={hasActiveSearch}
              onSelectPage={onSelectPage}
              onRotatePage={onRotatePage}
              onPeekPage={onPeekPage}
              onDeletePage={onDeletePage}
              onSplitGroup={onSplitGroup}
              onRenameGroup={onRenameGroup}
              onRemoveGroup={onRemoveGroup}
              onDownloadGroup={onDownloadGroup}
              onOpenFlipbook={onOpenFlipbook}
              onOpenCleanScan={onOpenCleanScan}
              onMakeSearchable={onMakeSearchable}
            />
          ))}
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
