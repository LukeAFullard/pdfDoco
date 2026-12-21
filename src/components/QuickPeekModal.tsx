import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  ScanText,
  Square,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { srcToView, totalRotation, visiblePageSize } from "../pdf/coords";
import { MagicCopyView } from "./MagicCopyView";
import { SmartCropView } from "./SmartCropView";
import { RedactView } from "./RedactView";
import { CleanScanView } from "./CleanScanView";
import { isNativeDialogOpen } from "./useNativeDialog";
import type {
  CleanOptions,
  CleanScanSpec,
  CropInsetsPt,
  DocGroup,
  PageRef,
  SourceFile,
  SrcRect,
  StampSpec,
  ToastTone,
} from "../state/types";

export type StudioMode = "preview" | "magic-copy" | "crop" | "redact" | "clean-scan";

interface QuickPeekModalProps {
  pages: Array<{ page: PageRef; groupId: string; groupName: string; indexInGroup: number }>;
  groups: DocGroup[];
  activeIndex: number;
  mode: StudioMode;
  sources: Record<string, SourceFile>;
  selectedIds: string[];
  highlightRects?: SrcRect[];
  stamps?: StampSpec;
  smallerFile?: boolean;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onChangeMode: (mode: StudioMode) => void;
  onChangeIndex: (idx: number) => void;
  onRotate: (pageId: string, delta: 90 | -90) => void;
  onApplyCrop: (pageIds: string[], visualInsets: CropInsetsPt | undefined) => void;
  onAddRedaction: (pageId: string, rect: SrcRect) => void;
  onAddRedactionsBatch: (items: Array<{ pageId: string; rect: SrcRect }>) => void;
  onUpdateRedaction: (pageId: string, index: number, rect: SrcRect) => void;
  onDeleteRedaction: (pageId: string, index: number) => void;
  onApplyCleanScan: (
    pageIds: string[],
    opts: { preset: CleanScanSpec["preset"]; deskew: boolean; angleByPageId?: Record<string, number>; clear?: boolean }
  ) => void;
  onMakeSearchable?: (pageIds: string[]) => void;
  onEnsureSourcesParsed?: (
    sourceIds: string[]
  ) => Promise<{ sources: Record<string, SourceFile>; failed: Array<{ name: string; error: string }> }>;
  onDelete: (pageId: string) => void;
  onToast: (msg: string, tone?: ToastTone) => void;
  onClose: () => void;
}

