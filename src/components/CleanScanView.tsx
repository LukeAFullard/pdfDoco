import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { totalRotation, visiblePageSize } from "../pdf/coords";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { runCleanScanAsync } from "../pdf/cleanScanCache";
import type { CleanScanSpec, PageRef, SourceFile, ToastTone } from "../state/types";

type ScopeMode = "page" | "selected" | "doc";

interface CleanScanViewProps {
  activePage: PageRef;
  groupPages: Array<{ page: PageRef; pageNumber: number }>;
  selectedIds: string[];
  sources: Record<string, SourceFile>;
  zoom: number;
  onApplyCleanScan: (
    pageIds: string[],
    opts: { preset: CleanScanSpec["preset"]; deskew: boolean; angleByPageId?: Record<string, number>; clear?: boolean }
  ) => void;
  onMakeSearchable?: (pageIds: string[]) => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}

function isScanPage(page: PageRef, sources: Record<string, SourceFile>): boolean {
  const src = sources[page.sourceId];
  if (!src) return false;
  if (src.kind === "image") return true;
  return Boolean(src.signals?.[page.sourcePageIndex]?.fullPageImage);
}

const PRESET_OPTIONS: Array<{ id: CleanScanSpec["preset"]; label: string; hint: string }> = [
  { id: "auto", label: "Auto Clean", hint: "Straightens & whitens shadows, keeps color ink" },
  { id: "bw", label: "Crisp B&W", hint: "High-contrast black & white, smallest file size" },
  { id: "color", label: "Color Enhanced", hint: "Lifts uneven lighting with full color" },
];

