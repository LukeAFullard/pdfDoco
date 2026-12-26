import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, ShieldAlert, Trash2 } from "lucide-react";
import { srcToView, totalRotation, viewToSrc, visiblePageSize } from "../pdf/coords";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import {
  exportGroupWithRedactions,
  findBoxesForElsewhereMatches,
  findRepeatMatchesForBox,
  type LeakCheck,
} from "../pdf/exportRedacted";
import { loadUnicodeFontBytes } from "../pdf/unicodeFont";
import { triggerDownload, type CleanScanExportRaster } from "../pdf/exportPdf";
import {
  DrawMoveToggle,
  touchPointerCount,
  useSecondTouchCancels,
  useTouchScreen,
} from "./TouchControls";
import type {
  CleanOptions,
  DocGroup,
  PageRef,
  SourceFile,
  SrcRect,
  StampSpec,
  ToastTone,
} from "../state/types";

interface RedactViewProps {
  page: PageRef;
  group: DocGroup;
  sources: Record<string, SourceFile>;
  zoom: number;
  smallerFile?: boolean;
  stamps?: StampSpec;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onRenderCleanScan?: (page: PageRef, source: SourceFile) => Promise<CleanScanExportRaster>;
  onEnsureSourcesParsed?: (
    sourceIds: string[]
  ) => Promise<{ sources: Record<string, SourceFile>; failed: Array<{ name: string; error: string }> }>;
  onAddRedaction: (pageId: string, rect: SrcRect) => void;
  onAddRedactionsBatch: (items: Array<{ pageId: string; rect: SrcRect }>) => void;
  onUpdateRedaction: (pageId: string, index: number, rect: SrcRect) => void;
  onDeleteRedaction: (pageId: string, index: number) => void;
  onJumpToPage: (pageId: string) => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}

