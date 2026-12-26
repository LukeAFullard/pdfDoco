import type {
  CleanOptions,
  CleanScanSpec,
  CropInsetsPt,
  DocGroup,
  DocInfoEdits,
  FillSignItem,
  OcrLine,
  PageRef,
  PageSignals,
  ParsedLitePage,
  Rotation,
  SourceFile,
  SrcRect,
  StampSpec,
} from "./types";
import { totalRotation, visualToSourceInsets } from "../pdf/coords";

export const GROUP_COLORS = [
  "#2A4BD7",
  "#9A6E22",
  "#1E7F57",
  "#8A4B9E",
  "#B93A2B",
  "#2C7A8C",
];

const MAX_HISTORY = 50;

export interface WorkspaceSnapshot {
  groups: DocGroup[];
  stamps?: StampSpec;
}

export interface WorkspaceState {
  sources: Record<string, SourceFile>;
  groups: DocGroup[];
  selectedIds: string[];
  lastSelectedId: string | null;
  history: {
    past: WorkspaceSnapshot[];
    future: WorkspaceSnapshot[];
  };
  nextColorIdx: number;
  stamps?: StampSpec;
  cleanOnExport: CleanOptions;
  editRevision: number;
  lastExportedRevision: number;
}

export const initialWorkspaceState: WorkspaceState = {
  sources: {},
  groups: [],
  selectedIds: [],
  lastSelectedId: null,
  history: { past: [], future: [] },
  nextColorIdx: 0,
  cleanOnExport: {},
  editRevision: 0,
  lastExportedRevision: 0,
};

export type WorkspaceAction =
  | { type: "ADD_FILES"; entries: Array<{ source: SourceFile; groupName?: string }>; groupImagesTogether?: boolean }
  | { type: "REORDER_GROUPS"; activeGroupId: string; overGroupId: string }
  | { type: "RENAME_GROUP"; groupId: string; name: string }
  | { type: "REMOVE_GROUP"; groupId: string }
  | { type: "MOVE_PAGES"; pageIds: string[]; targetGroupId: string; targetIndex: number }
  | { type: "SPLIT_GROUP_AT"; groupId: string; index: number }
  | { type: "EXTRACT_SELECTED_TO_GROUP"; pageIds?: string[]; name?: string }
  | { type: "ROTATE_PAGES"; pageIds: string[]; delta: 90 | -90 }
  | {
      type: "SET_CROP";
      pageIds: string[];
      visualInsets: CropInsetsPt | undefined;
      sources: Record<string, SourceFile>;
    }
  | { type: "ADD_REDACTION"; pageId: string; rect: SrcRect }
  | { type: "ADD_REDACTIONS_BATCH"; items: Array<{ pageId: string; rect: SrcRect }> }
  | { type: "UPDATE_REDACTION"; pageId: string; index: number; rect: SrcRect }
  | { type: "DELETE_REDACTION"; pageId: string; index: number }
  | { type: "ADD_FILL_ITEM"; pageId: string; item: FillSignItem }
  | { type: "UPDATE_FILL_ITEM"; pageId: string; itemId: string; patch: Partial<FillSignItem>; recordHistory?: boolean }
  | { type: "DELETE_FILL_ITEM"; pageId: string; itemId: string }
  | {
      type: "SET_FORM_VALUE";
      groupId: string;
      sourceId: string;
      fieldName: string;
      value: string | boolean;
    }
  | { type: "SET_KEEP_FORM_FIELDS_EDITABLE"; groupId: string; keepEditable: boolean }
  | {
      type: "SET_CLEAN_SCAN";
      pageIds: string[];
      preset?: CleanScanSpec["preset"];
      deskew?: boolean;
      angleByPageId?: Record<string, number>;
      clear?: boolean;
    }
  | { type: "SET_PAGE_OCR"; pageId: string; lines: OcrLine[] }
  | { type: "DELETE_PAGES"; pageIds: string[] }
  | { type: "SET_STAMPS"; stamps: StampSpec | undefined }
  | { type: "SET_GROUP_DOCINFO"; groupId: string; docInfo: DocInfoEdits | undefined }
  | { type: "SET_ALL_GROUPS_DOCINFO_BATCH"; patch: Pick<DocInfoEdits, "author" | "language" | "keywords"> }
  | { type: "SET_CLEAN_ON_EXPORT"; cleanOnExport: CleanOptions }
  | { type: "MARK_EXPORTED"; revision?: number }
  | {
      type: "RESTORE_WORKSPACE";
      sources: Record<string, SourceFile>;
      groups: DocGroup[];
      stamps?: StampSpec;
      cleanOnExport?: CleanOptions;
    }
  | { type: "SELECT_SINGLE"; pageId: string }
  | { type: "SELECT_IDS"; pageIds: string[] }
  | { type: "TOGGLE_SELECT"; pageId: string }
  | { type: "SELECT_RANGE"; pageId: string }
  | { type: "SELECT_ALL" }
  | { type: "CLEAR_SELECTION" }
  | {
      type: "UPDATE_SOURCE_PARSE";
      sourceId: string;
      signals: PageSignals[];
      pages: ParsedLitePage[];
    }
  | {
      type: "SET_SOURCE_SIGNALS";
      sourceId: string;
      signals: PageSignals[];
    }
  | {
      type: "SET_SOURCE_PARSE_STATUS";
      sourceId: string;
      status: "idle" | "parsing" | "done" | "error";
      error?: string;
    }
  | { type: "UNDO" }
  | { type: "REDO" };

