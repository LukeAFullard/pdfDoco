import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  Minus,
  PenTool,
  Plus,
  RotateCcw,
  RotateCw,
  ScanText,
  Square,
  Sparkles,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { srcToView, totalRotation, visiblePageSize } from "../pdf/coords";
import { FillSignView } from "./FillSignView";
import { MagicCopyView } from "./MagicCopyView";
import { SmartCropView } from "./SmartCropView";
import { RedactView } from "./RedactView";
import { CleanScanView } from "./CleanScanView";
import { isNativeDialogOpen } from "./useNativeDialog";
import { usePinchZoom } from "./usePinchZoom";
import { toExactArrayBuffer } from "../util/bytes";
import type { CleanScanExportRaster } from "../pdf/exportPdf";
import type { SavedSignature } from "../state/signatureStore";
import type {
  CleanOptions,
  CleanScanSpec,
  CropInsetsPt,
  DocGroup,
  FillSignItem,
  PageRef,
  SourceFile,
  SrcRect,
  StampSpec,
  ToastTone,
} from "../state/types";

export type StudioMode = "preview" | "fill-sign" | "magic-copy" | "crop" | "redact" | "clean-scan";

const MODES: Array<{ id: StudioMode; label: string; short: string; Icon: LucideIcon; keyHint: string; title: string }> = [
  { id: "preview", label: "Preview", short: "View", Icon: Eye, keyHint: "1", title: "Preview (1)" },
  { id: "fill-sign", label: "Fill & Sign", short: "Sign", Icon: PenTool, keyHint: "2", title: "Fill & Sign (2 or S)" },
  { id: "magic-copy", label: "Magic Copy", short: "Copy", Icon: ScanText, keyHint: "3", title: "Magic Copy (3 or M)" },
  { id: "crop", label: "Smart Crop", short: "Crop", Icon: Crop, keyHint: "4", title: "Smart Crop (4)" },
  { id: "redact", label: "Redact", short: "Redact", Icon: Square, keyHint: "5", title: "Redact (5)" },
  { id: "clean-scan", label: "Clean Scan", short: "Clean", Icon: Sparkles, keyHint: "6", title: "Clean Scan (6)" },
];

/** Page width at zoom 1, in CSS pixels. */
const BASE_WIDTH = 760;
const MAX_ZOOM = 2.5;

/** The zoom at which a page fits the screen's width: 1 on screens wide enough for 760 px. */
function fitWidthZoom(): number {
  if (typeof window === "undefined") return 1;
  const padding = window.innerWidth < 640 ? 24 : 48; // p-3 on phones, p-6 from sm up
  return Math.max(0.3, Math.min(1, (window.innerWidth - padding - 2) / BASE_WIDTH));
}

const clampZoom = (z: number, min: number) => Math.min(MAX_ZOOM, Math.max(min, Number(z.toFixed(3))));

const iconBtn =
  "inline-flex h-9 w-8 items-center justify-center rounded-control text-ink-soft sm:h-8 sm:w-8";

