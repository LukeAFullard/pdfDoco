import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { TopBar } from "./components/TopBar";
import { EmptyDropZone, type QuickStartAction } from "./components/EmptyDropZone";
import { SearchBar } from "./components/SearchBar";
import { OrganizerCanvas } from "./components/OrganizerCanvas";
import { SelectionBar } from "./components/SelectionBar";
import type { StudioMode } from "./components/QuickPeekModal";
import { PasswordModal } from "./components/PasswordModal";
import { AboutModal } from "./components/AboutModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { MovePagesModal } from "./components/MovePagesModal";
import { ModelConsentModal } from "./components/ModelConsentModal";
import { ViewErrorBoundary } from "./components/ViewErrorBoundary";
import { ToastContainer } from "./components/ToastContainer";
import { isNativeDialogOpen } from "./components/useNativeDialog";
import type { Phase4Tool } from "./components/ToolsMenu";

const CompareView = lazy(() =>
  import("./components/CompareView").then((m) => ({ default: m.CompareView }))
);
const FlipbookModal = lazy(() =>
  import("./components/FlipbookModal").then((m) => ({ default: m.FlipbookModal }))
);
const QuickPeekModal = lazy(() =>
  import("./components/QuickPeekModal").then((m) => ({ default: m.QuickPeekModal }))
);
const BlankPagesSheet = lazy(() =>
  import("./components/BlankPagesSheet").then((m) => ({ default: m.BlankPagesSheet }))
);
const StampsSheet = lazy(() =>
  import("./components/StampsSheet").then((m) => ({ default: m.StampsSheet }))
);
const XRaySheet = lazy(() =>
  import("./components/XRaySheet").then((m) => ({ default: m.XRaySheet }))
);
import { initialWorkspaceState, makeId, workspaceReducer } from "./state/workspaceReducer";
import {
  cachePdfDoc,
  detectPdfJsScanSignals,
  evictUnusedPdfDocs,
  getCachedPdfDoc,
  loadPdfMetadata,
} from "./pdf/pdfjs";
import { parseDocumentInWorker } from "./pdf/liteparseClient";
import { ingestImageFile } from "./pdf/imageInput";
import {
  ensureCleanedSourceCanvas,
  estimateCleanScanExportDpi,
  renderWorkspacePageToCanvas,
} from "./pdf/renderPage";
import { evictUnusedCleanScans } from "./pdf/cleanScanCache";
import { runProgressivePageOcr, selectPagesNeedingOcr } from "./pdf/ocrRunner";
import { isModelPackCached } from "./ml/modelStore";
import { terminateMlWorker } from "./ml/mlClient";
import type { ModelPackId } from "./ml/modelRegistry";
import { CrossDocSearchIndex } from "./search/searchEngine";
import type { CleanScanExportRaster } from "./pdf/exportPdf";
import type { BatesIndexRow, ZipContinuationState } from "./pdf/zipContinuation";
import type { SavedWorkspaceSummary } from "./state/autosave";
import type { SavedSignature } from "./state/signatureStore";
import type { XRayReport } from "./xray/types";
import { toExactArrayBuffer } from "./util/bytes";
import { onSwUpdateReady } from "./pwaUpdate";
import type {
  CleanKey,
  CleanOptions,
  DocGroup,
  PageRef,
  SourceFile,
  StampSpec,
  ToastAction,
  ToastMessage,
  ToastTone,
} from "./state/types";

const MAX_SOFT_BYTES = 500 * 1024 * 1024; // 500 MB soft browser memory warning (desktop)
const MAX_SOFT_BYTES_MOBILE = 50 * 1024 * 1024; // 50 MB soft warning (iOS/iPadOS/Android)
const SMALLER_FILE_KEY = "pdfdoco-smaller-file";
const AUTOSAVE_PREF_KEY = "pdfdoco-autosave";
const ALL_CLEAN_KEYS_INLINE: CleanKey[] = [
  "docInfo",
  "xmp",
  "imageMetadata",
  "comments",
  "attachments",
  "javascript",
  "pieceInfo",
  "thumbnails",
  "formValues",
];

