import { useState, forwardRef } from "react";
import { AlertTriangle, CheckSquare, ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { SearchOutput } from "../search/searchEngine";

interface SearchBarProps {
  query: string;
  isIndexing: boolean;
  output: SearchOutput;
  ocrProgress: { current: number; total: number } | null;
  onChangeQuery: (q: string) => void;
  onFocusSearch?: () => void;
  onSelectMatchingPages: () => void;
  onJumpToHit: (pageId: string) => void;
  onMakeSearchable: () => void;
  onCancelOcr: () => void;
}

export const SearchBar = forwardRef<HTMLInputElement, SearchBarProps>(function SearchBar(
  {
    query,
    isIndexing,
    output,
    ocrProgress,
    onChangeQuery,
    onFocusSearch,
    onSelectMatchingPages,
    onJumpToHit,
    onMakeSearchable,
    onCancelOcr,
  },
  inputRef
) {
  const [expanded, setExpanded] = useState(true);
  const hasQuery = query.trim().length > 0;
  const hitCount = output.orderedHits.length;

  return (
    <div className="mx-auto max-w-[1440px] px-3 pt-3 sm:px-4 sm:pt-4">
      <div className="rounded-panel border border-line bg-sheet">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-ink-soft" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={onFocusSearch}
            onChange={(e) => {
              onChangeQuery(e.target.value);
              if (!expanded) setExpanded(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (query) {
                  e.stopPropagation();
                  onChangeQuery("");
                } else {
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }
            }}
            placeholder='Search across all documents… (quotes for exact phrase, "/" or Ctrl+K)'
            aria-label="Search across all documents"
            className="min-w-[180px] flex-1 bg-transparent text-sm text-ink placeholder:text-ink-soft/75 outline-none"
          />

          {isIndexing && (
            <span className="font-mono text-[11px] text-ink-soft">Indexing…</span>
          )}

          {hasQuery && (
            <div className="flex items-center gap-1.5">
              <span className="tabular font-mono text-[11px] text-ink-soft">
                {hitCount === 0
                  ? "No matches"
                  : `${output.totalMatches} ${output.totalMatches === 1 ? "match" : "matches"} · ${hitCount} ${hitCount === 1 ? "page" : "pages"}`}
              </span>

              {hitCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={onSelectMatchingPages}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-page px-2 text-xs font-medium text-ink transition-colors hover:border-cobalt hover:text-cobalt"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Select matching pages</span>
                    <span className="sm:hidden">Select</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    aria-label={expanded ? "Collapse search snippets" : "Expand search snippets"}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
                  >
                    {expanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onChangeQuery("")}
                aria-label="Clear search"
                className="inline-flex h-7 w-7 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Gentle notice for unsearched scanned pages + progressive OCR progress */}
        {ocrProgress ? (
          <div className="flex items-center justify-between gap-2 border-t border-line/70 bg-cobalt-subtle/50 px-3 py-1.5 text-[11px] text-cobalt">
            <span className="tabular font-mono">
              Making scans searchable locally… page {ocrProgress.current} of {ocrProgress.total}
            </span>
            <button
              type="button"
              onClick={onCancelOcr}
              className="rounded-control border border-cobalt/40 px-2 py-0.5 font-medium hover:bg-cobalt/15"
            >
              Cancel
            </button>
          </div>
        ) : (
          output.unsearchedScanCount > 0 &&
          (hasQuery || !isIndexing) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 bg-near-bg/40 px-3 py-1.5 text-[11px] text-near">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span className="tabular">
                  {output.unsearchedScanCount}{" "}
                  {output.unsearchedScanCount === 1
                    ? "scanned page wasn't"
                    : "scanned pages weren't"}{" "}
                  searched.
                </span>
              </div>
              <button
                type="button"
                onClick={onMakeSearchable}
                className="rounded-control border border-near/50 bg-sheet px-2 py-0.5 font-medium text-near hover:bg-near/10"
              >
                Make searchable
              </button>
            </div>
          )
        )}

        {/* Collapsible snippet list */}
        {hasQuery && hitCount > 0 && expanded && (
          <div className="max-h-56 divide-y divide-line/60 overflow-y-auto border-t border-line">
            {output.orderedHits.map((hit) => (
              <button
                key={hit.pageId}
                type="button"
                onClick={() => onJumpToHit(hit.pageId)}
                className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-cobalt-subtle"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-ink">
                      {hit.groupName}
                    </span>
                    <span className="tabular font-mono text-[11px] text-ink-soft">
                      p. {hit.pageNumberInGroup}
                    </span>
                    {hit.matchType === "fuzzy" && (
                      <span className="rounded-control bg-near-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-near">
                        fuzzy
                      </span>
                    )}
                  </div>
                  {hit.snippet && (
                    <p className="mt-0.5 truncate text-xs text-ink-soft">{hit.snippet}</p>
                  )}
                </div>
                <span className="tabular shrink-0 rounded-control bg-cobalt-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-cobalt">
                  {hit.matchCount}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