let idCounter = 1;
export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
}

function cloneFillItem(item: FillSignItem): FillSignItem {
  if (item.kind === "signature-vector") {
    return {
      ...item,
      rect: { ...item.rect },
      strokes: item.strokes.map((s) => ({ points: s.points.map((pt) => ({ ...pt })) })),
    };
  }
  if (item.kind === "signature-image") {
    // Keep immutable pngBytes reference so undo snapshots do not duplicate image buffers in RAM.
    return { ...item, rect: { ...item.rect } };
  }
  return { ...item, rect: { ...item.rect } };
}

function cloneGroups(groups: DocGroup[]): DocGroup[] {
  return groups.map((g) => ({
    ...g,
    docInfo: g.docInfo ? { ...g.docInfo } : undefined,
    keepFormFieldsEditable: g.keepFormFieldsEditable,
    pages: g.pages.map((p) => ({
      ...p,
      cleanScan: p.cleanScan ? { ...p.cleanScan } : undefined,
      redactions: p.redactions.map((r) => ({ ...r })),
      fillItems: p.fillItems ? p.fillItems.map(cloneFillItem) : undefined,
      formValues: p.formValues ? { ...p.formValues } : undefined,
    })),
  }));
}

function makeSnapshot(state: WorkspaceState): WorkspaceSnapshot {
  return {
    groups: cloneGroups(state.groups),
    stamps: state.stamps ? { ...state.stamps } : undefined,
  };
}

function pushHistory(
  state: WorkspaceState,
  nextGroups: DocGroup[],
  opts?: { bumpRevision?: boolean; nextStamps?: StampSpec | undefined; hasStamps?: boolean }
): WorkspaceState {
  const past = [...state.history.past, makeSnapshot(state)];
  if (past.length > MAX_HISTORY) past.shift();
  const bump = opts?.bumpRevision !== false;
  return {
    ...state,
    groups: nextGroups,
    stamps: opts?.hasStamps ? opts.nextStamps : state.stamps,
    editRevision: bump ? state.editRevision + 1 : state.editRevision,
    history: { past, future: [] },
  };
}

function allPageIds(groups: DocGroup[]): string[] {
  return groups.flatMap((g) => g.pages.map((p) => p.id));
}

function pruneSelection(selectedIds: string[], groups: DocGroup[]): string[] {
  const valid = new Set(allPageIds(groups));
  return selectedIds.filter((id) => valid.has(id));
}

function stripExt(filename: string): string {
  return filename.replace(/\.[^.]+$/, "") || filename;
}

