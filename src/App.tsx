import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { TopBar } from "./components/TopBar";
import { EmptyDropZone } from "./components/EmptyDropZone";
import { SearchBar } from "./components/SearchBar";
import { OrganizerCanvas } from "./components/OrganizerCanvas";
import { SelectionBar } from "./components/SelectionBar";
import type { StudioMode } from "./components/QuickPeekModal";
import { PasswordModal } from "./components/PasswordModal";
import { AboutModal } from "./components/AboutModal";
import { ModelConsentModal } from "./components/ModelConsentModal";
import { ViewErrorBoundary } from "./components/ViewErrorBoundary";
import { ToastContainer } from "./components/ToastContainer";

const CompareView = lazy(() =>
  import("./components/CompareView").then((m) => ({ default: m.CompareView }))
);
const FlipbookModal = lazy(() =>
  import("./components/FlipbookModal").then((m) => ({ default: m.FlipbookModal }))
);
const QuickPeekModal = lazy(() =>
  import("./components/QuickPeekModal").then((m) => ({ default: m.QuickPeekModal }))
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
import type { ZipContinuationState } from "./pdf/zipContinuation";
import type { DocGroup, PageRef, SourceFile, ToastMessage, ToastTone } from "./state/types";

const MAX_SOFT_BYTES = 500 * 1024 * 1024; // 500 MB soft browser memory warning (desktop)
const MAX_SOFT_BYTES_MOBILE = 50 * 1024 * 1024; // 50 MB soft warning (iOS/iPadOS/Android)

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
    latestSources: Record<string, SourceFile>;
    fontBytes: Uint8Array | undefined;
    hasAnyClean: boolean;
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
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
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
  const [workspaceView, setWorkspaceView] = useState<"organize" | "compare">("organize");
  const [flipbookGroupId, setFlipbookGroupId] = useState<string | null>(null);
  const [peekPageId, setPeekPageId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>("preview");
  const [searchQuery, setSearchQuery] = useState("");
  const [indexingCount, setIndexingCount] = useState(0);
  const [showAbout, setShowAbout] = useState(false);
  const [pendingPassword, setPendingPassword] = useState<PendingPassword | null>(null);
  const [pendingRedactionElsewhere, setPendingRedactionElsewhere] =
    useState<PendingRedactionElsewhere | null>(null);
  const [ocrProgress, setOcrProgress] = useState<{ current: number; total: number } | null>(null);
  const [pendingOcrConsent, setPendingOcrConsent] = useState<{
    pageIds: string[];
    packId: ModelPackId;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchIndexRef = useRef<CrossDocSearchIndex>(new CrossDocSearchIndex());
  const dragDepthRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const sourcesRef = useRef<Record<string, SourceFile>>(state.sources);
  sourcesRef.current = state.sources;
  const parsePromisesRef = useRef<Map<string, Promise<SourceFile | null>>>(new Map());

  const pushToast = useCallback((message: string, tone: ToastTone = "info") => {
    const id = makeId("toast");
    setToasts((prev) => [...prev, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Apply theme attribute to root
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("pdfdoco-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Evict cached pdf.js documents and Clean Scan rasters when no pages reference them anymore
  useEffect(() => {
    const activeSourceIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId)));
    const activePageIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.id)));
    evictUnusedPdfDocs(activeSourceIds);
    evictUnusedCleanScans(activePageIds);
    if (state.groups.length === 0) {
      setWorkspaceView("organize");
      setFlipbookGroupId(null);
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

  const ingestPdfFile = useCallback(
    async (file: File): Promise<SourceFile | null> => {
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
          const id = makeId("src");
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
          if (!doc) continue;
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
      }
    },
    [ingestPdfFile, pushToast]
  );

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
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current++;
      setIsDraggingOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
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

  // Global keyboard shortcuts (Ctrl/Cmd+K or /, Space peek, M Magic Copy, Undo/Redo, Delete, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingPassword) return;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "k" && flatPages.length > 0 && !peekPageId) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (showAbout) {
          setShowAbout(false);
        } else if (peekPageId) {
          setPeekPageId(null);
        } else if (state.selectedIds.length > 0) {
          dispatch({ type: "CLEAR_SELECTION" });
        }
        return;
      }

      if (isEditableTarget(e.target)) return;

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
      if (e.key.toLowerCase() === "m" && !peekPageId && flatPages.length > 0) {
        e.preventDefault();
        const target = state.selectedIds[0] ?? flatPages[0].page.id;
        setStudioMode("magic-copy");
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
  }, [pendingPassword, showAbout, peekPageId, state.selectedIds, flatPages]);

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
    async (groupsToExport: typeof state.groups, filename: string) => {
      if (groupsToExport.length === 0) return;
      setIsExporting(true);
      try {
        const allExportPages = groupsToExport.flatMap((g) => g.pages);
        const hasRedactions = allExportPages.some((p) => p.redactions.length > 0);
        const hasCleanScans = allExportPages.some((p) => Boolean(p.cleanScan));
        const hasOcrOverlays = allExportPages.some((p) => Boolean(p.ocrOverlay?.length));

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
          hasRedactions || hasCleanScans || hasOcrOverlays
            ? import("./pdf/unicodeFont")
            : Promise.resolve(null),
        ]);
        const fontBytes = fontMod ? await fontMod.loadUnicodeFontBytes() : undefined;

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
            hasCleanScans ? renderCleanScanForExport : undefined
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
          if (res.check.status === "verified") {
            pushToast(`Verified: no redacted text found in ${outName}`, "success");
          } else {
            pushToast(
              `Exported ${outName} — nothing to verify (no readable text under boxes).`,
              "info"
            );
          }
          return;
        }

        const res = await exportGroupsToPdfBytes(groupsToExport, latestSources, {
          renderCleanScan: hasCleanScans ? renderCleanScanForExport : undefined,
          unicodeFontBytes: fontBytes,
        });
        triggerDownload(res.bytes, filename, "application/pdf");
        for (const w of res.warnings) pushToast(w, "warning");
        pushToast(`Exported ${filename}`, "success");
      } catch (err: unknown) {
        pushToast(`Export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      } finally {
        setIsExporting(false);
      }
    },
    [state.sources, ensureSourcesParsed, renderCleanScanForExport, pushToast]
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
      hasAnyClean: boolean
    ) => {
      const [{ exportGroupsToPdfBytes, triggerDownload }, { exportGroupWithRedactions }, { zipSync }, { runZipExportBatches }] =
        await Promise.all([
          import("./pdf/exportPdf"),
          import("./pdf/exportRedacted"),
          import("fflate"),
          import("./pdf/zipContinuation"),
        ]);

      const step = await runZipExportBatches(zipState, async (g) => {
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
            hasAnyClean ? renderCleanScanForExport : undefined
          );
          return {
            bytes: res.bytes,
            warnings: [],
            isRedacted: true,
            elsewhereMatches: res.check.status === "elsewhere" ? res.check.matches : undefined,
          };
        }
        const res = await exportGroupsToPdfBytes([g], latestSources, {
          renderCleanScan: hasAnyClean ? renderCleanScanForExport : undefined,
          unicodeFontBytes: fontBytes,
        });
        return { bytes: res.bytes, warnings: res.warnings, isRedacted: false };
      });

      if (step.paused) {
        setPendingRedactionElsewhere({
          bytes: step.paused.bytes,
          filename: step.paused.filename,
          group: step.paused.group,
          matches: step.paused.matches,
          zipContinuation: {
            state: step.paused.continuation,
            latestSources,
            fontBytes,
            hasAnyClean,
          },
        });
        pushToast(
          `Paused ZIP export: redacted text still appears unredacted in "${step.paused.group.name}".`,
          "warning"
        );
        return;
      }

      if (step.files) {
        triggerDownload(zipSync(step.files, { level: 0 }), "pdfdoco-documents.zip", "application/zip");
        for (const w of step.warnings) pushToast(w, "warning");
        pushToast(`Exported ${zipState.totalGroupCount} PDFs as ZIP`, "success");
      }
    },
    [renderCleanScanForExport, pushToast]
  );

  const handleExportZip = useCallback(async () => {
    if (state.groups.length === 0) return;
    setIsExporting(true);
    try {
      const hasAnyClean = state.groups.some((g) => g.pages.some((p) => Boolean(p.cleanScan)));
      const hasAnyRedact = state.groups.some((g) => g.pages.some((p) => p.redactions.length > 0));
      const hasAnyOcr = state.groups.some((g) => g.pages.some((p) => Boolean(p.ocrOverlay?.length)));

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
        hasAnyClean || hasAnyRedact || hasAnyOcr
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
          hasAnyClean
        );
        return;
      }

      const res = await exportGroupsAsZip(state.groups, latestSources, {
        renderCleanScan: hasAnyClean ? renderCleanScanForExport : undefined,
        unicodeFontBytes: fontBytes,
      });
      triggerDownload(res.bytes, "pdfdoco-documents.zip", "application/zip");
      for (const w of res.warnings) pushToast(w, "warning");
      pushToast(`Exported ${state.groups.length} PDFs as ZIP`, "success");
    } catch (err: unknown) {
      pushToast(`ZIP export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsExporting(false);
    }
  }, [
    state.groups,
    state.sources,
    ensureSourcesParsed,
    continueZipWithRedactions,
    renderCleanScanForExport,
    pushToast,
  ]);

  const hasPages = flatPages.length > 0;
  const activePeekHighlights = peekPageId
    ? searchOutput.hitsByPageId.get(peekPageId)?.highlightRects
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

      <TopBar
        hasPages={hasPages}
        groupCount={state.groups.length}
        workspaceView={workspaceView}
        canUndo={state.history.past.length > 0}
        canRedo={state.history.future.length > 0}
        isExporting={isExporting}
        hasEncryptedInput={hasEncryptedInput}
        theme={theme}
        onChangeView={setWorkspaceView}
        onAddFiles={() => fileInputRef.current?.click()}
        onUndo={() => dispatch({ type: "UNDO" })}
        onRedo={() => dispatch({ type: "REDO" })}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onOpenAbout={() => setShowAbout(true)}
        onExportMerged={handleExportMerged}
        onExportZip={() => void handleExportZip()}
      />

      {!hasPages ? (
        <EmptyDropZone
          isDragging={isDraggingOver}
          onBrowse={() => fileInputRef.current?.click()}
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
        <>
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
            onSelectPage={handleSelectPage}
            onRotatePage={(pageId) => dispatch({ type: "ROTATE_PAGES", pageIds: [pageId], delta: 90 })}
            onPeekPage={(pageId) => {
              setStudioMode("preview");
              setPeekPageId(pageId);
            }}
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
            onMovePages={(pageIds, targetGroupId, targetIndex) =>
              dispatch({ type: "MOVE_PAGES", pageIds, targetGroupId, targetIndex })
            }
            onReorderGroups={(activeGroupId, overGroupId) =>
              dispatch({ type: "REORDER_GROUPS", activeGroupId, overGroupId })
            }
            onClearSelection={() => dispatch({ type: "CLEAR_SELECTION" })}
          />
        </>
      )}

      {/* Full-window drag-over hint when files are already loaded */}
      {isDraggingOver && hasPages && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-cobalt-subtle/80 backdrop-blur-[1px]">
          <div className="flex items-center gap-3 rounded-panel border border-dashed border-cobalt bg-sheet px-6 py-4 shadow-lg">
            <FileUp className="h-5 w-5 text-cobalt" />
            <span className="text-sm font-semibold text-ink">Drop to add PDFs or images</span>
          </div>
        </div>
      )}

      {workspaceView === "organize" && (
        <SelectionBar
          count={state.selectedIds.length}
          hasScans={selectedScanIds.length > 0}
          onRotateLeft={() =>
            dispatch({ type: "ROTATE_PAGES", pageIds: state.selectedIds, delta: -90 })
          }
          onRotateRight={() =>
            dispatch({ type: "ROTATE_PAGES", pageIds: state.selectedIds, delta: 90 })
          }
          onCrop={() => {
            setStudioMode("crop");
            setPeekPageId(state.selectedIds[0]);
          }}
          onCleanScan={() => {
            setStudioMode("clean-scan");
            setPeekPageId(selectedScanIds[0] ?? state.selectedIds[0]);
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
              highlightRects={activePeekHighlights}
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
              onEnsureSourcesParsed={ensureSourcesParsed}
              onClose={() => setFlipbookGroupId(null)}
              onToast={pushToast}
            />
          </Suspense>
        </ViewErrorBoundary>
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
                      },
                      cont.latestSources,
                      cont.fontBytes,
                      cont.hasAnyClean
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

      {showAbout && <AboutModal onClose={() => setShowAbout(false)} />}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
