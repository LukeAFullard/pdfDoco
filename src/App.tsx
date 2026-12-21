import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { TopBar } from "./components/TopBar";
import { EmptyDropZone } from "./components/EmptyDropZone";
import { SearchBar } from "./components/SearchBar";
import { OrganizerCanvas } from "./components/OrganizerCanvas";
import { SelectionBar } from "./components/SelectionBar";
import { QuickPeekModal, type StudioMode } from "./components/QuickPeekModal";
import { PasswordModal } from "./components/PasswordModal";
import { AboutModal } from "./components/AboutModal";
import { ToastContainer } from "./components/ToastContainer";
import { initialWorkspaceState, makeId, workspaceReducer } from "./state/workspaceReducer";
import { cachePdfDoc, evictUnusedPdfDocs, loadPdfMetadata } from "./pdf/pdfjs";
import { parseDocumentInWorker } from "./pdf/liteparseClient";
import { ingestImageFile } from "./pdf/imageInput";
import { exportGroupsAsZip, exportGroupsToPdfBytes, triggerDownload } from "./pdf/exportPdf";
import { CrossDocSearchIndex } from "./search/searchEngine";
import type { SourceFile, ToastMessage, ToastTone } from "./state/types";

const MAX_SOFT_BYTES = 500 * 1024 * 1024; // 500 MB soft browser memory warning

interface PendingPassword {
  fileName: string;
  bytes: Uint8Array;
  wrongPassword: boolean;
  resolve: (source: SourceFile | null) => void;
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

export default function App() {
  const [state, dispatch] = useReducer(workspaceReducer, initialWorkspaceState);
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [peekPageId, setPeekPageId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>("preview");
  const [searchQuery, setSearchQuery] = useState("");
  const [indexingCount, setIndexingCount] = useState(0);
  const [showAbout, setShowAbout] = useState(false);
  const [pendingPassword, setPendingPassword] = useState<PendingPassword | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchIndexRef = useRef<CrossDocSearchIndex>(new CrossDocSearchIndex());
  const dragDepthRef = useRef(0);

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

  // Evict cached pdf.js documents when no pages reference them anymore
  useEffect(() => {
    const activeSourceIds = new Set(state.groups.flatMap((g) => g.pages.map((p) => p.sourceId)));
    evictUnusedPdfDocs(activeSourceIds);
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

  const kickOffBackgroundParse = useCallback(
    (source: SourceFile) => {
      if (source.kind !== "pdf") return;
      setIndexingCount((c) => c + 1);
      parseDocumentInWorker(source.bytes, source.pages, source.password)
        .then(({ signals, pages }) => {
          dispatch({ type: "UPDATE_SOURCE_PARSE", sourceId: source.id, signals, pages });
        })
        .catch(() => {
          // Non-fatal: Organizer & PDF export still work cleanly without LiteParse
        })
        .finally(() => {
          setIndexingCount((c) => Math.max(0, c - 1));
        });
    },
    []
  );

  const ingestPdfFile = useCallback(
    async (file: File): Promise<SourceFile | null> => {
      if (file.size > MAX_SOFT_BYTES) {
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
          kickOffBackgroundParse(e.source);
        }
      }
    },
    [ingestPdfFile, kickOffBackgroundParse, pushToast]
  );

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

  const handleExportGroups = useCallback(
    async (groupsToExport: typeof state.groups, filename: string) => {
      if (groupsToExport.length === 0) return;
      setIsExporting(true);
      try {
        const res = await exportGroupsToPdfBytes(groupsToExport, state.sources);
        triggerDownload(res.bytes, filename, "application/pdf");
        for (const w of res.warnings) pushToast(w, "warning");
        pushToast(`Exported ${filename}`, "success");
      } catch (err: unknown) {
        pushToast(`Export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      } finally {
        setIsExporting(false);
      }
    },
    [state.sources, pushToast]
  );

  const handleExportMerged = useCallback(() => {
    const name =
      state.groups.length === 1 ? `${state.groups[0].name}.pdf` : "pdfdoco-merged.pdf";
    void handleExportGroups(state.groups, name);
  }, [state.groups, handleExportGroups]);

  const handleExportZip = useCallback(async () => {
    if (state.groups.length === 0) return;
    setIsExporting(true);
    try {
      const res = await exportGroupsAsZip(state.groups, state.sources);
      triggerDownload(res.bytes, "pdfdoco-documents.zip", "application/zip");
      for (const w of res.warnings) pushToast(w, "warning");
      pushToast(`Exported ${state.groups.length} PDFs as ZIP`, "success");
    } catch (err: unknown) {
      pushToast(`ZIP export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsExporting(false);
    }
  }, [state.groups, state.sources, pushToast]);

  const hasPages = flatPages.length > 0;
  const activePeekHighlights = peekPageId
    ? searchOutput.hitsByPageId.get(peekPageId)?.highlightRects
    : undefined;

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
        canUndo={state.history.past.length > 0}
        canRedo={state.history.future.length > 0}
        isExporting={isExporting}
        hasEncryptedInput={hasEncryptedInput}
        theme={theme}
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
      ) : (
        <>
          <SearchBar
            ref={searchInputRef}
            query={searchQuery}
            isIndexing={indexingCount > 0}
            output={searchOutput}
            onChangeQuery={setSearchQuery}
            onSelectMatchingPages={() => {
              const ids = searchOutput.orderedHits.map((h) => h.pageId);
              dispatch({ type: "SELECT_IDS", pageIds: ids });
            }}
            onJumpToHit={(pageId) => {
              setStudioMode("preview");
              setPeekPageId(pageId);
            }}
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

      <SelectionBar
        count={state.selectedIds.length}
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
        onExtract={() => dispatch({ type: "EXTRACT_SELECTED_TO_GROUP" })}
        onDelete={() => dispatch({ type: "DELETE_PAGES", pageIds: state.selectedIds })}
        onClear={() => dispatch({ type: "CLEAR_SELECTION" })}
      />

      {peekIndex >= 0 && (
        <QuickPeekModal
          pages={flatPages}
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

      {showAbout && <AboutModal onClose={() => setShowAbout(false)} />}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