function uniqueGroupName(existing: DocGroup[], base: string): string {
  const names = new Set(existing.map((g) => g.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "ADD_FILES": {
      if (action.entries.length === 0) return state;
      const nextSources = { ...state.sources };
      const nextGroups = cloneGroups(state.groups);
      let colorIdx = state.nextColorIdx;

      const imagePages: PageRef[] = [];
      let imageGroupLabel = "Images";

      for (const { source, groupName } of action.entries) {
        nextSources[source.id] = source;
        const pages: PageRef[] = Array.from({ length: source.pageCount }, (_, i) => ({
          id: makeId("pg"),
          sourceId: source.id,
          sourcePageIndex: i,
          rotation: 0,
          redactions: [],
        }));

        if (source.kind === "image" && action.groupImagesTogether !== false) {
          imagePages.push(...pages);
          if (groupName) imageGroupLabel = groupName;
        } else {
          const baseName = groupName ?? stripExt(source.name);
          nextGroups.push({
            id: makeId("grp"),
            name: uniqueGroupName(nextGroups, baseName),
            colorToken: GROUP_COLORS[colorIdx++ % GROUP_COLORS.length],
            pages,
          });
        }
      }

      if (imagePages.length > 0) {
        const baseName =
          imagePages.length === 1 && action.entries.length === 1
            ? stripExt(action.entries[0].source.name)
            : imageGroupLabel;
        nextGroups.push({
          id: makeId("grp"),
          name: uniqueGroupName(nextGroups, baseName),
          colorToken: GROUP_COLORS[colorIdx++ % GROUP_COLORS.length],
          pages: imagePages,
        });
      }

      const withHist = pushHistory(state, nextGroups, { bumpRevision: false });
      return {
        ...withHist,
        sources: nextSources,
        nextColorIdx: colorIdx,
      };
    }

    case "REORDER_GROUPS": {
      const from = state.groups.findIndex((g) => g.id === action.activeGroupId);
      const to = state.groups.findIndex((g) => g.id === action.overGroupId);
      if (from === -1 || to === -1 || from === to) return state;
      const nextGroups = cloneGroups(state.groups);
      const [moved] = nextGroups.splice(from, 1);
      nextGroups.splice(to, 0, moved);
      return pushHistory(state, nextGroups);
    }

    case "RENAME_GROUP": {
      const trimmed = action.name.trim();
      if (!trimmed) return state;
      const target = state.groups.find((g) => g.id === action.groupId);
      if (!target || target.name === trimmed) return state;
      const nextGroups = state.groups.map((g) => (g.id === action.groupId ? { ...g, name: trimmed } : g));
      return pushHistory(state, nextGroups);
    }

    case "REMOVE_GROUP": {
      const nextGroups = state.groups.filter((g) => g.id !== action.groupId);
      if (nextGroups.length === state.groups.length) return state;
      const withHist = pushHistory(state, nextGroups);
      return {
        ...withHist,
        selectedIds: pruneSelection(state.selectedIds, nextGroups),
        lastSelectedId: null,
      };
    }

    case "MOVE_PAGES": {
      const idSet = new Set(action.pageIds);
      if (idSet.size === 0) return state;
      const targetGroupExists = state.groups.some((g) => g.id === action.targetGroupId);
      if (!targetGroupExists) return state;

      // Preserve document order of moved pages
      const movedPages: PageRef[] = [];
      let removedBeforeTarget = 0;
      const intermediate = state.groups.map((g) => {
        const remaining: PageRef[] = [];
        g.pages.forEach((p, idx) => {
          if (idSet.has(p.id)) {
            movedPages.push({ ...p });
            if (g.id === action.targetGroupId && idx < action.targetIndex) {
              removedBeforeTarget++;
            }
          } else {
            remaining.push({ ...p });
          }
        });
        return { ...g, pages: remaining };
      });

      if (movedPages.length === 0) return state;

      const adjustedIndex = Math.max(0, action.targetIndex - removedBeforeTarget);
      const nextGroups = intermediate
        .map((g) => {
          if (g.id !== action.targetGroupId) return g;
          const insertAt = Math.min(adjustedIndex, g.pages.length);
          const pages = [...g.pages];
          pages.splice(insertAt, 0, ...movedPages);
          return { ...g, pages };
        })
        .filter((g) => g.pages.length > 0 || g.id === action.targetGroupId);

      // Avoid empty history entries when order didn't change
      const prevOrder = allPageIds(state.groups).join(",");
      const nextOrder = allPageIds(nextGroups).join(",");
      const prevGrpMap = state.groups.map((g) => `${g.id}:${g.pages.length}`).join(",");
      const nextGrpMap = nextGroups.map((g) => `${g.id}:${g.pages.length}`).join(",");
      if (prevOrder === nextOrder && prevGrpMap === nextGrpMap) return state;

      return pushHistory(state, nextGroups);
    }

    case "SPLIT_GROUP_AT": {
      const idx = state.groups.findIndex((g) => g.id === action.groupId);
      if (idx === -1) return state;
      const group = state.groups[idx];
      if (action.index <= 0 || action.index >= group.pages.length) return state;

      const leftPages = group.pages.slice(0, action.index);
      const rightPages = group.pages.slice(action.index);

      const base = group.name.replace(/ \(part \d+\)$/, "");
      const nextGroups = cloneGroups(state.groups);
      const left: DocGroup = {
        ...group,
        name: `${base} (part 1)`,
        pages: leftPages,
      };
      const right: DocGroup = {
        id: makeId("grp"),
        name: uniqueGroupName(nextGroups, `${base} (part 2)`),
        colorToken: GROUP_COLORS[state.nextColorIdx % GROUP_COLORS.length],
        pages: rightPages,
      };
      nextGroups.splice(idx, 1, left, right);

      const withHist = pushHistory(state, nextGroups);
      return { ...withHist, nextColorIdx: state.nextColorIdx + 1 };
    }

    case "EXTRACT_SELECTED_TO_GROUP": {
      const idSet = new Set(action.pageIds ?? state.selectedIds);
      if (idSet.size === 0) return state;

      const extracted: PageRef[] = [];
      const nextGroups = state.groups
        .map((g) => {
          const keep: PageRef[] = [];
          for (const p of g.pages) {
            if (idSet.has(p.id)) extracted.push({ ...p });
            else keep.push({ ...p });
          }
          return { ...g, pages: keep };
        })
        .filter((g) => g.pages.length > 0);

      if (extracted.length === 0) return state;

      const newGroup: DocGroup = {
        id: makeId("grp"),
        name: uniqueGroupName(nextGroups, action.name ?? "Extracted"),
        colorToken: GROUP_COLORS[state.nextColorIdx % GROUP_COLORS.length],
        pages: extracted,
      };
      nextGroups.push(newGroup);

      const withHist = pushHistory(state, nextGroups);
      return {
        ...withHist,
        nextColorIdx: state.nextColorIdx + 1,
        selectedIds: extracted.map((p) => p.id),
      };
    }

    case "ROTATE_PAGES": {
      const idSet = new Set(action.pageIds);
      if (idSet.size === 0) return state;
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (!idSet.has(p.id)) return p;
          changed = true;
          const nextRot = (((p.rotation + action.delta) % 360) + 360) % 360;
          return { ...p, rotation: nextRot as Rotation };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "SET_CROP": {
      const idSet = new Set(action.pageIds);
      if (idSet.size === 0) return state;
      let changed = false;

      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (!idSet.has(p.id)) return p;
          if (!action.visualInsets) {
            if (!p.crop) return p;
            changed = true;
            return { ...p, crop: undefined };
          }
          const src = action.sources[p.sourceId] ?? state.sources[p.sourceId];
          const geom = src?.pages[p.sourcePageIndex];
          if (!geom) return p;
          const effRot = totalRotation(geom.intrinsicRotation, p.rotation);
          const raw = visualToSourceInsets(action.visualInsets, effRot);
          const minRemaining = 36;
          let left = Math.max(0, raw.left);
          let right = Math.max(0, raw.right);
          let top = Math.max(0, raw.top);
          let bottom = Math.max(0, raw.bottom);
          if (geom.box.width - left - right < minRemaining) {
            const avail = Math.max(0, geom.box.width - minRemaining);
            const scale = left + right > 0 ? avail / (left + right) : 0;
            left *= scale;
            right *= scale;
          }
          if (geom.box.height - top - bottom < minRemaining) {
            const avail = Math.max(0, geom.box.height - minRemaining);
            const scale = top + bottom > 0 ? avail / (top + bottom) : 0;
            top *= scale;
            bottom *= scale;
          }
          const nextCrop: CropInsetsPt = { top, right, bottom, left };
          const allZero = top === 0 && right === 0 && bottom === 0 && left === 0;
          changed = true;
          return { ...p, crop: allZero ? undefined : nextCrop };
        }),
      }));

      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "ADD_REDACTION": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId) return p;
          changed = true;
          return { ...p, redactions: [...p.redactions, { ...action.rect }] };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "ADD_REDACTIONS_BATCH": {
      if (action.items.length === 0) return state;
      const byPage = new Map<string, SrcRect[]>();
      for (const item of action.items) {
        const list = byPage.get(item.pageId) ?? [];
        list.push({ ...item.rect });
        byPage.set(item.pageId, list);
      }
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          const additions = byPage.get(p.id);
          if (!additions || additions.length === 0) return p;
          changed = true;
          return { ...p, redactions: [...p.redactions, ...additions] };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "UPDATE_REDACTION": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId || action.index < 0 || action.index >= p.redactions.length) {
            return p;
          }
          changed = true;
          const next = p.redactions.map((r, i) => (i === action.index ? { ...action.rect } : r));
          return { ...p, redactions: next };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "DELETE_REDACTION": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId || action.index < 0 || action.index >= p.redactions.length) {
            return p;
          }
          changed = true;
          return { ...p, redactions: p.redactions.filter((_, i) => i !== action.index) };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "ADD_FILL_ITEM": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId) return p;
          changed = true;
          return { ...p, fillItems: [...(p.fillItems ?? []), cloneFillItem(action.item)] };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "UPDATE_FILL_ITEM": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId || !p.fillItems) return p;
          const idx = p.fillItems.findIndex((it) => it.id === action.itemId);
          if (idx === -1) return p;
          changed = true;
          const nextItems = p.fillItems.map((it) => {
            if (it.id !== action.itemId) return it;
            const merged = {
              ...it,
              ...action.patch,
              rect: action.patch.rect ? { ...action.patch.rect } : { ...it.rect },
            } as FillSignItem;
            return cloneFillItem(merged);
          });
          return { ...p, fillItems: nextItems };
        }),
      }));
      if (!changed) return state;
      if (action.recordHistory === false) {
        return { ...state, groups: nextGroups, editRevision: state.editRevision + 1 };
      }
      return pushHistory(state, nextGroups);
    }

    case "DELETE_FILL_ITEM": {
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (p.id !== action.pageId || !p.fillItems) return p;
          const nextItems = p.fillItems.filter((it) => it.id !== action.itemId);
          if (nextItems.length === p.fillItems.length) return p;
          changed = true;
          return { ...p, fillItems: nextItems.length > 0 ? nextItems : undefined };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "SET_FORM_VALUE": {
      let changed = false;
      const nextGroups = state.groups.map((g) => {
        if (g.id !== action.groupId) return g;
        return {
          ...g,
          pages: g.pages.map((p) => {
            if (p.sourceId !== action.sourceId) return p;
            if (p.formValues?.[action.fieldName] === action.value) return p;
            changed = true;
            return {
              ...p,
              formValues: { ...(p.formValues ?? {}), [action.fieldName]: action.value },
            };
          }),
        };
      });
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "SET_KEEP_FORM_FIELDS_EDITABLE": {
      let changed = false;
      const nextGroups = state.groups.map((g) => {
        if (g.id !== action.groupId) return g;
        if (Boolean(g.keepFormFieldsEditable) === action.keepEditable) return g;
        changed = true;
        return { ...g, keepFormFieldsEditable: action.keepEditable };
      });
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "SET_CLEAN_SCAN": {
      const idSet = new Set(action.pageIds);
      if (idSet.size === 0) return state;
      let changed = false;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        pages: g.pages.map((p) => {
          if (!idSet.has(p.id)) return p;
          if (action.clear) {
            if (!p.cleanScan) return p;
            changed = true;
            return {
              ...p,
              cleanScan: undefined,
              ocrStale: p.ocrOverlay ? true : p.ocrStale,
            };
          }
          const prev = p.cleanScan;
          const nextPreset = action.preset ?? prev?.preset ?? "auto";
          const nextDeskew = action.deskew ?? prev?.deskew ?? true;
          const nextAngle = action.angleByPageId?.[p.id] ?? prev?.angleDeg;
          const nextSpec: CleanScanSpec = {
            preset: nextPreset,
            deskew: nextDeskew,
            angleDeg: nextAngle,
            revision: (prev?.revision ?? 0) + 1,
          };
          changed = true;
          return {
            ...p,
            cleanScan: nextSpec,
            ocrStale: p.ocrOverlay ? true : p.ocrStale,
          };
        }),
      }));
      return changed ? pushHistory(state, nextGroups) : state;
    }

    case "SET_PAGE_OCR": {
      let changed = false;
      let currentCleanRev: number | undefined;
      for (const g of state.groups) {
        for (const p of g.pages) {
          if (p.id === action.pageId) {
            currentCleanRev = p.cleanScan?.revision;
            break;
          }
        }
      }

      const patchGroups = (groups: DocGroup[], markChanged: boolean): DocGroup[] =>
        groups.map((g) => ({
          ...g,
          pages: g.pages.map((p) => {
            if (p.id !== action.pageId) return p;
            if (markChanged) {
              changed = true;
              return { ...p, ocrOverlay: action.lines, ocrStale: false };
            }
            // Only patch history snapshots that share the exact same Clean Scan revision
            if (p.cleanScan?.revision !== currentCleanRev) return p;
            return { ...p, ocrOverlay: action.lines, ocrStale: false };
          }),
        }));

      const nextGroups = patchGroups(state.groups, true);
      if (!changed) return state;
      return {
        ...state,
        groups: nextGroups,
        editRevision: state.editRevision + 1,
        history: {
          past: state.history.past.map((snap) => ({ groups: patchGroups(snap.groups, false) })),
          future: state.history.future.map((snap) => ({ groups: patchGroups(snap.groups, false) })),
        },
      };
    }

    case "DELETE_PAGES": {
      const idSet = new Set(action.pageIds);
      if (idSet.size === 0) return state;
      const nextGroups = state.groups
        .map((g) => ({ ...g, pages: g.pages.filter((p) => !idSet.has(p.id)) }))
        .filter((g) => g.pages.length > 0);
      if (allPageIds(nextGroups).length === allPageIds(state.groups).length) return state;

      const withHist = pushHistory(state, nextGroups);
      return {
        ...withHist,
        selectedIds: pruneSelection(state.selectedIds, nextGroups),
        lastSelectedId:
          state.lastSelectedId && !idSet.has(state.lastSelectedId) ? state.lastSelectedId : null,
      };
    }

    case "SELECT_SINGLE":
      return {
        ...state,
        selectedIds: [action.pageId],
        lastSelectedId: action.pageId,
      };

    case "SELECT_IDS": {
      const valid = pruneSelection(action.pageIds, state.groups);
      return {
        ...state,
        selectedIds: valid,
        lastSelectedId: valid.length > 0 ? valid[valid.length - 1] : null,
      };
    }

    case "UPDATE_SOURCE_PARSE": {
      const src = state.sources[action.sourceId];
      if (!src) return state;
      const nextMap = new Map(src.liteParsePages);
      for (const p of action.pages) {
        nextMap.set(p.pageIndex, p);
      }
      return {
        ...state,
        sources: {
          ...state.sources,
          [action.sourceId]: {
            ...src,
            signals: action.signals,
            liteParsePages: nextMap,
            parseStatus: "done",
            parseError: undefined,
          },
        },
      };
    }

    case "SET_SOURCE_SIGNALS": {
      const src = state.sources[action.sourceId];
      if (!src || src.parseStatus === "done") return state;
      return {
        ...state,
        sources: {
          ...state.sources,
          [action.sourceId]: {
            ...src,
            signals: action.signals,
          },
        },
      };
    }

    case "SET_SOURCE_PARSE_STATUS": {
      const src = state.sources[action.sourceId];
      if (!src) return state;
      return {
        ...state,
        sources: {
          ...state.sources,
          [action.sourceId]: {
            ...src,
            parseStatus: action.status,
            parseError: action.error,
          },
        },
      };
    }

    case "TOGGLE_SELECT": {
      const exists = state.selectedIds.includes(action.pageId);
      const selectedIds = exists
        ? state.selectedIds.filter((id) => id !== action.pageId)
        : [...state.selectedIds, action.pageId];
      return {
        ...state,
        selectedIds,
        lastSelectedId: action.pageId,
      };
    }

    case "SELECT_RANGE": {
      const ordered = allPageIds(state.groups);
      if (!state.lastSelectedId) {
        return { ...state, selectedIds: [action.pageId], lastSelectedId: action.pageId };
      }
      const a = ordered.indexOf(state.lastSelectedId);
      const b = ordered.indexOf(action.pageId);
      if (a === -1 || b === -1) {
        return { ...state, selectedIds: [action.pageId], lastSelectedId: action.pageId };
      }
      const [start, end] = a < b ? [a, b] : [b, a];
      return {
        ...state,
        selectedIds: ordered.slice(start, end + 1),
      };
    }

    case "SELECT_ALL":
      return {
        ...state,
        selectedIds: allPageIds(state.groups),
      };

    case "CLEAR_SELECTION":
      return {
        ...state,
        selectedIds: [],
        lastSelectedId: null,
      };

    case "SET_STAMPS": {
      return pushHistory(state, cloneGroups(state.groups), {
        nextStamps: action.stamps ? { ...action.stamps } : undefined,
        hasStamps: true,
      });
    }

    case "SET_GROUP_DOCINFO": {
      const target = state.groups.find((g) => g.id === action.groupId);
      if (!target) return state;
      const nextGroups = state.groups.map((g) =>
        g.id === action.groupId
          ? { ...g, docInfo: action.docInfo ? { ...action.docInfo } : undefined }
          : g
      );
      return pushHistory(state, nextGroups);
    }

    case "SET_ALL_GROUPS_DOCINFO_BATCH": {
      if (state.groups.length === 0) return state;
      const nextGroups = state.groups.map((g) => ({
        ...g,
        docInfo: {
          ...g.docInfo,
          ...action.patch,
        },
      }));
      return pushHistory(state, nextGroups);
    }

    case "SET_CLEAN_ON_EXPORT": {
      return {
        ...state,
        cleanOnExport: { ...action.cleanOnExport },
      };
    }

    case "MARK_EXPORTED": {
      return {
        ...state,
        lastExportedRevision: action.revision ?? state.editRevision,
      };
    }

    case "RESTORE_WORKSPACE": {
      return {
        ...initialWorkspaceState,
        sources: action.sources,
        groups: cloneGroups(action.groups),
        stamps: action.stamps ? { ...action.stamps } : undefined,
        cleanOnExport: action.cleanOnExport ? { ...action.cleanOnExport } : {},
        nextColorIdx: action.groups.length,
        editRevision: 0,
        lastExportedRevision: 0,
      };
    }

    case "UNDO": {
      if (state.history.past.length === 0) return state;
      const past = [...state.history.past];
      const previous = past.pop()!;
      const future = [makeSnapshot(state), ...state.history.future];
      return {
        ...state,
        groups: previous.groups,
        stamps: previous.stamps,
        selectedIds: pruneSelection(state.selectedIds, previous.groups),
        editRevision: state.editRevision + 1,
        history: { past, future },
      };
    }

    case "REDO": {
      if (state.history.future.length === 0) return state;
      const [next, ...rest] = state.history.future;
      const past = [...state.history.past, makeSnapshot(state)];
      return {
        ...state,
        groups: next.groups,
        stamps: next.stamps,
        selectedIds: pruneSelection(state.selectedIds, next.groups),
        editRevision: state.editRevision + 1,
        history: { past, future: rest },
      };
    }
  }
}
