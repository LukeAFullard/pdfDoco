import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { ToolSheet } from "./ToolSheet";
import type { DocGroup, SourceFile } from "../state/types";
import { scanWorkspaceBlankPages, type BlankPageResult } from "../tools/blankPages";

interface BlankPagesSheetProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  onResultsChange: (badges: Record<string, "blank" | "nearly-blank">) => void;
  onSelectIds: (pageIds: string[]) => void;
  onDeletePages: (pageIds: string[]) => void;
  onScrollToPage: (pageId: string) => void;
  onClose: () => void;
}

export function BlankPagesSheet({
  groups,
  sources,
  onResultsChange,
  onSelectIds,
  onDeletePages,
  onScrollToPage,
  onClose,
}: BlankPagesSheetProps) {
  const [progress, setProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: groups.reduce((n, g) => n + g.pages.length, 0),
  });
  const [scanning, setScanning] = useState(true);
  const [results, setResults] = useState<BlankPageResult[]>([]);
  const [includeNearlyBlank, setIncludeNearlyBlank] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    setScanning(true);

    scanWorkspaceBlankPages(groups, sources, {
      signal: controller.signal,
      onProgress: (done, total) => setProgress({ done, total }),
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setResults(res);
        setScanning(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setScanning(false);
      });

    return () => {
      controller.abort();
    };
  }, [groups, sources]);

  const blanks = useMemo(() => results.filter((r) => r.status === "blank"), [results]);
  const nearlyBlanks = useMemo(() => results.filter((r) => r.status === "nearly-blank"), [results]);

  const targetPages = useMemo(
    () => (includeNearlyBlank ? [...blanks, ...nearlyBlanks] : blanks),
    [blanks, nearlyBlanks, includeNearlyBlank]
  );

  // The parent passes new callback functions on every render. Reading them through a ref
  // keeps the sync below tied to the results only: selecting pages re-renders the parent,
  // and depending on the callbacks themselves looped forever (Maximum update depth).
  const callbacksRef = useRef({ onResultsChange, onSelectIds });
  callbacksRef.current = { onResultsChange, onSelectIds };

  // Sync badges & canvas selection whenever scan results or checkbox change
  useEffect(() => {
    if (scanning) return;
    const badgeMap: Record<string, "blank" | "nearly-blank"> = {};
    for (const r of blanks) badgeMap[r.pageId] = "blank";
    for (const r of nearlyBlanks) badgeMap[r.pageId] = "nearly-blank";
    callbacksRef.current.onResultsChange(badgeMap);
    callbacksRef.current.onSelectIds(targetPages.map((p) => p.pageId));
  }, [scanning, blanks, nearlyBlanks, targetPages]);

  const handleClose = () => {
    abortRef.current?.abort();
    onResultsChange({});
    onClose();
  };

  const handleDelete = () => {
    const ids = targetPages.map((p) => p.pageId);
    if (ids.length === 0) return;
    onDeletePages(ids);
    onResultsChange({});
    onClose();
  };

  return (
    <ToolSheet
      title="Remove blank pages"
      subtitle="Checks text, annotations, and page ink locally."
      onClose={handleClose}
      footer={
        <>
          <button
            type="button"
            onClick={handleClose}
            className="h-8 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt"
          >
            {scanning ? "Cancel" : "Close"}
          </button>
          <button
            type="button"
            disabled={scanning || targetPages.length === 0}
            onClick={handleDelete}
            className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white transition-colors hover:bg-over disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#0F141A]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>
              Delete {targetPages.length} blank {targetPages.length === 1 ? "page" : "pages"}
            </span>
          </button>
        </>
      }
    >
      {scanning ? (
        <div className="flex items-center gap-2 rounded-panel border border-line bg-page px-3 py-4 text-xs text-ink-soft">
          <Loader2 className="h-4 w-4 animate-spin text-cobalt" />
          <span>
            Checking pages… {progress.done} / {progress.total}
          </span>
        </div>
      ) : (
        <div className="space-y-4">
          <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-line bg-page px-3 py-2.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={includeNearlyBlank}
              onChange={(e) => setIncludeNearlyBlank(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
            />
            <span>
              <span className="font-medium">Also select nearly blank pages</span>
              <span className="mt-0.5 block text-[11px] text-ink-soft">
                Header/footer only, page numbers, or &ldquo;intentionally left blank&rdquo;
                {nearlyBlanks.length > 0 ? ` (${nearlyBlanks.length} found)` : ""}.
              </span>
            </span>
          </label>

          {targetPages.length === 0 ? (
            <div className="rounded-panel border border-fits/35 bg-fits/5 px-3 py-4 text-center text-xs text-fits">
              No blank pages found.
            </div>
          ) : (
            <ul className="space-y-1.5" aria-label="Detected blank pages">
              {targetPages.map((p) => (
                <li key={p.pageId}>
                  <button
                    type="button"
                    onClick={() => onScrollToPage(p.pageId)}
                    className="flex w-full items-center justify-between gap-2 rounded-control border border-line bg-page px-3 py-2 text-left text-xs transition-colors hover:border-cobalt"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">
                        {p.groupName} · Page {p.pageNumber}
                      </div>
                      <div className="truncate text-[11px] text-ink-soft">{p.reason}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        p.status === "blank"
                          ? "bg-over/10 text-over"
                          : "bg-near/15 text-near"
                      }`}
                    >
                      {p.status === "blank" ? "Blank" : "Nearly blank"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="text-[11px] leading-snug text-ink-soft">
            Detected pages are selected on the canvas. Click any card to deselect a page before
            deleting. Deletion is a single undo step.
          </p>
        </div>
      )}
    </ToolSheet>
  );
}
