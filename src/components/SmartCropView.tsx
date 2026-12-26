import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, RotateCcw, Scissors, ShieldAlert } from "lucide-react";
import { sourceToVisualInsets, totalRotation, visiblePageSize } from "../pdf/coords";
import {
  computeAutoTrimVisualInsets,
  computeGhostUnionBounds,
  evaluateCropCollisions,
  ptToUnit,
  unitToPt,
  type CropUnit,
} from "../pdf/smartCrop";
import { toExactArrayBuffer } from "../util/bytes";
import type { CropInsetsPt, PageRef, SourceFile } from "../state/types";

type CropScope = "this" | "selected" | "group";

type DragHandle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

interface SmartCropViewProps {
  activePage: PageRef;
  groupPages: Array<{ page: PageRef; pageNumber: number }>;
  selectedIds: string[];
  sources: Record<string, SourceFile>;
  onJumpToPage: (pageId: string) => void;
  onApplyCrop: (pageIds: string[], visualInsets: CropInsetsPt | undefined) => void;
}

export function SmartCropView({
  activePage,
  groupPages,
  selectedIds,
  sources,
  onJumpToPage,
  onApplyCrop,
}: SmartCropViewProps) {
  const source = sources[activePage.sourceId];
  const geom = source.pages[activePage.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, activePage.rotation);
  const visSize = visiblePageSize(geom.box, undefined, effRot);

  const selectedInGroup = useMemo(() => {
    const set = new Set(selectedIds);
    return groupPages.filter((gp) => set.has(gp.page.id));
  }, [groupPages, selectedIds]);

  const [scope, setScope] = useState<CropScope>(() =>
    selectedInGroup.length > 1 ? "selected" : "this"
  );
  const [unit, setUnit] = useState<CropUnit>("mm");
  const [symLock, setSymLock] = useState(false);

  const initialVisual: CropInsetsPt = activePage.crop
    ? sourceToVisualInsets(activePage.crop, effRot)
    : { top: 0, right: 0, bottom: 0, left: 0 };

  const [insets, setInsets] = useState<CropInsetsPt>(initialVisual);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startInsets: CropInsetsPt;
    stageW: number;
    stageH: number;
  } | null>(null);

  // Sync numeric box when jumping to a different page
  useEffect(() => {
    const next = activePage.crop
      ? sourceToVisualInsets(activePage.crop, effRot)
      : { top: 0, right: 0, bottom: 0, left: 0 };
    setInsets(next);
  }, [activePage.id, activePage.crop, effRot]);

  const targetEntries = useMemo(() => {
    if (scope === "group") return groupPages;
    if (scope === "selected" && selectedInGroup.length > 0) return selectedInGroup;
    return groupPages.filter((gp) => gp.page.id === activePage.id);
  }, [scope, groupPages, selectedInGroup, activePage.id]);

  // Render the UNCROPPED rotated page (with Clean Scan if applied) so users can drag handles freely
  useEffect(() => {
    if (source.kind !== "pdf" && !activePage.cleanScan) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    import("../pdf/renderPage")
      .then(({ renderWorkspacePageToCanvas }) => {
        if (cancelled) return;
        return renderWorkspacePageToCanvas(
          { ...activePage, crop: undefined },
          source,
          canvas,
          { targetWidth: 680, background: "#ffffff" }
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [source, activePage]);

  useEffect(() => {
    if (source.kind !== "image" || activePage.cleanScan) {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([toExactArrayBuffer(source.bytes)], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [source, activePage.cleanScan]);

  const collisions = useMemo(
    () => evaluateCropCollisions(insets, targetEntries, activePage.id, sources),
    [insets, targetEntries, activePage.id, sources]
  );

  const ghostBounds = useMemo(() => {
    if (targetEntries.length <= 1) return undefined;
    return computeGhostUnionBounds(
      targetEntries.map((e) => e.page),
      sources
    );
  }, [targetEntries, sources]);

  const clampInsets = (next: CropInsetsPt): CropInsetsPt => {
    const minRem = 36;
    let { top, right, bottom, left } = next;
    top = Math.max(0, Math.min(visSize.height - minRem, top));
    bottom = Math.max(0, Math.min(visSize.height - minRem, bottom));
    left = Math.max(0, Math.min(visSize.width - minRem, left));
    right = Math.max(0, Math.min(visSize.width - minRem, right));
    if (left + right > visSize.width - minRem) {
      const over = left + right - (visSize.width - minRem);
      left = Math.max(0, left - over / 2);
      right = Math.max(0, right - over / 2);
    }
    if (top + bottom > visSize.height - minRem) {
      const over = top + bottom - (visSize.height - minRem);
      top = Math.max(0, top - over / 2);
      bottom = Math.max(0, bottom - over / 2);
    }
    return {
      top: Math.round(top * 10) / 10,
      right: Math.round(right * 10) / 10,
      bottom: Math.round(bottom * 10) / 10,
      left: Math.round(left * 10) / 10,
    };
  };

  const beginDrag = (handle: DragHandle) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const pointerId = e.pointerId;
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startInsets: { ...insets },
      stageW: Math.max(1, rect.width),
      stageH: Math.max(1, rect.height),
    };

    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d || ev.pointerId !== pointerId) return; // ignore a second finger
      const dxPt = ((ev.clientX - d.startX) / d.stageW) * visSize.width;
      const dyPt = ((ev.clientY - d.startY) / d.stageH) * visSize.height;
      const s = d.startInsets;
      let { top, right, bottom, left } = s;

      if (d.handle === "move") {
        const w = visSize.width - s.left - s.right;
        const h = visSize.height - s.top - s.bottom;
        left = Math.max(0, Math.min(visSize.width - w, s.left + dxPt));
        right = visSize.width - w - left;
        top = Math.max(0, Math.min(visSize.height - h, s.top + dyPt));
        bottom = visSize.height - h - top;
      } else {
        if (d.handle.includes("w")) {
          left = s.left + dxPt;
          if (symLock) right = s.right + dxPt;
        }
        if (d.handle.includes("e")) {
          right = s.right - dxPt;
          if (symLock) left = s.left - dxPt;
        }
        if (d.handle.includes("n")) {
          top = s.top + dyPt;
          if (symLock) bottom = s.bottom + dyPt;
        }
        if (d.handle.includes("s")) {
          bottom = s.bottom - dyPt;
          if (symLock) top = s.top - dyPt;
        }
      }
      setInsets(clampInsets({ top, right, bottom, left }));
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const updateEdgeInput = (edge: keyof CropInsetsPt, rawVal: string) => {
    const num = Number.parseFloat(rawVal);
    if (!Number.isFinite(num) || num < 0) return;
    const pt = unitToPt(num, unit);
    const next = { ...insets, [edge]: pt };
    if (symLock) {
      if (edge === "left") next.right = pt;
      if (edge === "right") next.left = pt;
      if (edge === "top") next.bottom = pt;
      if (edge === "bottom") next.top = pt;
    }
    setInsets(clampInsets(next));
  };

  const cropPct = {
    left: (insets.left / visSize.width) * 100,
    top: (insets.top / visSize.height) * 100,
    right: (insets.right / visSize.width) * 100,
    bottom: (insets.bottom / visSize.height) * 100,
  };

  const handleAutoTrim = () => {
    const trimmed = computeAutoTrimVisualInsets(
      targetEntries.map((e) => e.page),
      sources,
      12
    );
    setInsets(clampInsets(trimmed));
  };

  const handleApply = () => {
    const allZero =
      insets.top === 0 && insets.right === 0 && insets.bottom === 0 && insets.left === 0;
    onApplyCrop(
      targetEntries.map((e) => e.page.id),
      allZero ? undefined : insets
    );
  };

  const hasParseData = targetEntries.some((e) =>
    sources[e.page.sourceId]?.liteParsePages.has(e.page.sourcePageIndex)
  );

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-auto p-4 lg:flex-row lg:items-start lg:justify-center">
      {/* Page crop stage */}
      <div className="flex flex-col items-center gap-3">
        <div
          ref={stageRef}
          className="relative select-none overflow-hidden rounded-panel border border-line bg-white shadow-lg"
          style={{
            // Fit the whole page (and every handle) on screen: limited by width and height.
            width: `min(680px, 85vw, calc((100vh - 9rem) * ${(visSize.width / Math.max(1, visSize.height)).toFixed(4)}))`,
            aspectRatio: `${visSize.width} / ${visSize.height}`,
          }}
        >
          {source.kind === "pdf" || activePage.cleanScan ? (
            <canvas ref={canvasRef} className="block h-full w-full" />
          ) : imgUrl ? (
            <img
              src={imgUrl}
              alt={source.name}
              draggable={false}
              style={{ transform: `rotate(${activePage.rotation}deg)` }}
              className="block h-full w-full object-contain"
            />
          ) : null}

          {/* Ghost union bounds when cropping multiple pages */}
          {ghostBounds && (
            <div
              className="pointer-events-none absolute border border-dashed border-cobalt/55"
              style={{
                left: `${ghostBounds.x * 100}%`,
                top: `${ghostBounds.y * 100}%`,
                width: `${ghostBounds.width * 100}%`,
                height: `${ghostBounds.height * 100}%`,
              }}
              title="Combined content extent across all target pages"
            />
          )}

          {/* Amber collision boxes (clipped headers/footers) */}
          {collisions.amberBoxes.map((b, i) => (
            <div
              key={`a-${i}`}
              className="pointer-events-none absolute border border-near bg-near-bg/60"
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.width * 100}%`,
                height: `${b.height * 100}%`,
              }}
            />
          ))}

          {/* Red collision boxes (clipped body text / figures) */}
          {collisions.redBoxes.map((b, i) => (
            <div
              key={`r-${i}`}
              className="pointer-events-none absolute border border-over bg-over-bg/60"
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.width * 100}%`,
                height: `${b.height * 100}%`,
              }}
            />
          ))}

          {/* Dimmed masks outside crop rectangle */}
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-ink/35" style={{ height: `${cropPct.top}%` }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-ink/35" style={{ height: `${cropPct.bottom}%` }} />
          <div
            className="pointer-events-none absolute bg-ink/35"
            style={{ top: `${cropPct.top}%`, bottom: `${cropPct.bottom}%`, left: 0, width: `${cropPct.left}%` }}
          />
          <div
            className="pointer-events-none absolute bg-ink/35"
            style={{ top: `${cropPct.top}%`, bottom: `${cropPct.bottom}%`, right: 0, width: `${cropPct.right}%` }}
          />

          {/* Interactive crop frame & 8 handles */}
          <div
            onPointerDown={beginDrag("move")}
            className="absolute cursor-move touch-none border-2 border-cobalt"
            style={{
              left: `${cropPct.left}%`,
              top: `${cropPct.top}%`,
              right: `${cropPct.right}%`,
              bottom: `${cropPct.bottom}%`,
            }}
          >
            {(
              [
                ["nw", "-left-1.5 coarse:-left-2.5 -top-1.5 coarse:-top-2.5 cursor-nwse-resize"],
                ["ne", "-right-1.5 coarse:-right-2.5 -top-1.5 coarse:-top-2.5 cursor-nesw-resize"],
                ["sw", "-bottom-1.5 coarse:-bottom-2.5 -left-1.5 coarse:-left-2.5 cursor-nesw-resize"],
                ["se", "-bottom-1.5 coarse:-bottom-2.5 -right-1.5 coarse:-right-2.5 cursor-nwse-resize"],
                ["n", "-top-1.5 coarse:-top-2.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
                ["s", "-bottom-1.5 coarse:-bottom-2.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
                ["w", "-left-1.5 coarse:-left-2.5 top-1/2 -translate-y-1/2 cursor-ew-resize"],
                ["e", "-right-1.5 coarse:-right-2.5 top-1/2 -translate-y-1/2 cursor-ew-resize"],
              ] as Array<[DragHandle, string]>
            ).map(([h, cls]) => (
              <div
                key={h}
                onPointerDown={beginDrag(h)}
                className={`absolute h-3 w-3 touch-none rounded-[2px] border border-white bg-cobalt shadow-sm after:absolute after:-inset-1.5 after:content-[''] coarse:h-5 coarse:w-5 coarse:after:-inset-3 ${cls}`}
              />
            ))}
          </div>
        </div>

        {/* Clickable collision status pill */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          {!hasParseData ? (
            <span className="rounded-control border border-line bg-sheet px-3 py-1 text-ink-soft">
              Analyzing text layout for crop warnings…
            </span>
          ) : collisions.affectedBodyPages.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-over/40 bg-sheet px-3 py-1 text-over font-medium shadow-sm">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>
                Clips {collisions.totalTextClips > 0 ? "text" : ""}
                {collisions.totalTextClips > 0 && collisions.totalImageClips > 0 ? " & " : ""}
                {collisions.totalImageClips > 0 ? `${collisions.totalImageClips} image` : ""} on{" "}
                {collisions.affectedBodyPages.length}{" "}
                {collisions.affectedBodyPages.length === 1 ? "page" : "pages"}:
              </span>
              {collisions.affectedBodyPages.slice(0, 6).map((ap) => (
                <button
                  key={ap.pageId}
                  type="button"
                  onClick={() => onJumpToPage(ap.pageId)}
                  className="tabular rounded-[3px] border border-over/40 bg-sheet px-1.5 font-mono text-[11px] font-semibold hover:bg-over hover:text-white"
                >
                  p.{ap.pageNumber}
                </button>
              ))}
            </div>
          ) : collisions.affectedHeaderPages.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-near/40 bg-sheet px-3 py-1 text-near font-medium shadow-sm">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Clips header/footer ({collisions.affectedHeaderPages.length}{" "}
                {collisions.affectedHeaderPages.length === 1 ? "page" : "pages"})
              </span>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-control border border-fits/40 bg-sheet px-3 py-1 text-fits font-medium shadow-sm">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Safe — nothing clipped
            </span>
          )}
        </div>
      </div>

      {/* Compact side control panel */}
      <aside className="w-full shrink-0 space-y-4 rounded-panel border border-line bg-sheet p-4 lg:w-72">
        <div>
          <label className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft">
            Apply to
          </label>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-control border border-line bg-page p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScope("this")}
              className={`rounded-[3px] px-2 py-1 font-medium transition-colors ${
                scope === "this" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              This page
            </button>
            <button
              type="button"
              disabled={selectedInGroup.length === 0}
              onClick={() => setScope("selected")}
              className={`rounded-[3px] px-2 py-1 font-medium transition-colors disabled:opacity-40 ${
                scope === "selected" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              Sel ({selectedInGroup.length})
            </button>
            <button
              type="button"
              onClick={() => setScope("group")}
              className={`rounded-[3px] px-2 py-1 font-medium transition-colors ${
                scope === "group" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              Whole doc
            </button>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft">
              Margins trimmed
            </label>
            <div className="flex items-center gap-0.5 rounded-control border border-line bg-page p-0.5 font-mono text-[10px]">
              {(["mm", "in", "pt"] as CropUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnit(u)}
                  className={`rounded-[2px] px-1.5 py-0.5 ${
                    unit === u ? "bg-sheet font-semibold text-ink shadow-sm" : "text-ink-soft"
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["top", "right", "bottom", "left"] as Array<keyof CropInsetsPt>).map((edge) => (
              <label key={edge} className="block">
                <span className="text-[11px] capitalize text-ink-soft">{edge}</span>
                <input
                  type="number"
                  min={0}
                  step={unit === "in" ? 0.05 : 1}
                  value={Number(ptToUnit(insets[edge], unit).toFixed(unit === "in" ? 2 : 1))}
                  onChange={(e) => updateEdgeInput(edge, e.target.value)}
                  className="tabular mt-0.5 h-8 w-full rounded-control border border-line bg-page px-2 font-mono text-xs text-ink outline-none focus:border-cobalt"
                />
              </label>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSymLock((v) => !v)}
          className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-control border text-xs font-medium transition-colors ${
            symLock
              ? "border-cobalt bg-cobalt-subtle text-cobalt"
              : "border-line text-ink-soft hover:text-ink"
          }`}
        >
          <Lock className="h-3.5 w-3.5" />
          Symmetry lock {symLock ? "ON" : "OFF"}
        </button>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleAutoTrim}
            disabled={!hasParseData}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-control border border-line text-xs font-medium text-ink transition-colors hover:border-cobalt hover:text-cobalt disabled:opacity-40"
          >
            <Scissors className="h-3.5 w-3.5" />
            Auto-trim
          </button>
          <button
            type="button"
            onClick={() => setInsets({ top: 0, right: 0, bottom: 0, left: 0 })}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-control border border-line px-2.5 text-xs font-medium text-ink-soft hover:text-ink"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>

        <button
          type="button"
          onClick={handleApply}
          className="h-9 w-full rounded-control bg-cobalt text-xs font-semibold text-white transition-colors hover:bg-cobalt-hover dark:text-[#0F141A]"
        >
          Apply crop ({targetEntries.length}{" "}
          {targetEntries.length === 1 ? "page" : "pages"})
        </button>

        <p className="text-[11px] leading-snug text-ink-soft">
          Cropping hides margins visually (`CropBox`). It does not redact or remove hidden data
          from the PDF bytes.
        </p>
      </aside>
    </div>
  );
}