export function RedactView({
  page,
  group,
  sources,
  zoom,
  smallerFile,
  stamps,
  cleanOnExport,
  onExported,
  onRenderCleanScan,
  onEnsureSourcesParsed,
  onAddRedaction,
  onAddRedactionsBatch,
  onUpdateRedaction,
  onDeleteRedaction,
  onJumpToPage,
  onToast,
}: RedactViewProps) {
  const source = sources[page.sourceId];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const [selectedBoxIdx, setSelectedBoxIdx] = useState<number | null>(null);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRect, setDraftRect] = useState<SrcRect | null>(null);
  const [moveState, setMoveState] = useState<{
    index: number;
    offsetX: number;
    offsetY: number;
    orig: SrcRect;
  } | null>(null);
  const [resizeState, setResizeState] = useState<{
    index: number;
    orig: SrcRect;
  } | null>(null);
  // Touch: one finger draws (or moves the page, in Move); two fingers move and zoom.
  const touchScreen = useTouchScreen();
  const [panMode, setPanMode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [leakCheck, setLeakCheck] = useState<LeakCheck | null>(null);
  const [pendingExport, setPendingExport] = useState<{ bytes: Uint8Array; filename: string } | null>(
    null
  );

  const geom = source.pages[page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effRot);
  const displayWidth = Math.round(760 * zoom);

  useEffect(() => {
    setSelectedBoxIdx(null);
  }, [page.id]);

  useEffect(() => {
    if (!canvasRef.current) return;
    renderWorkspacePageToCanvas(page, source, canvasRef.current, {
      targetWidth: displayWidth,
      background: "#ffffff",
      burnRedactions: false,
    }).catch(() => {});
  }, [page, source, displayWidth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "Delete" || e.key === "Backspace") && selectedBoxIdx !== null) {
        const target = e.target as HTMLElement | null;
        if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
        e.preventDefault();
        e.stopPropagation();
        onDeleteRedaction(page.id, selectedBoxIdx);
        setSelectedBoxIdx(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selectedBoxIdx, page.id, onDeleteRedaction]);

  const activeBox = selectedBoxIdx !== null ? page.redactions[selectedBoxIdx] : page.redactions[page.redactions.length - 1];
  const repeatInfo = useMemo(() => {
    if (!activeBox) return null;
    return findRepeatMatchesForBox(activeBox, page, group, sources);
  }, [activeBox, page, group, sources]);

  const totalRedactionBoxes = useMemo(
    () => group.pages.reduce((sum, p) => sum + p.redactions.length, 0),
    [group.pages]
  );

  /** Drops a box being drawn, and puts one being moved or resized back where it was. */
  const cancelInteraction = () => {
    if (moveState) {
      onUpdateRedaction(page.id, moveState.index, viewToSrc(moveState.orig, geom.box, page.crop, effRot));
    }
    if (resizeState) {
      onUpdateRedaction(page.id, resizeState.index, viewToSrc(resizeState.orig, geom.box, page.crop, effRot));
    }
    setDrawStart(null);
    setDraftRect(null);
    setMoveState(null);
    setResizeState(null);
  };
  useSecondTouchCancels(drawStart !== null || moveState !== null || resizeState !== null, cancelInteraction);

  const toNorm = (e: React.PointerEvent) => {
    const el = overlayRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))),
    };
  };

  const handleExportRedacted = async () => {
    if (totalRedactionBoxes === 0) return;
    setIsExporting(true);
    setLeakCheck(null);
    setPendingExport(null);
    try {
      let latestSources = sources;
      if (onEnsureSourcesParsed) {
        const ids = [...new Set(group.pages.map((p) => p.sourceId))];
        const parsed = await onEnsureSourcesParsed(ids);
        latestSources = parsed.sources;
        for (const f of parsed.failed) {
          onToast(
            `Text extraction failed for ${f.name} — redacted text cannot be verified automatically.`,
            "warning"
          );
        }
      }
      const hasCleanScans = group.pages.some((p) => Boolean(p.cleanScan));
      const fontBytes = await loadUnicodeFontBytes();
      const res = await exportGroupWithRedactions(
        group,
        latestSources,
        fontBytes,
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
        hasCleanScans ? onRenderCleanScan : undefined,
        undefined,
        {
          stamps,
          clean: cleanOnExport,
          smallerFile,
        }
      );
      setLeakCheck(res.check);
      const outName = `${group.name}-redacted.pdf`;
      if (res.check.status === "elsewhere") {
        // Hold download until the user chooses "Redact these too" or "Download anyway"
        setPendingExport({ bytes: res.bytes, filename: outName });
        onToast("Matching text still appears unredacted on other pages — download paused.", "warning");
      } else if (res.check.status === "verified") {
        triggerDownload(res.bytes, outName, "application/pdf");
        onExported?.();
        onToast(`Verified: no redacted text found in ${outName}`, "success");
      } else {
        triggerDownload(res.bytes, outName, "application/pdf");
        onExported?.();
        onToast(
          `Exported ${outName} — nothing to verify (no readable text under boxes).`,
          "info"
        );
      }
    } catch (err: unknown) {
      onToast((err as Error)?.message || "Redaction export blocked", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const handleRedactElsewhereMatches = () => {
    if (!leakCheck || leakCheck.status !== "elsewhere") return;
    const additions = findBoxesForElsewhereMatches(leakCheck.matches, group, sources);
    if (additions.length > 0) {
      onAddRedactionsBatch(additions);
      setLeakCheck(null);
      setPendingExport(null);
      onToast(`Added ${additions.length} redaction boxes on other pages`, "success");
    } else {
      onToast(
        "Could not locate matching boxes automatically — open each page to cover them manually.",
        "warning"
      );
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Contextual redaction bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sheet/95 px-3 py-2 text-xs sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-soft">
            {touchScreen && panMode
              ? "One finger moves the page. Switch to Draw to add boxes."
              : touchScreen
                ? "Drag over text, images, or signatures to burn them out on export. Two fingers move and zoom."
                : "Drag boxes over text, images, or signatures to burn them out permanently on export."}
          </span>

          {repeatInfo && repeatInfo.canSearch && repeatInfo.matches.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onAddRedactionsBatch(
                  repeatInfo.matches.map((m) => ({ pageId: m.pageId, rect: m.rect }))
                );
                onToast(
                  `Also redacted ${repeatInfo.matches.length} other ${
                    repeatInfo.matches.length === 1 ? "match" : "matches"
                  } for "${repeatInfo.phrase}"`,
                  "success"
                );
              }}
              className="rounded-control border border-near bg-near-bg px-2.5 py-1 font-medium text-near hover:bg-near/20"
            >
              Also redact {repeatInfo.matches.length} other{" "}
              {repeatInfo.matches.length === 1 ? "match" : "matches"}
            </button>
          )}

          {repeatInfo && !repeatInfo.canSearch && (
            <span className="rounded-control border border-line bg-page px-2 py-0.5 text-[11px] text-ink-soft">
              Make searchable first to find other matches
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {touchScreen && <DrawMoveToggle panMode={panMode} onChange={setPanMode} />}
          <button
            type="button"
            onClick={() => void handleExportRedacted()}
            disabled={totalRedactionBoxes === 0 || isExporting}
            className="inline-flex h-8 items-center gap-1.5 rounded-control bg-ink px-3 text-xs font-medium text-white hover:bg-ink/90 disabled:opacity-40 coarse:h-10 dark:bg-accent dark:text-[#0F141A]"
          >
            <Download className="h-3.5 w-3.5" />
            {isExporting
              ? "Verifying & exporting..."
              : `Export redacted PDF (${totalRedactionBoxes})`}
          </button>
        </div>
      </div>

      {/* 3-State Post-Export Redaction Proof Banner */}
      {leakCheck?.status === "verified" && (
        <div className="flex items-center gap-2 border-b border-fits/30 bg-fits-bg px-4 py-2 text-xs text-fits">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Verified: no redacted text found in the exported PDF.</span>
        </div>
      )}
      {leakCheck?.status === "elsewhere" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-near/30 bg-near-bg px-4 py-2 text-xs text-near">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {leakCheck.matches.map((m, i) => (
              <span key={i}>
                &ldquo;{m.text}&rdquo; still appears unredacted on{" "}
                {m.pages.map((pNum, pi) => (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => {
                      const target = group.pages[pNum - 1];
                      if (target) onJumpToPage(target.id);
                    }}
                    className="underline hover:no-underline"
                  >
                    p. {pNum}
                    {pi < m.pages.length - 1 ? ", " : ""}
                  </button>
                ))}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {pendingExport && (
              <button
                type="button"
                onClick={() => {
                  triggerDownload(pendingExport.bytes, pendingExport.filename, "application/pdf");
                  onExported?.();
                  onToast(`Downloaded ${pendingExport.filename}`, "warning");
                  setPendingExport(null);
                }}
                className="rounded-control border border-near/50 bg-sheet px-2.5 py-1 font-medium text-ink hover:bg-cobalt-subtle"
              >
                Download anyway
              </button>
            )}
            <button
              type="button"
              onClick={handleRedactElsewhereMatches}
              className="rounded-control border border-near bg-near/10 px-2.5 py-1 font-medium hover:bg-near/20"
            >
              Redact these too
            </button>
          </div>
        </div>
      )}
      {leakCheck?.status === "unverifiable" && (
        <div className="flex items-center gap-2 border-b border-line bg-page px-4 py-2 text-xs text-ink-soft">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            Nothing to verify: no readable text under the boxes (scans without OCR cannot be text-checked).
          </span>
        </div>
      )}

      {/* Interactive Redaction Canvas */}
      <div data-page-scroller className="flex flex-1 touch-pan-x touch-pan-y overflow-auto p-3 sm:p-6">
        <div
          data-page-frame
          className="relative m-auto shrink-0 rounded-panel border border-line bg-white p-1 shadow-lg"
          style={{
            width: `${displayWidth}px`,
            aspectRatio: `${vis.width} / ${vis.height}`,
          }}
        >
          <canvas ref={canvasRef} className="block h-full w-full" />

          <div
            ref={overlayRef}
            data-draw-surface={panMode ? undefined : ""}
            className={`absolute inset-1 select-none ${panMode ? "" : "cursor-crosshair touch-none"}`}
            onPointerDownCapture={(e) => {
              if (e.pointerType !== "touch") return;
              // A second finger moves or zooms (usePinchZoom); in Move, so does one. Either
              // way no box is drawn, moved or resized.
              if (touchPointerCount() > 1 || panMode) e.stopPropagation();
            }}
            onPointerCancel={cancelInteraction}
            onPointerDown={(e) => {
              if (e.target !== overlayRef.current) return;
              // The selected box stays selected until this ends as a tap or a new box, so
              // starting a two-finger zoom doesn't deselect it.
              const pt = toNorm(e);
              setDrawStart(pt);
              setDraftRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
              overlayRef.current?.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const pt = toNorm(e);
              if (drawStart) {
                setDraftRect({
                  x: Math.min(drawStart.x, pt.x),
                  y: Math.min(drawStart.y, pt.y),
                  width: Math.abs(pt.x - drawStart.x),
                  height: Math.abs(pt.y - drawStart.y),
                });
                return;
              }
              if (moveState) {
                const vr: SrcRect = {
                  x: Math.max(0, Math.min(1 - moveState.orig.width, pt.x - moveState.offsetX)),
                  y: Math.max(0, Math.min(1 - moveState.orig.height, pt.y - moveState.offsetY)),
                  width: moveState.orig.width,
                  height: moveState.orig.height,
                };
                onUpdateRedaction(
                  page.id,
                  moveState.index,
                  viewToSrc(vr, geom.box, page.crop, effRot)
                );
              }
              if (resizeState) {
                const maxW = 1 - resizeState.orig.x;
                const maxH = 1 - resizeState.orig.y;
                const vr: SrcRect = {
                  x: resizeState.orig.x,
                  y: resizeState.orig.y,
                  width: Math.max(0.01, Math.min(maxW, pt.x - resizeState.orig.x)),
                  height: Math.max(0.008, Math.min(maxH, pt.y - resizeState.orig.y)),
                };
                onUpdateRedaction(
                  page.id,
                  resizeState.index,
                  viewToSrc(vr, geom.box, page.crop, effRot)
                );
              }
            }}
            onPointerUp={() => {
              if (drawStart && draftRect && draftRect.width > 0.01 && draftRect.height > 0.008) {
                const srcRect = viewToSrc(draftRect, geom.box, page.crop, effRot);
                onAddRedaction(page.id, srcRect);
                setSelectedBoxIdx(page.redactions.length);
              } else if (drawStart) {
                setSelectedBoxIdx(null); // a tap on the page
              }
              setDrawStart(null);
              setDraftRect(null);
              setMoveState(null);
              setResizeState(null);
            }}
          >
            {page.redactions.map((box, idx) => {
              const vr = srcToView(box, geom.box, page.crop, effRot);
              const isSelected = selectedBoxIdx === idx;
              return (
                <div
                  key={idx}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const pt = toNorm(e);
                    setSelectedBoxIdx(idx);
                    setMoveState({
                      index: idx,
                      offsetX: pt.x - vr.x,
                      offsetY: pt.y - vr.y,
                      orig: vr,
                    });
                    overlayRef.current?.setPointerCapture(e.pointerId);
                  }}
                  style={{
                    left: `${vr.x * 100}%`,
                    top: `${vr.y * 100}%`,
                    width: `${vr.width * 100}%`,
                    height: `${vr.height * 100}%`,
                  }}
                  className={`absolute cursor-move bg-black ${
                    isSelected ? "ring-2 ring-over ring-offset-1" : "hover:ring-1 hover:ring-over/70"
                  }`}
                >
                  {isSelected && (
                    <>
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteRedaction(page.id, idx);
                          setSelectedBoxIdx(null);
                        }}
                        aria-label="Remove redaction box"
                        className="absolute -right-2.5 -top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-over text-white shadow coarse:-right-4 coarse:-top-4 coarse:h-8 coarse:w-8"
                      >
                        <Trash2 className="h-3 w-3 coarse:h-4 coarse:w-4" />
                      </button>
                      <div
                        role="presentation"
                        title="Drag to resize"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setResizeState({ index: idx, orig: vr });
                          overlayRef.current?.setPointerCapture(e.pointerId);
                        }}
                        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-[2px] border border-white bg-over shadow after:absolute after:-inset-1.5 after:content-[''] coarse:-bottom-3 coarse:-right-3 coarse:h-6 coarse:w-6 coarse:after:-inset-3"
                      />
                    </>
                  )}
                </div>
              );
            })}

            {draftRect && (
              <div
                className="pointer-events-none absolute border border-over bg-black/80"
                style={{
                  left: `${draftRect.x * 100}%`,
                  top: `${draftRect.y * 100}%`,
                  width: `${draftRect.width * 100}%`,
                  height: `${draftRect.height * 100}%`,
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