export function CleanScanView({
  activePage,
  groupPages,
  selectedIds,
  sources,
  zoom,
  onApplyCleanScan,
  onMakeSearchable,
  onToast,
}: CleanScanViewProps) {
  const source = sources[activePage.sourceId];
  const initialPreset = activePage.cleanScan?.preset ?? "auto";
  const initialDeskew = activePage.cleanScan?.deskew ?? true;

  const [scope, setScope] = useState<ScopeMode>(() => (selectedIds.length > 1 ? "selected" : "page"));
  const [preset, setPreset] = useState<CleanScanSpec["preset"]>(initialPreset);
  const [deskew, setDeskew] = useState<boolean>(initialDeskew);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [detectedAngle, setDetectedAngle] = useState<number>(activePage.cleanScan?.angleDeg ?? 0);
  const [isProcessing, setIsProcessing] = useState(false);

  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const afterCanvasRef = useRef<HTMLCanvasElement>(null);

  const geom = source.pages[activePage.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, activePage.rotation);
  const vis = visiblePageSize(geom.box, activePage.crop, effRot);
  const displayWidth = Math.round(720 * zoom);

  const targetPages = useMemo(() => {
    let candidates: PageRef[] = [];
    if (scope === "page") candidates = [activePage];
    else if (scope === "selected") {
      const sel = new Set(selectedIds);
      candidates = groupPages.map((g) => g.page).filter((p) => sel.has(p.id));
    } else {
      candidates = groupPages.map((g) => g.page);
    }
    const scans = candidates.filter((p) => isScanPage(p, sources));
    return {
      scans,
      skippedDigital: candidates.length - scans.length,
    };
  }, [scope, activePage, selectedIds, groupPages, sources]);

  const activeIsScan = isScanPage(activePage, sources);
  const sig = source.signals?.[activePage.sourcePageIndex];
  const needsSearchableHint = activeIsScan && (sig?.textLength ?? 0) === 0 && !activePage.ocrOverlay;

  // Render Before (raw) and After (live cleaned preview) canvases
  useEffect(() => {
    let cancelled = false;
    const before = beforeCanvasRef.current;
    const after = afterCanvasRef.current;
    if (!before || !after) return;

    setIsProcessing(true);
    void (async () => {
      try {
        await renderWorkspacePageToCanvas(activePage, source, before, {
          targetWidth: displayWidth,
          background: "#ffffff",
          ignoreCleanScan: true,
        });
        if (cancelled) return;

        const bCtx = before.getContext("2d");
        if (!bCtx) return;
        const imgData = bCtx.getImageData(0, 0, before.width, before.height);
        const cleaned = await runCleanScanAsync(imgData.data, before.width, before.height, {
          preset,
          deskew,
        });
        if (cancelled) return;

        after.width = cleaned.width;
        after.height = cleaned.height;
        after.getContext("2d")?.putImageData(
          new ImageData(new Uint8ClampedArray(cleaned.data), cleaned.width, cleaned.height),
          0,
          0
        );
        setDetectedAngle(cleaned.angleDeg);
      } catch {
        // Superseded by a newer render, or the page changed; the newer run draws.
      } finally {
        if (!cancelled) setIsProcessing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePage, source, displayWidth, preset, deskew]);

  const handleApply = () => {
    const ids = targetPages.scans.map((p) => p.id);
    if (ids.length === 0) {
      onToast("No scanned or image pages in this scope.", "warning");
      return;
    }
    onApplyCleanScan(ids, {
      preset,
      deskew,
      angleByPageId: { [activePage.id]: detectedAngle },
    });
    onToast(
      `Applied Clean Scan (${PRESET_OPTIONS.find((o) => o.id === preset)?.label}) to ${ids.length} ${
        ids.length === 1 ? "scan" : "scans"
      }`,
      "success"
    );
  };

  const handleReset = () => {
    const ids = targetPages.scans.map((p) => p.id);
    if (ids.length === 0) return;
    onApplyCleanScan(ids, { preset, deskew, clear: true });
    onToast(`Reset Clean Scan on ${ids.length} ${ids.length === 1 ? "page" : "pages"}`, "info");
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Main interactive before/after split preview */}
      <div className="flex flex-1 flex-col items-center overflow-auto p-3 sm:p-6">
        <div
          className="relative mt-auto shrink-0 overflow-hidden rounded-panel border border-line bg-white shadow-lg"
          style={{
            // Fit the whole page on screen, leaving room for the split slider below it.
            width: `min(${displayWidth}px, 100%, calc((100vh - 11rem) * ${(vis.width / Math.max(1, vis.height)).toFixed(4)}))`,
            aspectRatio: `${vis.width} / ${vis.height}`,
          }}
        >
          {/* After (cleaned) layer underneath */}
          <canvas ref={afterCanvasRef} className="block h-full w-full" />

          {/* Before (original) clipped layer on left side of slider */}
          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
          >
            <canvas ref={beforeCanvasRef} className="block h-full w-full" />
          </div>

          {/* Crisp split line */}
          <div
            className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-cobalt shadow"
            style={{ left: `${splitPct}%` }}
          />

          <span className="pointer-events-none absolute left-2 top-2 rounded-control bg-ink/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
            Original
          </span>
          <span className="pointer-events-none absolute right-2 top-2 rounded-control bg-cobalt px-1.5 py-0.5 text-[10px] font-medium text-white dark:text-[#0F141A]">
            {isProcessing ? "Cleaning..." : "Cleaned"}
          </span>
        </div>

        {/* Accessible native range slider for split comparison */}
        <div className="mb-auto mt-4 flex w-full max-w-md items-center gap-3 rounded-full border border-line bg-sheet px-4 py-1.5 shadow-sm">
          <label htmlFor="clean-scan-split" className="shrink-0 text-xs font-medium text-ink-soft">
            Compare
          </label>
          <input
            id="clean-scan-split"
            type="range"
            min={0}
            max={100}
            value={splitPct}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            aria-label="Compare original and cleaned scan"
            aria-valuetext={`${splitPct}% original, ${100 - splitPct}% cleaned`}
            className="w-full cursor-pointer"
          />
          <span className="tabular w-9 text-right font-mono text-xs text-ink-soft">
            {splitPct}%
          </span>
        </div>
      </div>

      {/* Compact right control rail */}
      <aside className="flex w-full shrink-0 flex-col gap-4 border-t border-line bg-sheet p-4 lg:w-72 lg:border-l lg:border-t-0">
        <div>
          <p className="text-xs font-semibold text-ink">Scope</p>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-control border border-line bg-page p-0.5 text-[11px]">
            {(
              [
                ["page", "This page"],
                ["selected", `Selected (${selectedIds.length})`],
                ["doc", "Whole doc"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                disabled={id === "selected" && selectedIds.length === 0}
                onClick={() => setScope(id)}
                className={`h-7 rounded-[3px] font-medium transition-colors disabled:opacity-40 ${
                  scope === id ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-soft">
            {targetPages.scans.length} scanned {targetPages.scans.length === 1 ? "page" : "pages"}
            {targetPages.skippedDigital > 0 &&
              ` · ${targetPages.skippedDigital} digital ${
                targetPages.skippedDigital === 1 ? "page" : "pages"
              } kept untouched`}
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold text-ink">Preset</p>
          <div className="mt-1.5 space-y-1.5">
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreset(opt.id)}
                className={`w-full rounded-control border px-3 py-2 text-left transition-colors ${
                  preset === opt.id
                    ? "border-cobalt bg-cobalt-subtle"
                    : "border-line bg-sheet hover:border-cobalt/50"
                }`}
              >
                <div className="text-xs font-semibold text-ink">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-ink-soft">{opt.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-control border border-line bg-page px-3 py-2">
          <div>
            <p className="text-xs font-medium text-ink">Auto-straighten</p>
            <p className="tabular font-mono text-[10px] text-ink-soft">
              {deskew
                ? Math.abs(detectedAngle) >= 0.25
                  ? `Straightened ${detectedAngle > 0 ? "+" : ""}${detectedAngle.toFixed(1)}°`
                  : "Already straight"
                : "Off"}
            </p>
          </div>
          <input
            type="checkbox"
            checked={deskew}
            onChange={(e) => setDeskew(e.target.checked)}
            aria-label="Auto-straighten skewed scans"
            className="h-4 w-4 cursor-pointer"
          />
        </div>

        {activePage.ocrStale && (
          <div className="space-y-2 rounded-control border border-near/30 bg-near-bg px-3 py-2 text-[11px] text-near">
            <p>Clean Scan changed after OCR — re-run OCR to refresh searchable text boxes.</p>
            {onMakeSearchable && (
              <button
                type="button"
                onClick={() => onMakeSearchable([activePage.id])}
                className="rounded-control border border-near/50 bg-sheet px-2.5 py-1 text-[11px] font-medium text-near hover:bg-near/10"
              >
                Re-run OCR
              </button>
            )}
          </div>
        )}

        {needsSearchableHint && (
          <div className="space-y-2 rounded-control border border-line bg-page px-3 py-2 text-[11px] text-ink-soft">
            <p>
              <span className="font-medium text-ink">Tip:</span> After cleaning, local OCR reads
              straightened, high-contrast scans more accurately.
            </p>
            {onMakeSearchable && targetPages.scans.length > 0 && (
              <button
                type="button"
                onClick={() => onMakeSearchable(targetPages.scans.map((p) => p.id))}
                className="rounded-control border border-cobalt/50 bg-sheet px-2.5 py-1 text-[11px] font-medium text-cobalt hover:bg-cobalt-subtle"
              >
                Make searchable now
              </button>
            )}
          </div>
        )}

        <div className="mt-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleApply}
            disabled={targetPages.scans.length === 0}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover disabled:opacity-40 dark:text-[#0F141A]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Apply Clean Scan
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={!activePage.cleanScan && targetPages.scans.every((p) => !p.cleanScan)}
            title="Reset Clean Scan"
            aria-label="Reset Clean Scan"
            className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line text-ink-soft hover:border-cobalt hover:text-ink disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </aside>
    </div>
  );
}
