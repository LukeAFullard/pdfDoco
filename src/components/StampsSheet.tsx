import { useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { ToolSheet } from "./ToolSheet";
import type { DocGroup, SourceFile, StampSpec } from "../state/types";
import {
  defaultStampSpec,
  detectStampOverlaps,
  formatBatesNumber,
} from "../pdf/stamps";

interface StampsSheetProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  currentStamps?: StampSpec;
  onApply: (spec: StampSpec | undefined) => void;
  onClose: () => void;
}

const POSITIONS: Array<StampSpec["position"]> = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

export function StampsSheet({
  groups,
  sources,
  currentStamps,
  onApply,
  onClose,
}: StampsSheetProps) {
  const [draft, setDraft] = useState<StampSpec>(() =>
    currentStamps ? { ...currentStamps } : defaultStampSpec("pageNumbers")
  );

  const totalPages = useMemo(
    () => groups.reduce((n, g) => n + g.pages.length, 0),
    [groups]
  );

  const batesPreview = useMemo(() => {
    const first = formatBatesNumber(draft, 0);
    const last = formatBatesNumber(draft, Math.max(0, totalPages - 1));
    return totalPages > 1 ? `${first} – ${last}` : first;
  }, [draft, totalPages]);

  const overlaps = useMemo(
    () => detectStampOverlaps(groups, sources, { ...draft, enabled: true }),
    [groups, sources, draft]
  );

  const legendMatchesRedaction = useMemo(() => {
    if (draft.mode !== "bates") return false;
    const legend = draft.legend.trim().replace(/\s+/g, " ").toLowerCase();
    if (!legend) return false;
    const touches = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number }
    ) =>
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y;

    for (const g of groups) {
      for (const p of g.pages) {
        if (p.redactions.length === 0) continue;
        if (p.ocrOverlay && !p.ocrStale) {
          for (const line of p.ocrOverlay) {
            if (
              p.redactions.some((r) => touches(line.bbox, r)) &&
              line.text.replace(/\s+/g, " ").toLowerCase().includes(legend)
            ) {
              return true;
            }
          }
        }
        const src = sources[p.sourceId];
        const parsed = src?.liteParsePages.get(p.sourcePageIndex);
        if (parsed && parsed.words.length > 0) {
          for (const r of p.redactions) {
            const phrase = parsed.words
              .filter((w) => touches(w.rect, r))
              .map((w) => w.text)
              .join(" ")
              .replace(/\s+/g, " ")
              .toLowerCase();
            if (phrase.includes(legend)) return true;
          }
        }
      }
    }
    return false;
  }, [draft.mode, draft.legend, groups, sources]);

  const switchMode = (mode: StampSpec["mode"]) => {
    setDraft((prev) => ({
      ...prev,
      mode,
      position: mode === "bates" ? "bottom-right" : "bottom-center",
      fontSizePt: mode === "bates" ? 9 : 10,
      whiteBacking: mode === "bates",
    }));
  };

  return (
    <ToolSheet
      title="Page numbers & Bates"
      subtitle="Stamps appear upright on rotated, cropped, and redacted pages."
      onClose={onClose}
      footer={
        <>
          {currentStamps?.enabled ? (
            <button
              type="button"
              onClick={() => {
                onApply(undefined);
                onClose();
              }}
              className="h-8 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink-soft hover:border-over hover:text-over"
            >
              Turn off
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onApply({ ...draft, enabled: true });
              onClose();
            }}
            className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
          >
            Apply to downloads
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Segmented mode control */}
        <div
          role="group"
          aria-label="Stamp mode"
          className="grid grid-cols-2 gap-1 rounded-control border border-line bg-page p-0.5 text-xs"
        >
          <button
            type="button"
            aria-pressed={draft.mode === "pageNumbers"}
            onClick={() => switchMode("pageNumbers")}
            className={`h-8 rounded-[3px] font-medium transition-colors ${
              draft.mode === "pageNumbers"
                ? "bg-sheet text-ink shadow-sm"
                : "text-ink-soft hover:text-ink"
            }`}
          >
            Page numbers
          </button>
          <button
            type="button"
            aria-pressed={draft.mode === "bates"}
            onClick={() => switchMode("bates")}
            className={`h-8 rounded-[3px] font-medium transition-colors ${
              draft.mode === "bates"
                ? "bg-sheet text-ink shadow-sm"
                : "text-ink-soft hover:text-ink"
            }`}
          >
            Bates numbers
          </button>
        </div>

        {/* 3x2 position dot grid */}
        <div>
          <span className="mb-1.5 block text-[11px] font-medium text-ink-soft">Position</span>
          <div className="mx-auto grid h-24 w-36 grid-cols-3 grid-rows-2 items-center justify-items-center rounded-panel border border-line bg-page p-3">
            {POSITIONS.map((pos) => {
              const active = draft.position === pos;
              return (
                <button
                  key={pos}
                  type="button"
                  aria-label={`Position ${pos.replace("-", " ")}`}
                  aria-pressed={active}
                  onClick={() => setDraft((prev) => ({ ...prev, position: pos }))}
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    active
                      ? "bg-cobalt/15 ring-1 ring-cobalt"
                      : "hover:bg-cobalt-subtle"
                  }`}
                >
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      active ? "bg-cobalt" : "bg-ink-soft/40"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {draft.mode === "pageNumbers" ? (
          <div className="space-y-3">
            <label className="block text-xs">
              <span className="mb-1 block text-[11px] font-medium text-ink-soft">Format</span>
              <select
                value={draft.format}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    format: e.target.value as StampSpec["format"],
                  }))
                }
                className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
              >
                <option value="n">1</option>
                <option value="page-n">Page 1</option>
                <option value="page-n-of-total">Page 1 of {totalPages || 12}</option>
                <option value="n-slash-total">1 / {totalPages || 12}</option>
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[11px] font-medium text-ink-soft">Start at</span>
              <input
                type="number"
                min={1}
                value={draft.startAt}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    startAt: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
                className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={draft.skipFirstPage}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, skipFirstPage: e.target.checked }))
                }
                className="h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
              />
              <span>Don&apos;t number the first page</span>
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-panel border border-line bg-page px-3 py-2 text-xs">
              <span className="block text-[10px] uppercase tracking-wider text-ink-soft">
                Range preview
              </span>
              <span className="font-mono text-ink">{batesPreview}</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs">
                <span className="mb-1 block text-[11px] font-medium text-ink-soft">Prefix</span>
                <input
                  type="text"
                  value={draft.batesPrefix}
                  onChange={(e) => setDraft((prev) => ({ ...prev, batesPrefix: e.target.value }))}
                  placeholder="ACME"
                  className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-[11px] font-medium text-ink-soft">Suffix</span>
                <input
                  type="text"
                  value={draft.batesSuffix}
                  onChange={(e) => setDraft((prev) => ({ ...prev, batesSuffix: e.target.value }))}
                  placeholder=""
                  className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs">
                <span className="mb-1 block text-[11px] font-medium text-ink-soft">
                  Start number
                </span>
                <input
                  type="number"
                  min={1}
                  value={draft.batesStart}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      batesStart: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-[11px] font-medium text-ink-soft">Digits</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={draft.batesDigits}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      batesDigits: Math.max(1, Math.min(12, Number(e.target.value) || 6)),
                    }))
                  }
                  className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="mb-1 block text-[11px] font-medium text-ink-soft">
                Optional legend (opposite bottom corner)
              </span>
              <input
                type="text"
                value={draft.legend}
                onChange={(e) => setDraft((prev) => ({ ...prev, legend: e.target.value }))}
                placeholder="CONFIDENTIAL"
                className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
              />
              {legendMatchesRedaction && (
                <span className="mt-1 flex items-center gap-1 text-[11px] text-near">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>This legend matches redacted text; the redaction check will allow the stamp itself.</span>
                </span>
              )}
            </label>
          </div>
        )}

        <div className="space-y-2 border-t border-line pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={draft.whiteBacking}
              onChange={(e) => setDraft((prev) => ({ ...prev, whiteBacking: e.target.checked }))}
              className="h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
            />
            <span>White background behind stamp</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={draft.setPageLabels}
              onChange={(e) => setDraft((prev) => ({ ...prev, setPageLabels: e.target.checked }))}
              className="h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
            />
            <span>Match viewer page box (/PageLabels)</span>
          </label>
        </div>

        {overlaps.length > 0 && (
          <div className="flex items-start gap-2 rounded-panel border border-near/40 bg-near/10 px-3 py-2 text-[11px] text-near">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Stamp overlaps text on {overlaps.length}{" "}
              {overlaps.length === 1 ? "page" : "pages"} (
              {overlaps
                .slice(0, 5)
                .map((o) => `p.${o.pageNumber}`)
                .join(", ")}
              {overlaps.length > 5 ? "…" : ""}).
            </span>
          </div>
        )}

        {groups.length >= 2 && (
          <p className="text-[11px] leading-snug text-ink-soft">
            {draft.mode === "bates"
              ? "ZIP exports continue Bates numbers across files in group order and include bates-index.csv."
              : "ZIP exports restart page numbers for each file."}
          </p>
        )}
      </div>
    </ToolSheet>
  );
}