interface QuickPeekModalProps {
  pages: Array<{ page: PageRef; groupId: string; groupName: string; indexInGroup: number }>;
  groups: DocGroup[];
  activeIndex: number;
  mode: StudioMode;
  sources: Record<string, SourceFile>;
  selectedIds: string[];
  signatures: SavedSignature[];
  highlightRects?: SrcRect[];
  stamps?: StampSpec;
  smallerFile?: boolean;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onRenderCleanScan?: (page: PageRef, source: SourceFile) => Promise<CleanScanExportRaster>;
  onChangeMode: (mode: StudioMode) => void;
  onChangeIndex: (idx: number) => void;
  onRotate: (pageId: string, delta: 90 | -90) => void;
  onApplyCrop: (pageIds: string[], visualInsets: CropInsetsPt | undefined) => void;
  onAddRedaction: (pageId: string, rect: SrcRect) => void;
  onAddRedactionsBatch: (items: Array<{ pageId: string; rect: SrcRect }>) => void;
  onUpdateRedaction: (pageId: string, index: number, rect: SrcRect) => void;
  onDeleteRedaction: (pageId: string, index: number) => void;
  onSaveSignature: (sig: SavedSignature, remember: boolean) => void;
  onDeleteSignature: (id: string) => void;
  onAddFillItem: (pageId: string, item: FillSignItem) => void;
  onUpdateFillItem: (
    pageId: string,
    itemId: string,
    patch: Partial<FillSignItem>,
    recordHistory?: boolean
  ) => void;
  onDeleteFillItem: (pageId: string, itemId: string) => void;
  onSetFormValue: (groupId: string, sourceId: string, fieldName: string, value: string | boolean) => void;
  onSetKeepFormFieldsEditable: (groupId: string, keepEditable: boolean) => void;
  onDownloadGroup?: (group: DocGroup, filename: string) => void;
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
  signatures,
  highlightRects,
  stamps,
  smallerFile,
  cleanOnExport,
  onExported,
  onRenderCleanScan,
  onChangeMode,
  onChangeIndex,
  onRotate,
  onApplyCrop,
  onAddRedaction,
  onAddRedactionsBatch,
  onUpdateRedaction,
  onDeleteRedaction,
  onSaveSignature,
  onDeleteSignature,
  onAddFillItem,
  onUpdateFillItem,
  onDeleteFillItem,
  onSetFormValue,
  onSetKeepFormFieldsEditable,
  onDownloadGroup,
  onApplyCleanScan,
  onMakeSearchable,
  onEnsureSourcesParsed,
  onDelete,
  onToast,
  onClose,
}: QuickPeekModalProps) {
  // On phones pages open fitted to the screen's width; zooming out stops there.
  const [fitZoom] = useState(fitWidthZoom);
  const minZoom = Math.min(0.5, fitZoom);
  const [zoom, setZoomRaw] = useState(fitZoom);
  const setZoom = (next: number | ((z: number) => number)) =>
    setZoomRaw((z) => clampZoom(typeof next === "function" ? next(z) : next, minZoom));
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  usePinchZoom(bodyEl, { zoom, minZoom, maxZoom: MAX_ZOOM, onZoom: setZoom });

  const entry = pages[activeIndex];
  const source = entry ? sources[entry.page.sourceId] : undefined;
  const activeGroup = entry ? groups.find((g) => g.id === entry.groupId) : undefined;
  const hasFillSignOverlay = Boolean(
    entry &&
      ((entry.page.fillItems?.length ?? 0) > 0 ||
        (entry.page.formValues && Object.keys(entry.page.formValues).length > 0))
  );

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
        setZoom((z) => z + 0.25);
      } else if (e.key === "-") {
        setZoom((z) => z - 0.25);
      } else if (e.key.toLowerCase() === "m") {
        onChangeMode(mode === "magic-copy" ? "preview" : "magic-copy");
      } else if (e.key.toLowerCase() === "s") {
        onChangeMode(mode === "fill-sign" ? "preview" : "fill-sign");
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const modeIdx = ["1", "2", "3", "4", "5", "6"].indexOf(e.key);
        if (modeIdx >= 0) {
          onChangeMode(MODES[modeIdx].id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIndex, pages.length, mode, onChangeIndex, onChangeMode]);

  useEffect(() => {
    if (
      mode !== "preview" ||
      !entry ||
      !source ||
      source.kind !== "image" ||
      entry.page.cleanScan ||
      hasFillSignOverlay
    ) {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([toExactArrayBuffer(source.bytes)], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [mode, entry, source, hasFillSignOverlay]);

  useEffect(() => {
    if (mode !== "preview" || !entry || !source) return;
    if (source.kind !== "pdf" && !entry.page.cleanScan && !hasFillSignOverlay) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    renderWorkspacePageToCanvas(entry.page, source, canvas, {
      targetWidth: Math.round(BASE_WIDTH * zoom),
      background: "#ffffff",
    }).catch(() => {
      if (!cancelled) {
        // ignore transient render error
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, entry, source, zoom, hasFillSignOverlay]);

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
      {/* Top toolbar: one row from lg up; below that the tool switcher gets a row of its own */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line bg-sheet px-2 py-1.5 sm:px-4 lg:h-12 lg:flex-nowrap lg:py-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          {/* On phones the page arrows live here rather than over the page */}
          <button
            type="button"
            onClick={() => onChangeIndex(Math.max(0, activeIndex - 1))}
            disabled={activeIndex === 0}
            aria-label="Previous page"
            className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink disabled:opacity-30 sm:hidden`}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="hidden truncate text-sm font-semibold text-ink sm:inline">
            {entry.groupName}
          </span>
          <span className="tabular font-mono text-xs text-ink-soft" title={entry.groupName}>
            <span className="hidden sm:inline">p. {entry.indexInGroup + 1} · </span>
            {activeIndex + 1}/{pages.length}
          </span>
          <button
            type="button"
            onClick={() => onChangeIndex(Math.min(pages.length - 1, activeIndex + 1))}
            disabled={activeIndex >= pages.length - 1}
            aria-label="Next page"
            className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink disabled:opacity-30 sm:hidden`}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        {/* Quiet mode switcher */}
        <div className="order-last flex w-full items-center gap-0.5 rounded-control border border-line bg-page p-0.5 text-xs lg:order-none lg:w-auto">
          {MODES.map(({ id, label, short, Icon, keyHint, title }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeMode(id)}
              aria-pressed={mode === id}
              aria-label={label}
              title={title}
              className={`inline-flex h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[3px] px-0.5 text-[10px] font-medium transition-colors sm:h-8 sm:flex-row sm:gap-1 sm:px-2.5 sm:text-xs lg:h-7 lg:flex-none ${
                mode === id ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
              <span className="truncate sm:hidden">{short}</span>
              <span className="hidden sm:inline">{label}</span>
              <kbd className="hidden rounded-[2px] border border-line/80 px-1 font-mono text-[9px] text-ink-soft/80 xl:inline">
                {keyHint}
              </kbd>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1">
          {mode !== "crop" && mode !== "clean-scan" && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => z - 0.25)}
                disabled={zoom <= minZoom}
                aria-label="Zoom out"
                className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink disabled:opacity-40`}
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="tabular hidden w-11 text-center font-mono text-xs text-ink md:inline">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => z + 0.25)}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Zoom in"
                className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink disabled:opacity-40`}
              >
                <Plus className="h-4 w-4" />
              </button>
              <span className="mx-1 hidden h-4 w-px bg-line sm:block" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => onRotate(entry.page.id, -90)}
            title="Rotate left"
            aria-label="Rotate left"
            className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink`}
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onRotate(entry.page.id, 90)}
            title="Rotate right"
            aria-label="Rotate right"
            className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink`}
          >
            <RotateCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(entry.page.id)}
            title="Delete page"
            aria-label="Delete page"
            className={`${iconBtn} hover:bg-over-bg hover:text-over`}
          >
            <Trash2 className="h-4 w-4" />
          </button>

          <span className="mx-1 hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close preview"
            className={`${iconBtn} hover:bg-cobalt-subtle hover:text-ink`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Mode body */}
      <div
        ref={setBodyEl}
        className="relative flex flex-1 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onChangeIndex(Math.max(0, activeIndex - 1))}
          disabled={activeIndex === 0}
          aria-label="Previous page"
          className="fixed left-4 top-1/2 z-10 hidden h-10 w-10 sm:flex -translate-y-1/2 items-center justify-center rounded-panel border border-line bg-sheet/95 text-ink shadow-sm hover:border-cobalt hover:text-cobalt disabled:opacity-30"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        {mode === "preview" && (
          <div data-page-scroller className="flex flex-1 touch-pan-x touch-pan-y overflow-auto p-3 sm:p-6">
            <div
              data-page-frame
              className="relative m-auto shrink-0 rounded-panel border border-line bg-white p-1 shadow-lg"
              style={{
                width: `${Math.round(BASE_WIDTH * zoom)}px`,
                aspectRatio: `${visSize.width} / ${visSize.height}`,
              }}
            >
              {source.kind === "pdf" || entry.page.cleanScan || hasFillSignOverlay ? (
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

        {mode === "fill-sign" && activeGroup && (
          <FillSignView
            page={entry.page}
            group={activeGroup}
            sources={sources}
            zoom={zoom}
            signatures={signatures}
            stamps={stamps}
            smallerFile={smallerFile}
            cleanOnExport={cleanOnExport}
            onExported={onExported}
            onRenderCleanScan={onRenderCleanScan}
            onEnsureSourcesParsed={onEnsureSourcesParsed}
            onSaveSignature={onSaveSignature}
            onDeleteSignature={onDeleteSignature}
            onAddFillItem={onAddFillItem}
            onUpdateFillItem={onUpdateFillItem}
            onDeleteFillItem={onDeleteFillItem}
            onSetFormValue={onSetFormValue}
            onSetKeepFormFieldsEditable={onSetKeepFormFieldsEditable}
            onDownloadGroup={onDownloadGroup}
            onToast={onToast}
          />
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
            onRenderCleanScan={onRenderCleanScan}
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
          } hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-panel sm:flex border border-line bg-sheet/95 text-ink shadow-sm hover:border-cobalt hover:text-cobalt disabled:opacity-30`}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