export function QuickPeekModal({
  pages,
  groups,
  activeIndex,
  mode,
  sources,
  selectedIds,
  highlightRects,
  stamps,
  smallerFile,
  cleanOnExport,
  onExported,
  onChangeMode,
  onChangeIndex,
  onRotate,
  onApplyCrop,
  onAddRedaction,
  onAddRedactionsBatch,
  onUpdateRedaction,
  onDeleteRedaction,
  onApplyCleanScan,
  onMakeSearchable,
  onEnsureSourcesParsed,
  onDelete,
  onToast,
  onClose,
}: QuickPeekModalProps) {
  const [zoom, setZoom] = useState(1);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const entry = pages[activeIndex];
  const source = entry ? sources[entry.page.sourceId] : undefined;
  const activeGroup = entry ? groups.find((g) => g.id === entry.groupId) : undefined;

  const groupPages = useMemo(() => {
    if (!entry) return [];
    return pages
      .filter((p) => p.groupId === entry.groupId)
      .map((p) => ({ page: p.page, pageNumber: p.indexInGroup + 1 }));
  }, [pages, entry]);

  useEffect(() => {
    if (!onEnsureSourcesParsed || !entry) return;
    const needsParse =
      mode === "magic-copy" ||
      mode === "crop" ||
      mode === "redact" ||
      (mode === "clean-scan" && source?.kind === "pdf" && !source.signals);
    if (!needsParse) return;
    const candidateIds = activeGroup
      ? activeGroup.pages.map((p) => p.sourceId)
      : [entry.page.sourceId];
    const idleIds = [...new Set(candidateIds)].filter((id) => {
      const s = sources[id];
      return s && s.kind === "pdf" && (!s.parseStatus || s.parseStatus === "idle");
    });
    if (idleIds.length > 0) {
      void onEnsureSourcesParsed(idleIds);
    }
  }, [mode, activeGroup, entry, source, sources, onEnsureSourcesParsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isNativeDialogOpen()) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (e.key === "ArrowLeft" && activeIndex > 0) {
        onChangeIndex(activeIndex - 1);
      } else if (e.key === "ArrowRight" && activeIndex < pages.length - 1) {
        onChangeIndex(activeIndex + 1);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (e.key.toLowerCase() === "m") {
        onChangeMode(mode === "magic-copy" ? "preview" : "magic-copy");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIndex, pages.length, mode, onChangeIndex, onChangeMode]);

  useEffect(() => {
    if (mode !== "preview" || !entry || !source || source.kind !== "image" || entry.page.cleanScan) {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([source.bytes.buffer as ArrayBuffer], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [mode, entry, source]);

  useEffect(() => {
    if (mode !== "preview" || !entry || !source) return;
    if (source.kind !== "pdf" && !entry.page.cleanScan) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    renderWorkspacePageToCanvas(entry.page, source, canvas, {
      targetWidth: Math.round(760 * zoom),
      background: "#ffffff",
    }).catch(() => {
      if (!cancelled) {
        // ignore transient render error
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, entry, source, zoom]);

  if (!entry || !source) return null;

  const geom = source.pages[entry.page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, entry.page.rotation);
  const visSize = visiblePageSize(geom.box, entry.page.crop, effRot);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Page Studio"
      className="fixed inset-0 z-50 flex flex-col bg-ink/70 backdrop-blur-[2px]"
      onClick={onClose}
    >
      {/* Top toolbar */}
      <div
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-sheet px-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-ink">{entry.groupName}</span>
          <span className="tabular font-mono text-xs text-ink-soft">
            p. {entry.indexInGroup + 1} · {activeIndex + 1}/{pages.length}
          </span>
        </div>

        {/* Quiet mode switcher */}
        <div className="flex items-center gap-0.5 rounded-control border border-line bg-page p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onChangeMode("preview")}
            aria-pressed={mode === "preview"}
            className={`inline-flex h-7 items-center gap-1 rounded-[3px] px-2.5 font-medium transition-colors ${
              mode === "preview" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Preview</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("magic-copy")}
            aria-pressed={mode === "magic-copy"}
            title="Magic Copy (M)"
            className={`inline-flex h-7 items-center gap-1 rounded-[3px] px-2.5 font-medium transition-colors ${
              mode === "magic-copy"
                ? "bg-sheet text-ink shadow-sm"
                : "text-ink-soft hover:text-ink"
            }`}
          >
            <ScanText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Magic Copy</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("crop")}
            aria-pressed={mode === "crop"}
            className={`inline-flex h-7 items-center gap-1 rounded-[3px] px-2.5 font-medium transition-colors ${
              mode === "crop" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Smart Crop</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("redact")}
            aria-pressed={mode === "redact"}
            className={`inline-flex h-7 items-center gap-1 rounded-[3px] px-2.5 font-medium transition-colors ${
              mode === "redact" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Square className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Redact</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("clean-scan")}
            aria-pressed={mode === "clean-scan"}
            className={`inline-flex h-7 items-center gap-1 rounded-[3px] px-2.5 font-medium transition-colors ${
              mode === "clean-scan" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Clean Scan</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          {mode !== "crop" && mode !== "clean-scan" && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="tabular hidden w-11 text-center font-mono text-xs text-ink md:inline">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
              >
                <Plus className="h-4 w-4" />
              </button>
              <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => onRotate(entry.page.id, -90)}
            title="Rotate left"
            aria-label="Rotate left"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(entry.page.id, 90)}
            title="Rotate right"
            aria-label="Rotate right"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <RotateCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(entry.page.id)}
            title="Delete page"
            aria-label="Delete page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-over-bg hover:text-over"
          >
            <Trash2 className="h-4 w-4" />
          </button>

          <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />

          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close preview"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Mode body */}
      <div
        className="relative flex flex-1 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onChangeIndex(Math.max(0, activeIndex - 1))}
          disabled={activeIndex === 0}
          aria-label="Previous page"
          className="fixed left-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-panel border border-line bg-sheet/95 text-ink shadow-sm hover:border-cobalt hover:text-cobalt disabled:opacity-30"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        {mode === "preview" && (
          <div className="flex flex-1 overflow-auto p-6">
            <div
              className="relative m-auto shrink-0 rounded-panel border border-line bg-white p-1 shadow-lg"
              style={{
                width: `${Math.round(760 * zoom)}px`,
                aspectRatio: `${visSize.width} / ${visSize.height}`,
              }}
            >
              {source.kind === "pdf" || entry.page.cleanScan ? (
                <canvas ref={canvasRef} className="block h-full w-full" />
              ) : imgUrl ? (
                <img
                  src={imgUrl}
                  alt={source.name}
                  style={{ transform: `rotate(${entry.page.rotation}deg)` }}
                  className="block h-full w-full object-contain"
                />
              ) : null}

              {/* Redaction box preview overlays */}
              {entry.page.redactions.map((box, i) => {
                const vr = srcToView(box, geom.box, entry.page.crop, effRot);
                return (
                  <div
                    key={`red-${i}`}
                    className="pointer-events-none absolute bg-black/95"
                    style={{
                      left: `${vr.x * 100}%`,
                      top: `${vr.y * 100}%`,
                      width: `${vr.width * 100}%`,
                      height: `${vr.height * 100}%`,
                    }}
                  />
                );
              })}

              {/* Word-level search highlights projected through srcToView */}
              {highlightRects?.map((r, i) => {
                const vr = srcToView(r, geom.box, entry.page.crop, effRot);
                return (
                  <div
                    key={i}
                    className="pointer-events-none absolute rounded-[2px] border border-near bg-near/30"
                    style={{
                      left: `${vr.x * 100}%`,
                      top: `${vr.y * 100}%`,
                      width: `${vr.width * 100}%`,
                      height: `${vr.height * 100}%`,
                    }}
                  />
                );
              })}

              {/* Live CSS stamp preview overlay */}
              {stamps?.enabled && (() => {
                let text: string | null = null;
                if (stamps.mode === "pageNumbers") {
                  if (!(stamps.skipFirstPage && activeIndex === 0)) {
                    const off = stamps.skipFirstPage && !stamps.countSkipped ? -1 : 0;
                    const n = stamps.startAt + activeIndex + off;
                    const tot = stamps.startAt + Math.max(0, pages.length - 1) + off;
                    text =
                      stamps.format === "n"
                        ? `${n}`
                        : stamps.format === "page-n"
                          ? `Page ${n}`
                          : stamps.format === "n-slash-total"
                            ? `${n} / ${tot}`
                            : `Page ${n} of ${tot}`;
                  }
                } else {
                  const digits = Math.max(1, Math.min(12, Math.round(stamps.batesDigits || 6)));
                  text = `${stamps.batesPrefix}${String(stamps.batesStart + activeIndex).padStart(digits, "0")}${stamps.batesSuffix}`;
                }
                const posClass =
                  stamps.position === "top-left"
                    ? "left-4 top-4"
                    : stamps.position === "top-center"
                      ? "left-1/2 top-4 -translate-x-1/2"
                      : stamps.position === "top-right"
                        ? "right-4 top-4"
                        : stamps.position === "bottom-left"
                          ? "bottom-4 left-4"
                          : stamps.position === "bottom-right"
                            ? "bottom-4 right-4"
                            : "bottom-4 left-1/2 -translate-x-1/2";
                const legend = stamps.mode === "bates" ? stamps.legend.trim() : "";
                return (
                  <>
                    {text && (
                      <div
                        className={`pointer-events-none absolute px-1.5 py-0.5 font-sans text-xs text-black ${
                          stamps.whiteBacking ? "bg-white/95 shadow-sm" : ""
                        } ${posClass}`}
                      >
                        {text}
                      </div>
                    )}
                    {legend && (
                      <div
                        className={`pointer-events-none absolute bottom-4 px-1.5 py-0.5 font-sans text-[11px] text-black ${
                          stamps.whiteBacking ? "bg-white/95 shadow-sm" : ""
                        } ${stamps.position.endsWith("left") ? "right-4" : "left-4"}`}
                      >
                        {legend}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {mode === "magic-copy" && (
          <MagicCopyView page={entry.page} source={source} zoom={zoom} onToast={onToast} />
        )}

        {mode === "crop" && (
          <SmartCropView
            activePage={entry.page}
            groupPages={groupPages}
            selectedIds={selectedIds}
            sources={sources}
            onJumpToPage={(pageId) => {
              const idx = pages.findIndex((p) => p.page.id === pageId);
              if (idx !== -1) onChangeIndex(idx);
            }}
            onApplyCrop={(pageIds, visualInsets) => {
              onApplyCrop(pageIds, visualInsets);
              onToast(
                visualInsets
                  ? `Applied crop to ${pageIds.length} ${pageIds.length === 1 ? "page" : "pages"}`
                  : "Reset crop",
                "success"
              );
              onChangeMode("preview");
            }}
          />
        )}

        {mode === "redact" && activeGroup && (
          <RedactView
            page={entry.page}
            group={activeGroup}
            sources={sources}
            zoom={zoom}
            smallerFile={smallerFile}
            stamps={stamps}
            cleanOnExport={cleanOnExport}
            onExported={onExported}
            onEnsureSourcesParsed={onEnsureSourcesParsed}
            onAddRedaction={onAddRedaction}
            onAddRedactionsBatch={onAddRedactionsBatch}
            onUpdateRedaction={onUpdateRedaction}
            onDeleteRedaction={onDeleteRedaction}
            onJumpToPage={(pageId) => {
              const idx = pages.findIndex((p) => p.page.id === pageId);
              if (idx !== -1) onChangeIndex(idx);
            }}
            onToast={onToast}
          />
        )}

        {mode === "clean-scan" && (
          <CleanScanView
            activePage={entry.page}
            groupPages={groupPages}
            selectedIds={selectedIds}
            sources={sources}
            zoom={zoom}
            onApplyCleanScan={onApplyCleanScan}
            onMakeSearchable={onMakeSearchable}
            onToast={onToast}
          />
        )}

        <button
          type="button"
          onClick={() => onChangeIndex(Math.min(pages.length - 1, activeIndex + 1))}
          disabled={activeIndex >= pages.length - 1}
          aria-label="Next page"
          className={`fixed top-1/2 z-10 ${
            // Clean Scan docks its settings panel on the right; sit just left of it.
            mode === "clean-scan" ? "right-4 lg:right-[19rem]" : "right-4"
          } flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-panel border border-line bg-sheet/95 text-ink shadow-sm hover:border-cobalt hover:text-cobalt disabled:opacity-30`}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