function formatMbCompact(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getInitialSmallerFile(): boolean {
  try {
    return localStorage.getItem(SMALLER_FILE_KEY) === "1";
  } catch {
    return false;
  }
}

function getInitialAutosave(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

function hasAnyCleanOpt(clean?: CleanOptions): boolean {
  if (!clean) return false;
  return ALL_CLEAN_KEYS_INLINE.some((k) => Boolean(clean[k]));
}

function computeStampCaptionInline(stamps: StampSpec | undefined, totalPages: number): string | undefined {
  if (!stamps?.enabled) return undefined;
  if (stamps.mode === "pageNumbers") return "Page numbers on";
  const digits = Math.max(1, Math.min(12, Math.round(stamps.batesDigits || 6)));
  const first = `${stamps.batesPrefix}${String(stamps.batesStart).padStart(digits, "0")}${stamps.batesSuffix}`;
  if (totalPages <= 1) return `Bates ${first}`;
  const last = `${stamps.batesPrefix}${String(stamps.batesStart + totalPages - 1).padStart(digits, "0")}${stamps.batesSuffix}`;
  return `Bates ${first}–${last}`;
}

function formatRelativeTimeInline(savedAt: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - savedAt) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays} ${diffDays === 1 ? "day" : "days"} ago`;
}

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

interface PendingPassword {
  fileName: string;
  bytes: Uint8Array;
  wrongPassword: boolean;
  resolve: (source: SourceFile | null) => void;
}

interface PendingRedactionElsewhere {
  bytes: Uint8Array;
  filename: string;
  group: DocGroup;
  matches: Array<{ text: string; pages: number[] }>;
  zipContinuation?: {
    state: ZipContinuationState;
    batesEntry?: BatesIndexRow;
    latestSources: Record<string, SourceFile>;
    fontBytes: Uint8Array | undefined;
    hasAnyClean: boolean;
    cleanOpts?: CleanOptions;
    smallerFileOpt?: boolean;
  };
}

function getInitialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("pdfdoco-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    if (["file", "checkbox", "radio", "range", "button"].includes(type)) return false;
    return true;
  }
  return tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a[href], summary, input, textarea, select, [role="button"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"]'
    )
  );
}

export default function App() {
  const [state, dispatch] = useReducer(workspaceReducer, initialWorkspaceState);
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgressLabel, setExportProgressLabel] = useState<string | undefined>(undefined);
  const [smallerFile, setSmallerFile] = useState<boolean>(getInitialSmallerFile);
  const [activeToolSheet, setActiveToolSheet] = useState<Phase4Tool | null>(null);
  const [xrayInitialGroupId, setXrayInitialGroupId] = useState<string | undefined>(undefined);
  const [readOnlyXRay, setReadOnlyXRay] = useState<{ name: string; report: XRayReport } | null>(null);
  const [blankBadges, setBlankBadges] = useState<Record<string, "blank" | "nearly-blank">>({});
  const [xrayReports, setXrayReports] = useState<Record<string, XRayReport>>({});
  const [autosaveEnabled, setAutosaveEnabled] = useState<boolean>(getInitialAutosave);
  const [autosaveLockedByOtherTab, setAutosaveLockedByOtherTab] = useState(false);
  const [autosaveConfirmMode, setAutosaveConfirmMode] = useState<"enable" | "disable" | null>(null);
  const [savedWorkspaceBanner, setSavedWorkspaceBanner] = useState<SavedWorkspaceSummary | null>(null);
  const [workspaceView, setWorkspaceView] = useState<"organize" | "compare">("organize");
  const [flipbookGroupId, setFlipbookGroupId] = useState<string | null>(null);
  const [peekPageId, setPeekPageId] = useState<string | null>(null);
  // Which documents are folded down to their header (view state, not undoable).
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<string[]>([]);
  const [studioMode, setStudioMode] = useState<StudioMode>("preview");
  const [searchQuery, setSearchQuery] = useState("");
  const [indexingCount, setIndexingCount] = useState(0);
  const [showAbout, setShowAbout] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [moveModalTarget, setMoveModalTarget] = useState<{
    pageIds: string[];
    initialGroupId: string;
  } | null>(null);
  const pendingQuickActionRef = useRef<QuickStartAction | null>(null);
  const [pendingPassword, setPendingPassword] = useState<PendingPassword | null>(null);
  const [pendingRedactionElsewhere, setPendingRedactionElsewhere] =
    useState<PendingRedactionElsewhere | null>(null);
  const [ocrProgress, setOcrProgress] = useState<{ current: number; total: number } | null>(null);
  const [pendingOcrConsent, setPendingOcrConsent] = useState<{
    pageIds: string[];
    packId: ModelPackId;
  } | null>(null);
  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchIndexRef = useRef<CrossDocSearchIndex>(new CrossDocSearchIndex());
  const dragDepthRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const sourcesRef = useRef<Record<string, SourceFile>>(state.sources);
  sourcesRef.current = state.sources;
  const parsePromisesRef = useRef<Map<string, Promise<SourceFile | null>>>(new Map());
  const xrayReportsRef = useRef<Record<string, XRayReport>>(xrayReports);
  xrayReportsRef.current = xrayReports;
  const savedSourceIdsRef = useRef<Set<string>>(new Set());
  const hadPagesRef = useRef(false);
  const xrayQueueRef = useRef<Array<{ id: string; bytes: Uint8Array; password?: string }>>([]);
  const xrayRunningRef = useRef(false);

  const pushToast = useCallback(
    (message: string, tone: ToastTone = "info", action?: ToastAction) => {
      const id = makeId("toast");
      setToasts((prev) => [...prev, { id, message, tone, action }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, action ? 9000 : 5000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Apply theme attribute to root. The choice is saved only when the user toggles it,
  // so until then the app keeps following the system setting.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = () => {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem("pdfdoco-theme");
      } catch {
        // ignore
      }
      if (saved !== "light" && saved !== "dark") setTheme(mq.matches ? "dark" : "light");
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const toggleTheme = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("pdfdoco-theme", next);
    } catch {
      // ignore
    }
  }, [theme]);

  // Persist Smaller file preference
  useEffect(() => {
    try {
      if (smallerFile) localStorage.setItem(SMALLER_FILE_KEY, "1");
      else localStorage.removeItem(SMALLER_FILE_KEY);
    } catch {
      // ignore
    }
  }, [smallerFile]);

  // 4.4a: Register beforeunload ONLY while dirty (keeps bfcache working when clean)
  useEffect(() => {
    const dirty = state.groups.length > 0 && state.editRevision !== state.lastExportedRevision;
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [state.groups.length, state.editRevision, state.lastExportedRevision]);

  // 4.4b: Check for saved workspace on mount (purges > 7 days old automatically)
  useEffect(() => {
    let cancelled = false;
    void import("./state/autosave")
      .then((m) => m.loadSavedWorkspaceSummary())
      .then((summary) => {
        if (!cancelled && summary) setSavedWorkspaceBanner(summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 4.4b: Hold single-tab Web Lock while autosave is enabled
  useEffect(() => {
    if (!autosaveEnabled) {
      setAutosaveLockedByOtherTab(false);
      return;
    }
    let release: (() => void) | null = null;
    let cancelled = false;
    void import("./state/autosave").then((m) =>
      m.tryAcquireAutosaveLock((acquired) => {
        if (!cancelled) setAutosaveLockedByOtherTab(!acquired);
      }).then((rel) => {
        if (cancelled) rel?.();
        else release = rel;
      })
    );
    return () => {
      cancelled = true;
      release?.();
    };
  }, [autosaveEnabled]);

  useEffect(() => {
    return onSwUpdateReady((apply) => {
      pushToast("A new version of pdfDoco is ready.", "info", {
        label: "Update now",
        onClick: apply,
      });
    });
  }, [pushToast]);

  // Opt-in signatures load: only opens IndexedDB if the user previously ticked "Remember on this device".
  useEffect(() => {
    let cancelled = false;
    void import("./state/signatureStore")
      .then((m) => m.loadPersistedSignatures())
      .then((rows) => {
        if (!cancelled && rows.length > 0) setSignatures(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveSignature = useCallback(
    (sig: SavedSignature, remember: boolean) => {
      setSignatures((prev) => [sig, ...prev.filter((s) => s.id !== sig.id)]);
      if (remember) {
        void import("./state/signatureStore")
          .then((m) => m.savePersistedSignature(sig))
          .then((ok) => {
            if (ok) {
              setSignatures((prev) =>
                prev.map((s) => (s.id === sig.id ? { ...s, persisted: true } : s))
              );
            } else {
              pushToast(
                "Could not save signature to browser storage — keeping it for this tab only.",
                "warning"
              );
            }
          })
          .catch(() => {
            pushToast(
              "Could not save signature to browser storage — keeping it for this tab only.",
              "warning"
            );
          });
      }
    },
    [pushToast]
  );

  const handleDeleteSignature = useCallback((id: string) => {
    setSignatures((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target?.persisted) {
        void import("./state/signatureStore").then((m) => m.deletePersistedSignature(id));
      }
      return prev.filter((s) => s.id !== id);
    });
  }, []);

  const handleQuotaExceeded = useCallback(() => {
    setAutosaveEnabled(false);
    pushToast("Browser storage is full or unavailable in this mode. Autosave is off.", "warning");
  }, [pushToast]);

  // 4.4b: Save each active source once when autosave is enabled, and prune removed ids
  useEffect(() => {
    if (state.groups.length > 0) {
      hadPagesRef.current = true;
    }
    const activeIds = [...new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId)))];
    const activeSet = new Set(activeIds);
    for (const id of [...savedSourceIdsRef.current]) {
      if (!activeSet.has(id)) {
        savedSourceIdsRef.current.delete(id);
      }
    }

    if (!autosaveEnabled || autosaveLockedByOtherTab || state.groups.length === 0) return;
    const unsaved = activeIds.filter((id) => !savedSourceIdsRef.current.has(id) && state.sources[id]);
    if (unsaved.length === 0) return;
    void import("./state/autosave")
      .then(async (m) => {
        for (const id of unsaved) {
          const src = sourcesRef.current[id];
          if (!src || savedSourceIdsRef.current.has(id)) continue;
          savedSourceIdsRef.current.add(id);
          const ok = await m.saveSourceToAutosave(src, handleQuotaExceeded);
          if (!ok) {
            savedSourceIdsRef.current.delete(id);
            break;
          }
        }
      })
      .catch(() => handleQuotaExceeded());
  }, [autosaveEnabled, autosaveLockedByOtherTab, state.groups, state.sources, handleQuotaExceeded]);

  // 4.4b: Debounced workspace snapshot save (1 s + requestIdleCallback), or clear when emptied
  useEffect(() => {
    if (!autosaveEnabled || autosaveLockedByOtherTab) return;
    if (state.groups.length === 0) {
      if (hadPagesRef.current || state.editRevision > 0) {
        savedSourceIdsRef.current.clear();
        setSavedWorkspaceBanner(null);
        void import("./state/autosave").then((m) => m.clearSavedWorkspace());
      }
      return;
    }
    let saved = false;
    const saveNow = () => {
      if (saved) return;
      saved = true;
      void import("./state/autosave")
        .then((m) =>
          m.saveWorkspaceSnapshot(state.groups, state.stamps, state.cleanOnExport, handleQuotaExceeded)
        )
        .catch(() => handleQuotaExceeded());
    };
    const timer = window.setTimeout(() => {
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(saveNow, { timeout: 1000 });
      } else {
        saveNow();
      }
    }, 1000);
    // Closing or switching away from the tab within the debounce window would otherwise
    // lose the latest edits: save straight away when the page is hidden.
    const flush = () => {
      if (document.visibilityState === "hidden") saveNow();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", saveNow);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", saveNow);
    };
  }, [
    autosaveEnabled,
    autosaveLockedByOtherTab,
    state.groups,
    state.stamps,
    state.cleanOnExport,
    state.editRevision,
    handleQuotaExceeded,
  ]);

  // Evict cached pdf.js documents and Clean Scan rasters when no pages reference them anymore
  useEffect(() => {
    const activeSourceIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId)));
    const activePageIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.id)));
    evictUnusedPdfDocs(activeSourceIds);
    evictUnusedCleanScans(activePageIds);
    if (state.groups.length === 0) {
      setWorkspaceView("organize");
      setFlipbookGroupId(null);
      setActiveToolSheet(null);
      setBlankBadges({});
    }
  }, [state.groups]);

  // Flat ordered page list for Page Studio navigation
  const flatPages = useMemo(
    () =>
      state.groups.flatMap((g) =>
        g.pages.map((page, indexInGroup) => ({
          page,
          groupId: g.id,
          groupName: g.name,
          indexInGroup,
        }))
      ),
    [state.groups]
  );

  const peekIndex = useMemo(() => {
    if (!peekPageId) return -1;
    return flatPages.findIndex((p) => p.page.id === peekPageId);
  }, [flatPages, peekPageId]);

  // Page tools (Magic Copy, Smart Crop, Redact, Clean Scan) act on the given page, else
  // the first selected page, else the first page of the workspace.
  const pageToolTargetId = state.selectedIds[0] ?? flatPages[0]?.page.id;
  const pageToolsTarget = useMemo(() => {
    const fp = flatPages.find((p) => p.page.id === pageToolTargetId);
    if (!fp) return undefined;
    return `p. ${fp.indexInGroup + 1} of ${fp.groupName}`;
  }, [flatPages, pageToolTargetId]);

  const openPageTool = useCallback(
    (mode: StudioMode, pageId?: string) => {
      const target = pageId ?? pageToolTargetId;
      if (!target) return;
      setStudioMode(mode);
      setPeekPageId(target);
    },
    [pageToolTargetId]
  );

  const searchOutput = useMemo(
    () => searchIndexRef.current.search(searchQuery, state.groups, state.sources),
    [searchQuery, state.groups, state.sources]
  );

  const hasEncryptedInput = useMemo(() => {
    const activeIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId)));
    return [...activeIds].some((id) => state.sources[id]?.wasEncrypted);
  }, [state.groups, state.sources]);

  const kickOffBackgroundParse = useCallback((source: SourceFile): Promise<SourceFile | null> => {
    if (source.kind !== "pdf") return Promise.resolve(source);
    const existing = parsePromisesRef.current.get(source.id);
    if (existing) return existing;

    dispatch({ type: "SET_SOURCE_PARSE_STATUS", sourceId: source.id, status: "parsing" });
    setIndexingCount((c) => c + 1);

    const promise = parseDocumentInWorker(source.bytes, source.pages, source.password)
      .then(({ signals, pages }) => {
        dispatch({ type: "UPDATE_SOURCE_PARSE", sourceId: source.id, signals, pages });
        const nextMap = new Map(sourcesRef.current[source.id]?.liteParsePages ?? source.liteParsePages);
        for (const p of pages) nextMap.set(p.pageIndex, p);
        const updated: SourceFile = {
          ...(sourcesRef.current[source.id] ?? source),
          signals,
          liteParsePages: nextMap,
          parseStatus: "done",
          parseError: undefined,
        };
        sourcesRef.current = { ...sourcesRef.current, [source.id]: updated };
        return updated;
      })
      .catch((err: unknown) => {
        const msg = (err as Error)?.message || "Text extraction failed";
        dispatch({
          type: "SET_SOURCE_PARSE_STATUS",
          sourceId: source.id,
          status: "error",
          error: msg,
        });
        const failedSrc: SourceFile = {
          ...(sourcesRef.current[source.id] ?? source),
          parseStatus: "error",
          parseError: msg,
        };
        sourcesRef.current = { ...sourcesRef.current, [source.id]: failedSrc };
        return null;
      })
      .finally(() => {
        setIndexingCount((c) => Math.max(0, c - 1));
      });

    parsePromisesRef.current.set(source.id, promise);
    return promise;
  }, []);

  const ensureSourcesParsed = useCallback(
    async (
      sourceIds: string[]
    ): Promise<{ sources: Record<string, SourceFile>; failed: Array<{ name: string; error: string }> }> => {
      const failed: Array<{ name: string; error: string }> = [];
      for (const id of new Set(sourceIds)) {
        const src = sourcesRef.current[id];
        if (!src || src.kind !== "pdf") continue;
        if (src.parseStatus === "done") continue;
        if (src.parseStatus === "error") {
          failed.push({ name: src.name, error: src.parseError ?? "Text extraction failed" });
          continue;
        }
        const res = await kickOffBackgroundParse(src);
        if (!res) {
          const latest = sourcesRef.current[id];
          failed.push({
            name: latest?.name ?? src.name,
            error: latest?.parseError ?? "Text extraction failed",
          });
        }
      }
      return { sources: { ...sourcesRef.current }, failed };
    },
    [kickOffBackgroundParse]
  );

  const ensureSourceXRayScanned = useCallback(async (sourceId: string): Promise<XRayReport | undefined> => {
    const existing = xrayReportsRef.current[sourceId];
    if (existing) return existing;
    const src = sourcesRef.current[sourceId];
    if (!src || src.kind !== "pdf") return undefined;
    try {
      const { scanPdfInWorker } = await import("./xray/xrayClient");
      const rep = await scanPdfInWorker(sourceId, src.bytes, src.password);
      setXrayReports((prev) => ({ ...prev, [sourceId]: rep }));
      return rep;
    } catch {
      return undefined;
    }
  }, []);

  const verifyExportedXRay = useCallback(
    async (
      bytes: Uint8Array,
      filename: string,
      cleanOpts: CleanOptions,
      hadDocInfoEdit: boolean
    ) => {
      const activeCleanKeys = ALL_CLEAN_KEYS_INLINE.filter((k) => Boolean(cleanOpts[k]));
      if (activeCleanKeys.length === 0 && !hadDocInfoEdit) return;
      try {
        const { scanPdfInWorker } = await import("./xray/xrayClient");
        const rep = await scanPdfInWorker("export", bytes);
        const openReadOnly = () => {
          setReadOnlyXRay({ name: filename, report: rep });
          setActiveToolSheet("xray");
        };
        const leftovers: string[] = [];
        for (const k of activeCleanKeys) {
          if (k === "docInfo" && Object.keys(rep.info).length > 0) leftovers.push("document info");
          else if (k === "xmp" && rep.xmp) leftovers.push("XMP metadata");
          else if (
            k === "imageMetadata" &&
            (rep.imageStats.gpsImages > 0 ||
              rep.imageStats.cameraImages > 0 ||
              rep.imageStats.metaImages > 0)
          ) {
            leftovers.push("photo metadata");
          } else if (k === "comments" && (rep.commentsCount > 0 || rep.markAuthorsCount > 0)) {
            const totalNotes = rep.commentsCount + rep.markAuthorsCount;
            leftovers.push(`${totalNotes} ${totalNotes === 1 ? "comment or mark note" : "comments or mark notes"}`);
          } else if (k === "attachments" && rep.attachmentsCount > 0) {
            leftovers.push(`${rep.attachmentsCount} ${rep.attachmentsCount === 1 ? "attachment" : "attachments"}`);
          } else if (k === "javascript" && rep.hasJavascript) leftovers.push("JavaScript");
          else if (k === "pieceInfo" && rep.findings.some((f) => f.id === "doc.pieceInfo")) {
            leftovers.push("/PieceInfo");
          } else if (k === "thumbnails" && rep.findings.some((f) => f.id === "pages.thumbnails")) {
            leftovers.push("thumbnails");
          } else if (k === "formValues" && rep.findings.some((f) => f.id === "forms.values")) {
            leftovers.push("form values");
          }
        }
        if (leftovers.length === 0) {
          pushToast(`Verified: hidden data removed from ${filename}`, "success", {
            label: "X-Ray this export",
            onClick: openReadOnly,
          });
        } else {
          pushToast(
            `${leftovers.join(", ")} could not be removed from ${filename}`,
            "warning",
            { label: "Open X-Ray", onClick: openReadOnly }
          );
        }
      } catch {
        pushToast(`Couldn't verify hidden-data removal for ${filename}`, "info");
      }
    },
    [pushToast]
  );

  const reportCompressionToast = useCallback(
    (beforeBytes: number, afterBytes: number, keptOriginal: boolean) => {
      if (beforeBytes <= 0) return;
      if (keptOriginal) {
        pushToast("This file was already compact. Kept the original quality.", "info");
      } else {
        const pct = Math.round(((beforeBytes - afterBytes) / beforeBytes) * 100);
        pushToast(
          `Smaller file: ${formatMbCompact(beforeBytes)} → ${formatMbCompact(afterBytes)} (−${pct}%)`,
          "success"
        );
      }
    },
    [pushToast]
  );

  const ingestPdfFile = useCallback(
    async (file: File, forcedId?: string): Promise<SourceFile | null> => {
      if (isMobileDevice() && file.size > MAX_SOFT_BYTES_MOBILE) {
        pushToast(
          `"${file.name}" is over 50 MB — exporting very large PDFs may run out of memory on mobile devices.`,
          "warning"
        );
      } else if (file.size > MAX_SOFT_BYTES) {
        pushToast(
          `"${file.name}" is over 500 MB — large files may exceed browser memory limits.`,
          "warning"
        );
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let password: string | undefined;
      let wrongPassword = false;

      while (true) {
        const result = await loadPdfMetadata(bytes, password);
        if (result.status === "ok") {
          const id = forcedId ?? makeId("src");
          cachePdfDoc(id, result.doc);
          return {
            id,
            name: file.name,
            kind: "pdf",
            bytes,
            password,
            wasEncrypted: result.wasEncrypted,
            pageCount: result.pageCount,
            pages: result.pages,
            links: result.links,
            formWidgets: result.formWidgets,
            formFields: result.formFields,
            docInfo: result.docInfo,
            liteParsePages: new Map(),
            outline: result.outline,
            hasForm: result.hasForm,
            signatureCount: result.signatureCount,
          };
        }
        if (result.status === "need-password" || result.status === "wrong-password") {
          wrongPassword = result.status === "wrong-password";
          const next = await new Promise<string | null>((resolve) => {
            setPendingPassword({
              fileName: file.name,
              bytes,
              wrongPassword,
              resolve: (src) => resolve(src ? (src.password ?? "") : null),
            });
          });
          setPendingPassword(null);
          if (next === null) return null;
          password = next;
          continue;
        }
        pushToast(`Could not open "${file.name}": ${result.message}`, "error");
        return null;
      }
    },
    [pushToast]
  );

  const handleFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const entries: Array<{ source: SourceFile }> = [];
      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (file.type === "application/pdf" || lower.endsWith(".pdf")) {
          const src = await ingestPdfFile(file);
          if (src) entries.push({ source: src });
        } else if (
          file.type.startsWith("image/") ||
          /\.(png|jpe?g|webp|heic|heif)$/i.test(lower)
        ) {
          const res = await ingestImageFile(file);
          if (res.status === "ok") {
            entries.push({ source: res.source });
          } else {
            pushToast(res.message, "warning");
          }
        } else {
          pushToast(`Unsupported file type: "${file.name}". Drop PDF, PNG, JPG, or WebP.`, "warning");
        }
      }

      if (entries.length > 0) {
        dispatch({ type: "ADD_FILES", entries, groupImagesTogether: true });
        for (const e of entries) {
          if (e.source.kind !== "pdf") continue;
          const doc = getCachedPdfDoc(e.source.id);
          if (doc) {
            void detectPdfJsScanSignals(doc)
              .then((signals) => {
                if (signals.length === 0) return;
                if (sourcesRef.current[e.source.id]?.parseStatus === "done") return;
                dispatch({ type: "SET_SOURCE_SIGNALS", sourceId: e.source.id, signals });
              })
              .catch(() => {
                // ignore preliminary signal errors; LiteParse will run lazily on demand
              });
          }
          // Skip automatic background X-Ray for files over 50 MB (scanned on demand when sheet opens)
          if (e.source.bytes.byteLength <= 50 * 1024 * 1024) {
            xrayQueueRef.current.push({
              id: e.source.id,
              bytes: e.source.bytes,
              password: e.source.password,
            });
          }
        }

        const drainXRayQueue = () => {
          if (xrayRunningRef.current) return;
          const next = xrayQueueRef.current.shift();
          if (!next) return;
          xrayRunningRef.current = true;
          const runOne = () => {
            void import("./xray/xrayClient")
              .then((m) => m.scanPdfInWorker(next.id, next.bytes, next.password))
              .then((rep) => {
                setXrayReports((prev) => ({ ...prev, [next.id]: rep }));
              })
              .catch(() => {
                // ignore background X-Ray error
              })
              .finally(() => {
                xrayRunningRef.current = false;
                drainXRayQueue();
              });
          };
          if (typeof requestIdleCallback === "function") {
            requestIdleCallback(runOne, { timeout: 2000 });
          } else {
            window.setTimeout(runOne, 100);
          }
        };
        drainXRayQueue();
      }
    },
    [ingestPdfFile, pushToast]
  );

  // Sample PDFs shipped with the app (public/samples): a contract, an edited version of it
  // for Compare, and a report with a chart, a table and equations for Magic Copy.
  const handleTrySamples = useCallback(async () => {
    const names = ["Sample lease.pdf", "Sample lease (revised).pdf", "Sample report.pdf"];
    try {
      const files = await Promise.all(
        names.map(async (name) => {
          const res = await fetch(`${import.meta.env.BASE_URL}samples/${encodeURIComponent(name)}`);
          if (!res.ok) throw new Error(`${name}: ${res.status}`);
          return new File([await res.blob()], name, { type: "application/pdf" });
        })
      );
      await handleFiles(files);
    } catch {
      pushToast("Couldn't load the sample files. Check your connection and try again.", "error");
    }
  }, [handleFiles, pushToast]);

  // Lazily parse active PDF sources when the user starts typing a search query
  useEffect(() => {
    if (!searchQuery.trim()) return;
    const idleIds = [
      ...new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId))),
    ].filter((id) => {
      const s = state.sources[id];
      return s && s.kind === "pdf" && (!s.parseStatus || s.parseStatus === "idle");
    });
    if (idleIds.length > 0) {
      void ensureSourcesParsed(idleIds);
    }
  }, [searchQuery, state.groups, state.sources, ensureSourcesParsed]);

  // Global drag-and-drop listeners
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (isNativeDialogOpen() || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current++;
      setIsDraggingOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (isNativeDialogOpen() || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (isNativeDialogOpen() || !e.dataTransfer?.types.includes("Files")) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (isNativeDialogOpen() || !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      void handleFiles(e.dataTransfer.files);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [handleFiles]);

  // Jump straight into the chosen quick-start tool once the user finishes picking files
  useEffect(() => {
    const action = pendingQuickActionRef.current;
    if (!action || state.groups.length === 0 || flatPages.length === 0) return;
    pendingQuickActionRef.current = null;
    if (action === "fill-sign" || action === "redact") {
      setStudioMode(action);
      setPeekPageId(flatPages[0].page.id);
    } else if (action === "xray") {
      setReadOnlyXRay(null);
      setXrayInitialGroupId(state.groups[0].id);
      setActiveToolSheet("xray");
    }
  }, [state.groups, flatPages]);

  // Global keyboard shortcuts (Ctrl/Cmd+K or /, Ctrl/Cmd+A, ?, Space peek, S/M/C tools, Undo/Redo, Delete, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingPassword || isNativeDialogOpen()) return;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "k" && flatPages.length > 0 && !peekPageId) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (showShortcuts) {
          setShowShortcuts(false);
        } else if (showAbout) {
          setShowAbout(false);
        } else if (peekPageId) {
          setPeekPageId(null);
        } else if (state.selectedIds.length > 0) {
          dispatch({ type: "CLEAR_SELECTION" });
        }
        return;
      }

      if (isEditableTarget(e.target)) return;

      if (e.key === "?" && !mod && !e.altKey) {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "a" && flatPages.length > 0 && !peekPageId) {
        e.preventDefault();
        dispatch({ type: "SELECT_ALL" });
        return;
      }
      if (e.key === "/" && flatPages.length > 0 && !peekPageId) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: "UNDO" });
        return;
      }
      if ((mod && e.key.toLowerCase() === "z" && e.shiftKey) || (mod && e.key.toLowerCase() === "y")) {
        e.preventDefault();
        dispatch({ type: "REDO" });
        return;
      }
      if (!mod && !e.altKey && e.key.toLowerCase() === "s" && !peekPageId && flatPages.length > 0) {
        e.preventDefault();
        const target = state.selectedIds[0] ?? flatPages[0].page.id;
        setStudioMode("fill-sign");
        setPeekPageId(target);
        return;
      }
      if (!mod && !e.altKey && e.key.toLowerCase() === "m" && !peekPageId && flatPages.length > 0) {
        e.preventDefault();
        const target = state.selectedIds[0] ?? flatPages[0].page.id;
        setStudioMode("magic-copy");
        setPeekPageId(target);
        return;
      }
      if (!mod && !e.altKey && e.key.toLowerCase() === "c" && !peekPageId && flatPages.length > 0) {
        e.preventDefault();
        const target = state.selectedIds[0] ?? flatPages[0].page.id;
        setStudioMode("crop");
        setPeekPageId(target);
        return;
      }
      if (e.key === " ") {
        if (isInteractiveTarget(e.target)) return;
        if (peekPageId) {
          e.preventDefault();
          setPeekPageId(null);
        } else if (state.selectedIds.length > 0) {
          e.preventDefault();
          setStudioMode("preview");
          setPeekPageId(state.selectedIds[0]);
        } else if (flatPages.length > 0) {
          e.preventDefault();
          setStudioMode("preview");
          setPeekPageId(flatPages[0].page.id);
        }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && state.selectedIds.length > 0 && !peekPageId) {
        e.preventDefault();
        dispatch({ type: "DELETE_PAGES", pageIds: state.selectedIds });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingPassword, showAbout, showShortcuts, peekPageId, state.selectedIds, flatPages]);

  const handleSelectPage = useCallback((pageId: string, e: React.MouseEvent) => {
    if (e.shiftKey) {
      dispatch({ type: "SELECT_RANGE", pageId });
    } else if (e.metaKey || e.ctrlKey) {
      dispatch({ type: "TOGGLE_SELECT", pageId });
    } else {
      dispatch({ type: "SELECT_SINGLE", pageId });
    }
  }, []);

  const renderCleanScanForExport = useCallback(
    async (page: PageRef, source: SourceFile): Promise<CleanScanExportRaster> => {
      const geom = source.pages[page.sourcePageIndex];
      const nativeDpi = await estimateCleanScanExportDpi(page, source);
      const targetWidth = Math.max(1, Math.round((geom.box.width / 72) * nativeDpi));
      const { canvas, angleDeg } = await ensureCleanedSourceCanvas(page, source, targetWidth);
      const mime: "image/png" | "image/jpeg" =
        page.cleanScan?.preset === "bw" ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Clean Scan image encode failed"))),
          mime,
          0.9
        )
      );
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, angleDeg };
    },
    []
  );

  const runOcrNow = useCallback(
    async (pageIds: string[], packId: ModelPackId) => {
      const idSet = new Set(pageIds);
      const selected = flatPages.filter((fp) => idSet.has(fp.page.id)).map((fp) => fp.page);
      const targets = selectPagesNeedingOcr(selected, state.sources);
      if (targets.length === 0) {
        pushToast("All selected pages already have searchable text", "info");
        return;
      }

      ocrAbortRef.current?.abort();
      const ctrl = new AbortController();
      ocrAbortRef.current = ctrl;
      setOcrProgress({ current: 1, total: targets.length });

      try {
        const res = await runProgressivePageOcr({
          pages: targets,
          sources: state.sources,
          packId,
          signal: ctrl.signal,
          onProgress: (current, total) => setOcrProgress({ current, total }),
          onPageDone: (pageId, lines) => dispatch({ type: "SET_PAGE_OCR", pageId, lines }),
        });
        if (res.cancelled) {
          pushToast("OCR cancelled", "info");
        } else {
          pushToast(
            `Made ${res.processed} scanned ${res.processed === 1 ? "page" : "pages"} searchable`,
            "success"
          );
        }
      } catch (err: unknown) {
        pushToast(`OCR failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      } finally {
        if (ocrAbortRef.current === ctrl) {
          ocrAbortRef.current = null;
          setOcrProgress(null);
        }
      }
    },
    [flatPages, state.sources, pushToast]
  );

  const startOcrForPages = useCallback(
    async (pageIds: string[], packId: ModelPackId = "pp-ocrv6-tiny") => {
      const idSet = new Set(pageIds);
      const selected = flatPages.filter((fp) => idSet.has(fp.page.id)).map((fp) => fp.page);
      const missingSignalIds = [...new Set(selected.map((p) => p.sourceId))].filter((id) => {
        const s = sourcesRef.current[id];
        return s && s.kind === "pdf" && !s.signals && s.parseStatus !== "done" && s.parseStatus !== "error";
      });
      let latestSources = state.sources;
      if (missingSignalIds.length > 0) {
        const parsed = await ensureSourcesParsed(missingSignalIds);
        latestSources = parsed.sources;
      }
      const targets = selectPagesNeedingOcr(selected, latestSources);
      if (targets.length === 0) {
        pushToast("All selected pages already have searchable text", "info");
        return;
      }
      const cached = await isModelPackCached(packId);
      if (!cached) {
        setPendingOcrConsent({ pageIds, packId });
        return;
      }
      await runOcrNow(pageIds, packId);
    },
    [flatPages, state.sources, ensureSourcesParsed, pushToast, runOcrNow]
  );

  const handleCancelOcr = useCallback(() => {
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    terminateMlWorker();
    setOcrProgress(null);
  }, []);

  const handleExportGroups = useCallback(
    async (
      groupsToExport: typeof state.groups,
      filename: string,
      optsOverride?: { clean?: CleanOptions; smallerFile?: boolean }
    ) => {
      if (groupsToExport.length === 0) return;
      setIsExporting(true);
      setExportProgressLabel(undefined);
      const effectiveClean = optsOverride?.clean ?? state.cleanOnExport;
      const effectiveSmaller = optsOverride?.smallerFile ?? smallerFile;
      const hadDocInfoEdit = groupsToExport.some((g) => Boolean(g.docInfo));
      const exportRev = state.editRevision;
      try {
        const allExportPages = groupsToExport.flatMap((g) => g.pages);
        const hasRedactions = allExportPages.some((p) => p.redactions.length > 0);
        const hasCleanScans = allExportPages.some((p) => Boolean(p.cleanScan));
        const hasOcrOverlays = allExportPages.some((p) => Boolean(p.ocrOverlay?.length));
        const hasFillSign = allExportPages.some(
          (p) =>
            (p.fillItems?.length ?? 0) > 0 ||
            Boolean(p.formValues && Object.keys(p.formValues).length > 0)
        );

        let latestSources = state.sources;
        if (hasRedactions || hasCleanScans) {
          const parsed = await ensureSourcesParsed(allExportPages.map((p) => p.sourceId));
          latestSources = parsed.sources;
          if (hasRedactions) {
            for (const f of parsed.failed) {
              pushToast(
                `Text extraction failed for ${f.name} — redacted text cannot be verified automatically.`,
                "warning"
              );
            }
          }
        }

        const [{ exportGroupsToPdfBytes, triggerDownload }, fontMod] = await Promise.all([
          import("./pdf/exportPdf"),
          hasRedactions || hasCleanScans || hasOcrOverlays || hasFillSign || state.stamps?.enabled
            ? import("./pdf/unicodeFont")
            : Promise.resolve(null),
        ]);
        const fontBytes = fontMod ? await fontMod.loadUnicodeFontBytes() : undefined;
        const onProgress = (label: string) => setExportProgressLabel(label);

        if (hasRedactions) {
          const { exportGroupWithRedactions } = await import("./pdf/exportRedacted");
          const virtualGroup =
            groupsToExport.length === 1
              ? groupsToExport[0]
              : {
                  id: "export-merged",
                  name: filename.replace(/\.pdf$/i, ""),
                  colorToken: groupsToExport[0].colorToken,
                  pages: allExportPages,
                  keepFormFieldsEditable: groupsToExport.every((g) =>
                    Boolean(g.keepFormFieldsEditable)
                  ),
                };
          const outName = filename.toLowerCase().endsWith("-redacted.pdf")
            ? filename
            : filename.replace(/\.pdf$/i, "-redacted.pdf");

          const res = await exportGroupWithRedactions(
            virtualGroup,
            latestSources,
            fontBytes!,
            async (pg, src, dpi, background) => {
              const c = document.createElement("canvas");
              await renderWorkspacePageToCanvas(pg, src, c, {
                dpi,
                background,
                burnRedactions: false,
              });
              return c;
            },
            undefined,
            hasCleanScans ? renderCleanScanForExport : undefined,
            undefined,
            {
              stamps: state.stamps,
              clean: effectiveClean,
              smallerFile: effectiveSmaller,
              onProgress,
            }
          );
          if (res.check.status === "elsewhere") {
            setPendingRedactionElsewhere({
              bytes: res.bytes,
              filename: outName,
              group: virtualGroup,
              matches: res.check.matches,
            });
            return;
          }
          triggerDownload(res.bytes, outName, "application/pdf");
          dispatch({ type: "MARK_EXPORTED", revision: exportRev });
          if (effectiveSmaller && res.finalizeReport.compression) {
            reportCompressionToast(
              res.finalizeReport.compression.beforeBytes,
              res.finalizeReport.compression.afterBytes,
              res.finalizeReport.compression.keptOriginal
            );
          }
          if (res.check.status === "verified") {
            pushToast(`Verified: no redacted text found in ${outName}`, "success");
          } else {
            pushToast(
              `Exported ${outName} — nothing to verify (no readable text under boxes).`,
              "info"
            );
          }
          void verifyExportedXRay(res.bytes, outName, effectiveClean, false);
          return;
        }

        const res = await exportGroupsToPdfBytes(groupsToExport, latestSources, {
          renderCleanScan: hasCleanScans ? renderCleanScanForExport : undefined,
          unicodeFontBytes: fontBytes,
          stamps: state.stamps,
          clean: effectiveClean,
          smallerFile: effectiveSmaller,
          onProgress,
        });
        triggerDownload(res.bytes, filename, "application/pdf");
        dispatch({ type: "MARK_EXPORTED", revision: exportRev });
        for (const w of res.warnings) pushToast(w, "warning");
        if (effectiveSmaller && res.finalizeReport?.compression) {
          reportCompressionToast(
            res.finalizeReport.compression.beforeBytes,
            res.finalizeReport.compression.afterBytes,
            res.finalizeReport.compression.keptOriginal
          );
        }
        if (hasAnyCleanOpt(effectiveClean) || hadDocInfoEdit) {
          void verifyExportedXRay(res.bytes, filename, effectiveClean, hadDocInfoEdit);
        } else {
          const sizeLabel = formatMbCompact(res.bytes.byteLength);
          pushToast(
            `Exported ${filename} (${sizeLabel})`,
            "success",
            !effectiveSmaller && res.bytes.byteLength >= 5 * 1024 * 1024
              ? {
                  label: "Save smaller",
                  onClick: () =>
                    void handleExportGroups(groupsToExport, filename, {
                      ...optsOverride,
                      smallerFile: true,
                    }),
                }
              : undefined
          );
        }
      } catch (err: unknown) {
        pushToast(`Export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      } finally {
        setIsExporting(false);
        setExportProgressLabel(undefined);
      }
    },
    [
      state.sources,
      state.cleanOnExport,
      state.stamps,
      state.editRevision,
      smallerFile,
      ensureSourcesParsed,
      renderCleanScanForExport,
      reportCompressionToast,
      verifyExportedXRay,
      pushToast,
    ]
  );

  const handleExportMerged = useCallback(() => {
    const name =
      state.groups.length === 1 ? `${state.groups[0].name}.pdf` : "pdfdoco-merged.pdf";
    void handleExportGroups(state.groups, name);
  }, [state.groups, handleExportGroups]);

  const continueZipWithRedactions = useCallback(
    async (
      zipState: ZipContinuationState,
      latestSources: Record<string, SourceFile>,
      fontBytes: Uint8Array | undefined,
      hasAnyClean: boolean,
      cleanOpts?: CleanOptions,
      smallerFileOpt?: boolean
    ) => {
      const [{ exportGroupsToPdfBytes, triggerDownload }, { exportGroupWithRedactions }, { zipSync }, { runZipExportBatches }] =
        await Promise.all([
          import("./pdf/exportPdf"),
          import("./pdf/exportRedacted"),
          import("fflate"),
          import("./pdf/zipContinuation"),
        ]);

      const isBates = Boolean(state.stamps?.enabled && state.stamps.mode === "bates");
      const processedCount = Object.keys(zipState.files).filter((k) => k.endsWith(".pdf")).length;
      let runningBatesIdx = 0;
      if (isBates && processedCount > 0) {
        const doneGroups = state.groups.slice(0, state.groups.length - zipState.remainingGroups.length);
        runningBatesIdx = doneGroups.reduce((n, g) => n + g.pages.length, 0);
      }
      const onProgress = (label: string) => setExportProgressLabel(label);

      const step = await runZipExportBatches(zipState, async (g) => {
        const startIdx = isBates ? runningBatesIdx : 0;
        if (g.pages.some((p) => p.redactions.length > 0)) {
          const res = await exportGroupWithRedactions(
            g,
            latestSources,
            fontBytes!,
            async (pg, src, dpi, background) => {
              const c = document.createElement("canvas");
              await renderWorkspacePageToCanvas(pg, src, c, {
                dpi,
                background,
                burnRedactions: false,
              });
              return c;
            },
            undefined,
            hasAnyClean ? renderCleanScanForExport : undefined,
            undefined,
            {
              stamps: state.stamps,
              stampStartIndex: startIdx,
              stampTotalPages: g.pages.length,
              clean: cleanOpts ?? state.cleanOnExport,
              smallerFile: smallerFileOpt ?? smallerFile,
              onProgress,
            }
          );
          if (isBates) runningBatesIdx += g.pages.length;
          return {
            bytes: res.bytes,
            warnings: res.finalizeReport.warnings,
            isRedacted: true,
            elsewhereMatches: res.check.status === "elsewhere" ? res.check.matches : undefined,
            batesRange: isBates ? res.finalizeReport.batesRange : undefined,
          };
        }
        const res = await exportGroupsToPdfBytes([g], latestSources, {
          renderCleanScan: hasAnyClean ? renderCleanScanForExport : undefined,
          unicodeFontBytes: fontBytes,
          stamps: state.stamps,
          stampStartIndex: startIdx,
          stampTotalPages: g.pages.length,
          clean: cleanOpts ?? state.cleanOnExport,
          smallerFile: smallerFileOpt ?? smallerFile,
          onProgress,
        });
        if (isBates) runningBatesIdx += g.pages.length;
        return {
          bytes: res.bytes,
          warnings: res.warnings,
          isRedacted: false,
          batesRange: isBates ? res.finalizeReport?.batesRange : undefined,
        };
      });

      if (step.paused) {
        setPendingRedactionElsewhere({
          bytes: step.paused.bytes,
          filename: step.paused.filename,
          group: step.paused.group,
          matches: step.paused.matches,
          zipContinuation: {
            state: step.paused.continuation,
            batesEntry: step.paused.batesEntry,
            latestSources,
            fontBytes,
            hasAnyClean,
            cleanOpts,
            smallerFileOpt,
          },
        });
        pushToast(
          `Paused ZIP export: redacted text still appears unredacted in "${step.paused.group.name}".`,
          "warning"
        );
        return;
      }

      if (step.files) {
        const finalFiles = { ...step.files };
        if (isBates && step.batesIndex && step.batesIndex.length > 0) {
          const { buildBatesIndexCsv } = await import("./pdf/stamps");
          finalFiles["bates-index.csv"] = new TextEncoder().encode(
            buildBatesIndexCsv(step.batesIndex)
          );
        }
        triggerDownload(zipSync(finalFiles, { level: 0 }), "pdfdoco-documents.zip", "application/zip");
        dispatch({ type: "MARK_EXPORTED" });
        for (const w of step.warnings) pushToast(w, "warning");
        pushToast(`Exported ${zipState.totalGroupCount} PDFs as ZIP`, "success");
      }
    },
    [state.stamps, state.groups, state.cleanOnExport, smallerFile, renderCleanScanForExport, pushToast]
  );

  const handleExportZip = useCallback(
    async (optsOverride?: { clean?: CleanOptions; smallerFile?: boolean }) => {
      if (state.groups.length === 0) return;
      setIsExporting(true);
      setExportProgressLabel(undefined);
      const effectiveClean = optsOverride?.clean ?? state.cleanOnExport;
      const effectiveSmaller = optsOverride?.smallerFile ?? smallerFile;
      try {
        const hasAnyClean = state.groups.some((g) => g.pages.some((p) => Boolean(p.cleanScan)));
        const hasAnyRedact = state.groups.some((g) => g.pages.some((p) => p.redactions.length > 0));
        const hasAnyOcr = state.groups.some((g) => g.pages.some((p) => Boolean(p.ocrOverlay?.length)));
        const hasAnyFillSign = state.groups.some((g) =>
          g.pages.some(
            (p) =>
              (p.fillItems?.length ?? 0) > 0 ||
              Boolean(p.formValues && Object.keys(p.formValues).length > 0)
          )
        );

        let latestSources = state.sources;
        if (hasAnyRedact || hasAnyClean) {
          const allIds = state.groups.flatMap((g) => g.pages.map((p) => p.sourceId));
          const parsed = await ensureSourcesParsed(allIds);
          latestSources = parsed.sources;
          if (hasAnyRedact) {
            for (const f of parsed.failed) {
              pushToast(
                `Text extraction failed for ${f.name} — redacted text cannot be verified automatically.`,
                "warning"
              );
            }
          }
        }

        const [{ exportGroupsAsZip, triggerDownload }, fontMod] = await Promise.all([
          import("./pdf/exportPdf"),
          hasAnyClean || hasAnyRedact || hasAnyOcr || hasAnyFillSign || state.stamps?.enabled
            ? import("./pdf/unicodeFont")
            : Promise.resolve(null),
        ]);
        const fontBytes = fontMod ? await fontMod.loadUnicodeFontBytes() : undefined;

        if (hasAnyRedact) {
          await continueZipWithRedactions(
            {
              files: {},
              warnings: [],
              remainingGroups: state.groups,
              totalGroupCount: state.groups.length,
            },
            latestSources,
            fontBytes,
            hasAnyClean,
            effectiveClean,
            effectiveSmaller
          );
          return;
        }

        const res = await exportGroupsAsZip(state.groups, latestSources, {
          renderCleanScan: hasAnyClean ? renderCleanScanForExport : undefined,
          unicodeFontBytes: fontBytes,
          stamps: state.stamps,
          clean: effectiveClean,
          smallerFile: effectiveSmaller,
          onProgress: (label) => setExportProgressLabel(label),
        });
        triggerDownload(res.bytes, "pdfdoco-documents.zip", "application/zip");
        dispatch({ type: "MARK_EXPORTED" });
        for (const w of res.warnings) pushToast(w, "warning");
        if (effectiveSmaller && res.totalBeforeBytes > 0) {
          reportCompressionToast(res.totalBeforeBytes, res.totalAfterBytes, res.keptOriginalAll);
        }
        pushToast(`Exported ${state.groups.length} PDFs as ZIP`, "success");
      } catch (err: unknown) {
        pushToast(`ZIP export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      } finally {
        setIsExporting(false);
        setExportProgressLabel(undefined);
      }
    },
    [
      state.groups,
      state.sources,
      state.stamps,
      state.cleanOnExport,
      smallerFile,
      ensureSourcesParsed,
      continueZipWithRedactions,
      renderCleanScanForExport,
      reportCompressionToast,
      pushToast,
    ]
  );

  const handleCleanAllZip = useCallback(() => {
    const cleanAll: CleanOptions = {};
    for (const k of ALL_CLEAN_KEYS_INLINE) cleanAll[k] = true;
    void handleExportZip({ clean: cleanAll });
  }, [handleExportZip]);

  const handleOpenRevision = useCallback(
    async (source: SourceFile, byteLength: number, label: string, compareAfter: boolean) => {
      try {
        const prefix = source.bytes.slice(0, byteLength);
        const result = await loadPdfMetadata(prefix, source.password);
        if (result.status !== "ok") {
          pushToast("Could not open that earlier revision.", "error");
          return;
        }
        const revId = makeId("src");
        cachePdfDoc(revId, result.doc);
        const revSource: SourceFile = {
          id: revId,
          name: label,
          kind: "pdf",
          bytes: prefix,
          password: source.password,
          wasEncrypted: result.wasEncrypted,
          pageCount: result.pageCount,
          pages: result.pages,
          links: result.links,
          formWidgets: result.formWidgets,
          formFields: result.formFields,
          docInfo: result.docInfo,
          liteParsePages: new Map(),
          outline: result.outline,
          hasForm: result.hasForm,
          signatureCount: result.signatureCount,
        };
        dispatch({ type: "ADD_FILES", entries: [{ source: revSource, groupName: label }] });
        if (compareAfter) {
          setActiveToolSheet(null);
          setWorkspaceView("compare");
          pushToast(`Opened "${label}" — ready to compare.`, "info");
        } else {
          pushToast(`Opened "${label}" as a new document.`, "success");
        }
      } catch (err: unknown) {
        pushToast(`Failed to open revision: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      }
    },
    [pushToast]
  );

  const handleToggleAutosave = useCallback(() => {
    if (autosaveLockedByOtherTab) return;
    setAutosaveConfirmMode(autosaveEnabled ? "disable" : "enable");
  }, [autosaveEnabled, autosaveLockedByOtherTab]);

  const handleRestoreWorkspace = useCallback(async () => {
    const summary = savedWorkspaceBanner;
    if (!summary) return;
    setSavedWorkspaceBanner(null);
    try {
      const autosave = await import("./state/autosave");
      const savedSources = await autosave.loadSavedSources(summary.workspace.sourceIds);
      const restoredSources: Record<string, SourceFile> = {};
      const droppedSourceIds = new Set<string>();

      for (const rec of savedSources) {
        const bytes = new Uint8Array(await rec.bytes.arrayBuffer());
        if (rec.kind === "pdf") {
          const file = new File([toExactArrayBuffer(bytes)], rec.name, {
            type: "application/pdf",
          });
          const src = await ingestPdfFile(file, rec.id);
          if (src) {
            restoredSources[rec.id] = src;
            savedSourceIdsRef.current.add(rec.id);
          } else {
            droppedSourceIds.add(rec.id);
          }
        } else {
          const mime = rec.imageMime ?? "image/png";
          const file = new File([toExactArrayBuffer(bytes)], rec.name, { type: mime });
          const res = await ingestImageFile(file);
          if (res.status === "ok") {
            const withId: SourceFile = { ...res.source, id: rec.id };
            restoredSources[rec.id] = withId;
            savedSourceIdsRef.current.add(rec.id);
          } else {
            droppedSourceIds.add(rec.id);
          }
        }
      }

      const restoredGroups = summary.workspace.groups
        .map((g) => ({
          ...g,
          pages: g.pages.filter((p) => Boolean(restoredSources[p.sourceId])),
        }))
        .filter((g) => g.pages.length > 0);

      if (droppedSourceIds.size > 0) {
        pushToast(
          `Skipped ${droppedSourceIds.size} ${droppedSourceIds.size === 1 ? "file" : "files"} without a password.`,
          "warning"
        );
      }
      if (restoredGroups.length === 0) {
        pushToast("No pages could be restored.", "warning");
        return;
      }

      dispatch({
        type: "RESTORE_WORKSPACE",
        sources: restoredSources,
        groups: restoredGroups,
        stamps: summary.workspace.stamps,
        cleanOnExport: summary.workspace.cleanOnExport,
      });
      pushToast("Workspace restored.", "success");
    } catch {
      pushToast("Could not restore saved workspace.", "error");
    }
  }, [savedWorkspaceBanner, ingestPdfFile, pushToast]);

  const handleDiscardSavedWorkspace = useCallback(() => {
    setSavedWorkspaceBanner(null);
    savedSourceIdsRef.current.clear();
    void import("./state/autosave").then((m) => m.clearSavedWorkspace());
  }, []);

  const hasPages = flatPages.length > 0;
  const activePeekHighlights = peekPageId
    ? searchOutput.hitsByPageId.get(peekPageId)?.highlightRects
    : undefined;
  const stampCaption = useMemo(
    () => computeStampCaptionInline(state.stamps, flatPages.length),
    [state.stamps, flatPages.length]
  );
  const cleanCaption = hasAnyCleanOpt(state.cleanOnExport)
    ? "Hidden data will be removed"
    : undefined;

  const selectedScanIds = useMemo(() => {
    const selSet = new Set(state.selectedIds);
    return flatPages
      .filter((fp) => {
        if (!selSet.has(fp.page.id)) return false;
        const src = state.sources[fp.page.sourceId];
        return (
          src?.kind === "image" ||
          Boolean(src?.signals?.[fp.page.sourcePageIndex]?.fullPageImage)
        );
      })
      .map((fp) => fp.page.id);
  }, [flatPages, state.selectedIds, state.sources]);

  const flipbookGroup = flipbookGroupId
    ? state.groups.find((g) => g.id === flipbookGroupId) ?? null
    : null;

  return (
    <div className="min-h-screen bg-page text-ink">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf,image/png,image/jpeg,image/webp,.heic,.heif"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* While Page Studio is open everything behind it is inert: no stray clicks, and
          keyboard focus stays inside the studio. */}
      <div inert={peekIndex >= 0 || undefined}>
      <TopBar
        hasPages={hasPages}
        groupCount={state.groups.length}
        workspaceView={workspaceView}
        canUndo={state.history.past.length > 0}
        canRedo={state.history.future.length > 0}
        isExporting={isExporting}
        exportProgressLabel={exportProgressLabel}
        hasEncryptedInput={hasEncryptedInput}
        smallerFile={smallerFile}
        stampCaption={stampCaption}
        cleanCaption={cleanCaption}
        autosaveEnabled={autosaveEnabled}
        autosaveLockedByOtherTab={autosaveLockedByOtherTab}
        theme={theme}
        pageToolsTarget={pageToolsTarget}
        onOpenPageTool={(mode) => {
          setWorkspaceView("organize");
          openPageTool(mode);
        }}
        onChangeView={setWorkspaceView}
        onAddFiles={() => fileInputRef.current?.click()}
        onUndo={() => dispatch({ type: "UNDO" })}
        onRedo={() => dispatch({ type: "REDO" })}
        onToggleSmallerFile={() => setSmallerFile((v) => !v)}
        onOpenTool={(tool) => {
          setReadOnlyXRay(null);
          if (tool === "xray") setXrayInitialGroupId(state.groups[0]?.id);
          setActiveToolSheet(tool);
        }}
        onToggleAutosave={handleToggleAutosave}
        onToggleTheme={toggleTheme}
        onOpenAbout={() => setShowAbout(true)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onExportMerged={handleExportMerged}
        onExportZip={() => void handleExportZip()}
      />

      {!hasPages ? (
        <EmptyDropZone
          isDragging={isDraggingOver}
          restoreBanner={
            savedWorkspaceBanner
              ? {
                  fileCount: savedWorkspaceBanner.fileCount,
                  pageCount: savedWorkspaceBanner.pageCount,
                  relativeTime: formatRelativeTimeInline(savedWorkspaceBanner.savedAt),
                  onRestore: () => void handleRestoreWorkspace(),
                  onDiscard: handleDiscardSavedWorkspace,
                }
              : undefined
          }
          onBrowse={() => fileInputRef.current?.click()}
          onQuickStart={(action) => {
            pendingQuickActionRef.current = action === "merge" ? null : action;
            fileInputRef.current?.click();
          }}
          onTrySamples={handleTrySamples}
        />
      ) : workspaceView === "compare" ? (
        <ViewErrorBoundary label="Compare View" onClose={() => setWorkspaceView("organize")}>
          <Suspense fallback={null}>
            <CompareView
              groups={state.groups}
              sources={state.sources}
              onAddFiles={() => fileInputRef.current?.click()}
              onDropFiles={(files) => void handleFiles(files)}
              onEnsureSourcesParsed={ensureSourcesParsed}
            />
          </Suspense>
        </ViewErrorBoundary>
      ) : (
        // While a tool sheet is docked on the right (380 px from sm up), keep the pages
        // beside it on wide screens instead of hidden underneath.
        <div className={activeToolSheet ? "lg:pr-[380px]" : undefined}>
          <SearchBar
            ref={searchInputRef}
            query={searchQuery}
            isIndexing={indexingCount > 0}
            output={searchOutput}
            ocrProgress={ocrProgress}
            onChangeQuery={setSearchQuery}
            onFocusSearch={() => {
              const idleIds = [
                ...new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId))),
              ].filter((id) => {
                const s = state.sources[id];
                return s && s.kind === "pdf" && (!s.parseStatus || s.parseStatus === "idle");
              });
              if (idleIds.length > 0) void ensureSourcesParsed(idleIds);
            }}
            onSelectMatchingPages={() => {
              const ids = searchOutput.orderedHits.map((h) => h.pageId);
              dispatch({ type: "SELECT_IDS", pageIds: ids });
            }}
            onJumpToHit={(pageId) => {
              setStudioMode("preview");
              setPeekPageId(pageId);
            }}
            onMakeSearchable={() => void startOcrForPages(flatPages.map((p) => p.page.id))}
            onCancelOcr={handleCancelOcr}
          />

          <OrganizerCanvas
            groups={state.groups}
            sources={state.sources}
            selectedIds={state.selectedIds}
            searchHits={searchQuery.trim() ? searchOutput.hitsByPageId : undefined}
            hasActiveSearch={searchQuery.trim().length > 0}
            blankBadges={blankBadges}
            stamps={state.stamps}
            xrayReports={xrayReports}
            onSelectPage={handleSelectPage}
            collapsedGroupIds={collapsedGroupIds}
            onToggleCollapse={(groupId) =>
              setCollapsedGroupIds((prev) =>
                prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
              )
            }
            onSetAllCollapsed={(collapsed) =>
              setCollapsedGroupIds(collapsed ? state.groups.map((g) => g.id) : [])
            }
            onRotatePage={(pageId, delta) =>
              dispatch({ type: "ROTATE_PAGES", pageIds: [pageId], delta })
            }
            onOpenPageTool={(pageId, mode) => openPageTool(mode, pageId)}
            onDeletePage={(pageId) => dispatch({ type: "DELETE_PAGES", pageIds: [pageId] })}
            onSplitGroup={(groupId, index) => dispatch({ type: "SPLIT_GROUP_AT", groupId, index })}
            onRenameGroup={(groupId, name) => dispatch({ type: "RENAME_GROUP", groupId, name })}
            onRemoveGroup={(groupId) => dispatch({ type: "REMOVE_GROUP", groupId })}
            onDownloadGroup={(groupId) => {
              const g = state.groups.find((x) => x.id === groupId);
              if (g) void handleExportGroups([g], `${g.name}.pdf`);
            }}
            onOpenFlipbook={(groupId) => setFlipbookGroupId(groupId)}
            onOpenCleanScan={(pageId) => {
              setStudioMode("clean-scan");
              setPeekPageId(pageId);
            }}
            onMakeSearchable={(groupId) => {
              const g = state.groups.find((x) => x.id === groupId);
              if (g) void startOcrForPages(g.pages.map((p) => p.id));
            }}
            onOpenXRay={(groupId) => {
              setReadOnlyXRay(null);
              setXrayInitialGroupId(groupId);
              setActiveToolSheet("xray");
            }}
            onMovePages={(pageIds, targetGroupId, targetIndex, toastMessage) => {
              dispatch({ type: "MOVE_PAGES", pageIds, targetGroupId, targetIndex });
              if (toastMessage) pushToast(toastMessage, "success");
            }}
            onOpenMoveModal={(pageIds, initialGroupId) =>
              setMoveModalTarget({ pageIds, initialGroupId })
            }
            onReorderGroups={(activeGroupId, overGroupId) =>
              dispatch({ type: "REORDER_GROUPS", activeGroupId, overGroupId })
            }
            onToggleSelectGroup={(groupId) => {
              const g = state.groups.find((x) => x.id === groupId);
              if (!g) return;
              const groupPageIds = g.pages.map((p) => p.id);
              const selectedSet = new Set(state.selectedIds);
              const allSelected =
                groupPageIds.length > 0 && groupPageIds.every((id) => selectedSet.has(id));
              if (allSelected) {
                const groupSet = new Set(groupPageIds);
                dispatch({
                  type: "SELECT_IDS",
                  pageIds: state.selectedIds.filter((id) => !groupSet.has(id)),
                });
              } else {
                const next = [...new Set([...state.selectedIds, ...groupPageIds])];
                dispatch({ type: "SELECT_IDS", pageIds: next });
              }
            }}
            onClearSelection={() => dispatch({ type: "CLEAR_SELECTION" })}
          />
        </div>
      )}

      </div>

      {/* Full-window drag-over hint when files are already loaded */}
      {isDraggingOver && hasPages && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-cobalt-subtle/80 backdrop-blur-[1px]">
          <div className="flex items-center gap-3 rounded-panel border border-dashed border-cobalt bg-sheet px-6 py-4 shadow-lg">
            <FileUp className="h-5 w-5 text-cobalt" />
            <span className="text-sm font-semibold text-ink">Drop to add PDFs or images</span>
          </div>
        </div>
      )}

      {workspaceView === "organize" && peekIndex < 0 && (
        <SelectionBar
          count={state.selectedIds.length}
          besideSheet={Boolean(activeToolSheet)}
          hasScans={selectedScanIds.length > 0}
          onRotateLeft={() =>
            dispatch({ type: "ROTATE_PAGES", pageIds: state.selectedIds, delta: -90 })
          }
          onRotateRight={() =>
            dispatch({ type: "ROTATE_PAGES", pageIds: state.selectedIds, delta: 90 })
          }
          onFillSign={() => openPageTool("fill-sign", state.selectedIds[0])}
          onMagicCopy={() => openPageTool("magic-copy", state.selectedIds[0])}
          onCrop={() => openPageTool("crop", state.selectedIds[0])}
          onRedact={() => openPageTool("redact", state.selectedIds[0])}
          onCleanScan={() => {
            setStudioMode("clean-scan");
            setPeekPageId(selectedScanIds[0] ?? state.selectedIds[0]);
          }}
          onMove={() => {
            const firstId = state.selectedIds[0];
            const owner =
              state.groups.find((g) => g.pages.some((p) => p.id === firstId)) ?? state.groups[0];
            if (owner) {
              setMoveModalTarget({ pageIds: state.selectedIds, initialGroupId: owner.id });
            }
          }}
          onExtract={() => dispatch({ type: "EXTRACT_SELECTED_TO_GROUP" })}
          onDelete={() => dispatch({ type: "DELETE_PAGES", pageIds: state.selectedIds })}
          onClear={() => dispatch({ type: "CLEAR_SELECTION" })}
        />
      )}

      {peekIndex >= 0 && (
        <ViewErrorBoundary label="Page Studio" onClose={() => setPeekPageId(null)}>
          <Suspense fallback={null}>
            <QuickPeekModal
              pages={flatPages}
              groups={state.groups}
              activeIndex={peekIndex}
              mode={studioMode}
              sources={state.sources}
              selectedIds={state.selectedIds}
              signatures={signatures}
              highlightRects={activePeekHighlights}
              stamps={state.stamps}
              smallerFile={smallerFile}
              cleanOnExport={state.cleanOnExport}
              onExported={() => dispatch({ type: "MARK_EXPORTED" })}
              onRenderCleanScan={renderCleanScanForExport}
              onChangeMode={setStudioMode}
              onChangeIndex={(idx) => {
                const next = flatPages[idx];
                if (next) setPeekPageId(next.page.id);
              }}
              onRotate={(pageId, delta) => dispatch({ type: "ROTATE_PAGES", pageIds: [pageId], delta })}
              onApplyCrop={(pageIds, visualInsets) =>
                dispatch({ type: "SET_CROP", pageIds, visualInsets, sources: state.sources })
              }
              onAddRedaction={(pageId, rect) => dispatch({ type: "ADD_REDACTION", pageId, rect })}
              onAddRedactionsBatch={(items) => dispatch({ type: "ADD_REDACTIONS_BATCH", items })}
              onUpdateRedaction={(pageId, index, rect) =>
                dispatch({ type: "UPDATE_REDACTION", pageId, index, rect })
              }
              onDeleteRedaction={(pageId, index) =>
                dispatch({ type: "DELETE_REDACTION", pageId, index })
              }
              onSaveSignature={handleSaveSignature}
              onDeleteSignature={handleDeleteSignature}
              onAddFillItem={(pageId, item) => dispatch({ type: "ADD_FILL_ITEM", pageId, item })}
              onUpdateFillItem={(pageId, itemId, patch, recordHistory) =>
                dispatch({ type: "UPDATE_FILL_ITEM", pageId, itemId, patch, recordHistory })
              }
              onDeleteFillItem={(pageId, itemId) =>
                dispatch({ type: "DELETE_FILL_ITEM", pageId, itemId })
              }
              onSetFormValue={(groupId, sourceId, fieldName, value) =>
                dispatch({ type: "SET_FORM_VALUE", groupId, sourceId, fieldName, value })
              }
              onSetKeepFormFieldsEditable={(groupId, keepEditable) =>
                dispatch({ type: "SET_KEEP_FORM_FIELDS_EDITABLE", groupId, keepEditable })
              }
              onDownloadGroup={(g, filename) => void handleExportGroups([g], filename)}
              onApplyCleanScan={(pageIds, opts) =>
                dispatch({
                  type: "SET_CLEAN_SCAN",
                  pageIds,
                  preset: opts.preset,
                  deskew: opts.deskew,
                  angleByPageId: opts.angleByPageId,
                  clear: opts.clear,
                })
              }
              onMakeSearchable={(pageIds) => void startOcrForPages(pageIds)}
              onEnsureSourcesParsed={ensureSourcesParsed}
              onDelete={(pageId) => {
                dispatch({ type: "DELETE_PAGES", pageIds: [pageId] });
                const remaining = flatPages.filter((p) => p.page.id !== pageId);
                if (remaining.length === 0) {
                  setPeekPageId(null);
                } else {
                  const nextIdx = Math.min(peekIndex, remaining.length - 1);
                  setPeekPageId(remaining[nextIdx].page.id);
                }
              }}
              onToast={pushToast}
              onClose={() => setPeekPageId(null)}
            />
          </Suspense>
        </ViewErrorBoundary>
      )}

      {flipbookGroup && (
        <ViewErrorBoundary label="Flipbook Builder" onClose={() => setFlipbookGroupId(null)}>
          <Suspense fallback={null}>
            <FlipbookModal
              group={flipbookGroup}
              sources={state.sources}
              smallerFile={smallerFile}
              stamps={state.stamps}
              cleanOnExport={state.cleanOnExport}
              onExported={() => dispatch({ type: "MARK_EXPORTED" })}
              onRenderCleanScan={renderCleanScanForExport}
              onEnsureSourcesParsed={ensureSourcesParsed}
              onClose={() => setFlipbookGroupId(null)}
              onToast={pushToast}
            />
          </Suspense>
        </ViewErrorBoundary>
      )}

      {/* Phase 4 lazy-loaded right-side tool sheets */}
      {activeToolSheet === "blankPages" && (
        <Suspense fallback={null}>
          <BlankPagesSheet
            groups={state.groups}
            sources={state.sources}
            onResultsChange={setBlankBadges}
            onSelectIds={(pageIds) => dispatch({ type: "SELECT_IDS", pageIds })}
            onDeletePages={(pageIds) => {
              dispatch({ type: "DELETE_PAGES", pageIds });
              pushToast(
                `Removed ${pageIds.length} blank ${pageIds.length === 1 ? "page" : "pages"}`,
                "success",
                {
                  label: "Undo",
                  onClick: () => dispatch({ type: "UNDO" }),
                }
              );
            }}
            onScrollToPage={(pageId) => {
              const owner = state.groups.find((g) => g.pages.some((p) => p.id === pageId));
              if (owner) setCollapsedGroupIds((prev) => prev.filter((id) => id !== owner.id));
              // Wait a frame so an expanded group has rendered its pages.
              window.requestAnimationFrame(() =>
                document
                  .querySelector(`[data-page-id="${pageId}"]`)
                  ?.scrollIntoView({ behavior: "smooth", block: "center" })
              );
            }}
            onClose={() => setActiveToolSheet(null)}
          />
        </Suspense>
      )}

      {activeToolSheet === "stamps" && (
        <Suspense fallback={null}>
          <StampsSheet
            groups={state.groups}
            sources={state.sources}
            currentStamps={state.stamps}
            onApply={(spec) => dispatch({ type: "SET_STAMPS", stamps: spec })}
            onClose={() => setActiveToolSheet(null)}
          />
        </Suspense>
      )}

      {activeToolSheet === "xray" && (
        <Suspense fallback={null}>
          <XRaySheet
            groups={state.groups}
            sources={state.sources}
            reports={xrayReports}
            initialGroupId={xrayInitialGroupId}
            readOnlyReport={readOnlyXRay ?? undefined}
            cleanOnExport={state.cleanOnExport}
            onEnsureScanned={ensureSourceXRayScanned}
            onChangeCleanOnExport={(next) =>
              dispatch({ type: "SET_CLEAN_ON_EXPORT", cleanOnExport: next })
            }
            onUpdateGroupDocInfo={(groupId, edits) =>
              dispatch({ type: "SET_GROUP_DOCINFO", groupId, docInfo: edits })
            }
            onApplyDocInfoToAll={(patch) =>
              dispatch({ type: "SET_ALL_GROUPS_DOCINFO_BATCH", patch })
            }
            onOpenRevision={(source, byteLength, label, compareAfter) =>
              void handleOpenRevision(source, byteLength, label, compareAfter)
            }
            onRedactHiddenText={(_groupId, items) => {
              if (items.length > 0) {
                dispatch({ type: "ADD_REDACTIONS_BATCH", items });
                pushToast(
                  `Marked hidden text outside crop on ${new Set(items.map((x) => x.pageId)).size} page(s) for removal on export.`,
                  "success"
                );
              }
            }}
            onCleanAllZip={handleCleanAllZip}
            onClose={() => {
              setActiveToolSheet(null);
              setReadOnlyXRay(null);
            }}
          />
        </Suspense>
      )}

      {/* 4.4b Autosave enable / disable confirmation modal */}
      {autosaveConfirmMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            autosaveConfirmMode === "enable" ? "Keep workspace in this browser" : "Turn off autosave"
          }
          className="fixed inset-0 z-60 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-panel border border-line bg-sheet p-5 text-ink shadow-xl">
            <h2 className="text-sm font-semibold text-ink">
              {autosaveConfirmMode === "enable"
                ? "Keep your workspace if you close the tab?"
                : "Delete the saved workspace too?"}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              {autosaveConfirmMode === "enable"
                ? "Your files and edits are saved in this browser on this device only. Anyone who uses this browser profile can open them. Passwords are never saved."
                : "Autosave will be turned off. Choose whether to delete the workspace already saved in this browser."}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setAutosaveConfirmMode(null)}
                className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
              >
                Cancel
              </button>
              {autosaveConfirmMode === "enable" ? (
                <button
                  type="button"
                  onClick={() => {
                    setAutosaveConfirmMode(null);
                    setAutosaveEnabled(true);
                    void import("./state/autosave").then((m) => {
                      m.setAutosavePreference(true);
                      void m.requestPersistentStorage();
                    });
                    pushToast("Workspace autosave is on.", "success");
                  }}
                  className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
                >
                  Keep workspace
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setAutosaveConfirmMode(null);
                      setAutosaveEnabled(false);
                      void import("./state/autosave").then((m) => m.setAutosavePreference(false));
                      pushToast("Autosave turned off. Saved workspace kept.", "info");
                    }}
                    className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
                  >
                    Keep for now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAutosaveConfirmMode(null);
                      setAutosaveEnabled(false);
                      savedSourceIdsRef.current.clear();
                      setSavedWorkspaceBanner(null);
                      void import("./state/autosave").then((m) => {
                        m.setAutosavePreference(false);
                        void m.clearSavedWorkspace();
                      });
                      pushToast("Autosave turned off and saved workspace deleted.", "info");
                    }}
                    className="h-8 rounded-control bg-over px-3 text-xs font-medium text-white hover:opacity-90"
                  >
                    Delete saved data
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {pendingPassword && (
        <PasswordModal
          fileName={pendingPassword.fileName}
          wrongPassword={pendingPassword.wrongPassword}
          onSubmit={(pw) => {
            pendingPassword.resolve({
              id: "",
              name: pendingPassword.fileName,
              kind: "pdf",
              bytes: pendingPassword.bytes,
              password: pw,
              pageCount: 0,
              pages: [],
              liteParsePages: new Map(),
              outline: [],
              hasForm: false,
              signatureCount: 0,
            });
          }}
          onCancel={() => pendingPassword.resolve(null)}
        />
      )}

      {pendingRedactionElsewhere && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Redacted text found on other pages"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-panel border border-line bg-sheet p-5 text-ink shadow-xl">
            <h2 className="text-sm font-semibold text-ink">
              Redacted text still appears elsewhere
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              Download is paused so unredacted copies aren&apos;t shared accidentally:
              {pendingRedactionElsewhere.zipContinuation && (
                <>
                  {" "}
                  Continuing will include &ldquo;{pendingRedactionElsewhere.filename}&rdquo; and
                  finish exporting the remaining ZIP files.
                </>
              )}
            </p>
            <ul className="mt-3 max-h-40 space-y-1.5 overflow-y-auto rounded-control border border-line bg-page p-2.5 text-xs">
              {pendingRedactionElsewhere.matches.map((m, i) => (
                <li key={i} className="text-ink">
                  &ldquo;<span className="font-medium">{m.text}</span>&rdquo;{" "}
                  <span className="text-ink-soft">
                    on p. {m.pages.join(", ")}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRedactionElsewhere(null)}
                className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingRedactionElsewhere;
                  setPendingRedactionElsewhere(null);
                  if (pending.zipContinuation) {
                    const cont = pending.zipContinuation;
                    setIsExporting(true);
                    void continueZipWithRedactions(
                      {
                        ...cont.state,
                        files: { ...cont.state.files, [pending.filename]: pending.bytes },
                        batesIndex: [
                          ...(cont.state.batesIndex ?? []),
                          ...(cont.batesEntry ? [cont.batesEntry] : []),
                        ],
                      },
                      cont.latestSources,
                      cont.fontBytes,
                      cont.hasAnyClean,
                      cont.cleanOpts,
                      cont.smallerFileOpt
                    )
                      .catch((err: unknown) => {
                        pushToast(
                          `ZIP export failed: ${(err as Error)?.message ?? "Unknown error"}`,
                          "error"
                        );
                      })
                      .finally(() => setIsExporting(false));
                    return;
                  }
                  void import("./pdf/exportPdf").then(({ triggerDownload }) => {
                    triggerDownload(pending.bytes, pending.filename, "application/pdf");
                    dispatch({ type: "MARK_EXPORTED" });
                    pushToast(`Downloaded ${pending.filename}`, "warning");
                  });
                }}
                className="h-8 rounded-control border border-near/50 bg-near-bg px-3 text-xs font-medium text-near hover:bg-near/20"
              >
                Download anyway
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingRedactionElsewhere;
                  setPendingRedactionElsewhere(null);
                  void import("./pdf/exportRedacted").then(({ findBoxesForElsewhereMatches }) => {
                    const additions = findBoxesForElsewhereMatches(
                      pending.matches,
                      pending.group,
                      state.sources
                    );
                    if (additions.length > 0) {
                      dispatch({ type: "ADD_REDACTIONS_BATCH", items: additions });
                      pushToast(
                        `Added ${additions.length} redaction boxes — re-export to verify clean`,
                        "success"
                      );
                    } else {
                      pushToast(
                        "Could not locate matching boxes automatically — open Redact mode to cover them manually.",
                        "warning"
                      );
                    }
                  });
                }}
                className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
              >
                Redact these too
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingOcrConsent && (
        <ModelConsentModal
          packId={pendingOcrConsent.packId}
          onReady={() => {
            const req = pendingOcrConsent;
            setPendingOcrConsent(null);
            void runOcrNow(req.pageIds, req.packId);
          }}
          onCancel={() => setPendingOcrConsent(null)}
        />
      )}

      {showAbout && (
        <AboutModal
          onClose={() => setShowAbout(false)}
          onSavedWorkspaceCleared={() => {
            setSavedWorkspaceBanner(null);
            savedSourceIdsRef.current.clear();
          }}
          onSavedSignaturesCleared={() => {
            setSignatures((prev) => prev.map((s) => ({ ...s, persisted: false })));
          }}
        />
      )}

      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}

      {moveModalTarget && moveModalTarget.pageIds.length > 0 && state.groups.length > 0 && (
        <MovePagesModal
          groups={state.groups}
          movingPageIds={moveModalTarget.pageIds}
          initialGroupId={moveModalTarget.initialGroupId}
          onMove={(targetGroupId, targetIndex, description) => {
            dispatch({
              type: "MOVE_PAGES",
              pageIds: moveModalTarget.pageIds,
              targetGroupId,
              targetIndex,
            });
            pushToast(description, "success");
          }}
          onMoveToNewGroup={(name) => {
            dispatch({
              type: "EXTRACT_SELECTED_TO_GROUP",
              pageIds: moveModalTarget.pageIds,
              name,
            });
            const count = moveModalTarget.pageIds.length;
            pushToast(
              `Moved ${count} ${count === 1 ? "page" : "pages"} to new document "${name}"`,
              "success"
            );
          }}
          onClose={() => setMoveModalTarget(null)}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
