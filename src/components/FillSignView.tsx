import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  Download,
  Minus,
  MousePointer,
  PenLine,
  PenTool,
  Plus,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { srcToView, totalRotation, viewToSrc, visiblePageSize } from "../pdf/coords";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { loadUnicodeFontBytes } from "../pdf/unicodeFont";
import { triggerDownload, type CleanScanExportRaster } from "../pdf/exportPdf";
import { makeId } from "../state/workspaceReducer";
import { toExactArrayBuffer } from "../util/bytes";
import type { SavedSignature } from "../state/signatureStore";
import type {
  CleanOptions,
  DocGroup,
  FillSignItem,
  InkColor,
  InteractiveFormWidget,
  PageRef,
  SourceFile,
  SrcRect,
  StampSpec,
  ToastTone,
} from "../state/types";
import { INK_COLORS, SignatureModal } from "./SignatureModal";
import { touchPointerCount, useSecondTouchCancels } from "./TouchControls";

type ActiveTool = "select" | "signature" | "initials" | "text" | "date" | "check" | "cross";

interface FillSignViewProps {
  page: PageRef;
  group: DocGroup;
  sources: Record<string, SourceFile>;
  zoom: number;
  signatures: SavedSignature[];
  stamps?: StampSpec;
  smallerFile?: boolean;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onRenderCleanScan?: (page: PageRef, source: SourceFile) => Promise<CleanScanExportRaster>;
  onEnsureSourcesParsed?: (
    sourceIds: string[]
  ) => Promise<{ sources: Record<string, SourceFile>; failed: Array<{ name: string; error: string }> }>;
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
  onToast: (msg: string, tone?: ToastTone) => void;
}

const DEFAULT_SIG_WIDTH_FRAC = 0.28;
const DEFAULT_INIT_WIDTH_FRAC = 0.13;

function SignatureImage({ pngBytes, alt }: { pngBytes: Uint8Array; alt: string }) {
  const url = useMemo(
    () => URL.createObjectURL(new Blob([toExactArrayBuffer(pngBytes)], { type: "image/png" })),
    [pngBytes]
  );
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt={alt} draggable={false} className="pointer-events-none block h-full w-full object-contain" />;
}

function SignatureVectorSvg({
  strokes,
  color,
}: {
  strokes: Array<{ points: Array<{ x: number; y: number; p: number }> }>;
  color: InkColor;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="pointer-events-none block h-full w-full overflow-visible"
    >
      {strokes.map((s, si) => {
        if (s.points.length === 0) return null;
        if (s.points.length === 1) {
          const pt = s.points[0];
          const r = 1.6 * (0.45 + pt.p * 0.9);
          return <circle key={si} cx={pt.x * 100} cy={pt.y * 100} r={r} fill={color} />;
        }
        return s.points.slice(1).map((b, i) => {
          const a = s.points[i];
          const avgP = (a.p + b.p) * 0.5;
          return (
            <line
              key={`${si}-${i}`}
              x1={a.x * 100}
              y1={a.y * 100}
              x2={b.x * 100}
              y2={b.y * 100}
              stroke={color}
              strokeWidth={3.2 * (0.45 + avgP * 0.9)}
              strokeLinecap="round"
            />
          );
        });
      })}
    </svg>
  );
}

function savedSigToItem(
  sig: SavedSignature,
  rect: SrcRect,
  colorOverride?: InkColor
): FillSignItem {
  if (sig.kind === "vector") {
    return {
      id: makeId("fs"),
      kind: "signature-vector",
      rect,
      color: colorOverride ?? sig.color,
      strokes: sig.strokes.map((s) => ({ points: s.points.map((pt) => ({ ...pt })) })),
      aspectRatio: sig.aspectRatio,
      isInitials: sig.slot === "initials",
    };
  }
  return {
    id: makeId("fs"),
    kind: "signature-image",
    rect,
    pngBytes: sig.pngBytes,
    aspectRatio: sig.aspectRatio,
    isInitials: sig.slot === "initials",
  };
}

function formatTodayDate(): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function FillSignView({
  page,
  group,
  sources,
  zoom,
  signatures,
  stamps,
  smallerFile,
  cleanOnExport,
  onExported,
  onRenderCleanScan,
  onEnsureSourcesParsed,
  onSaveSignature,
  onDeleteSignature,
  onAddFillItem,
  onUpdateFillItem,
  onDeleteFillItem,
  onSetFormValue,
  onSetKeepFormFieldsEditable,
  onDownloadGroup,
  onToast,
}: FillSignViewProps) {
  const source = sources[page.sourceId];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const textFocusIdRef = useRef<string | null>(null);
  const pendingSigSlotRef = useRef<{
    slot: "signature" | "initials";
    targetWidget?: InteractiveFormWidget;
  } | null>(null);

  const [tool, setTool] = useState<ActiveTool>("select");
  const [inkColor, setInkColor] = useState<InkColor>("#111827");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activeSigId, setActiveSigId] = useState<string | null>(null);
  const [activeInitId, setActiveInitId] = useState<string | null>(null);
  const [pickerSlot, setPickerSlot] = useState<"signature" | "initials" | null>(null);
  const [modalSlot, setModalSlot] = useState<"signature" | "initials" | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [liveMsg, setLiveMsg] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);

  const [dragState, setDragState] = useState<{
    mode: "move" | "resize";
    itemId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origView: SrcRect;
    origFontSizePt?: number;
    aspectRatio?: number;
    draftView: SrcRect;
    draftFontSizePt?: number;
  } | null>(null);
  const tapStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const geom = source.pages[page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effRot);
  const displayWidth = Math.round(760 * zoom);

  const fullSigs = useMemo(() => signatures.filter((s) => s.slot === "signature"), [signatures]);
  const initSigs = useMemo(() => signatures.filter((s) => s.slot === "initials"), [signatures]);
  const activeFullSig = fullSigs.find((s) => s.id === activeSigId) ?? fullSigs[0] ?? null;
  const activeInitSig = initSigs.find((s) => s.id === activeInitId) ?? initSigs[0] ?? null;

  const groupHasForm = useMemo(
    () => group.pages.some((p) => Boolean(sources[p.sourceId]?.hasForm)),
    [group.pages, sources]
  );
  const groupHasCryptoSignature = useMemo(
    () => group.pages.some((p) => (sources[p.sourceId]?.signatureCount ?? 0) > 0),
    [group.pages, sources]
  );

  const items = page.fillItems ?? [];
  const selectedItem = items.find((it) => it.id === selectedItemId) ?? null;
  const pageWidgets = source.formFields?.[page.sourcePageIndex] ?? [];

  useEffect(() => {
    setSelectedItemId(null);
    setDragState(null);
  }, [page.id]);

  // Close signature picker popover on outside pointerdown
  useEffect(() => {
    if (!pickerSlot) return;
    const onDown = (e: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerSlot(null);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [pickerSlot]);

  // Render background page without burning Fill & Sign overlays (interactive layer draws them live).
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    renderWorkspacePageToCanvas(page, source, c, {
      targetWidth: displayWidth,
      background: "#ffffff",
      burnRedactions: false,
      burnFillSign: false,
    }).catch(() => {});
  }, [page, source, displayWidth]);

  // Auto-focus newly placed text items
  useEffect(() => {
    if (!textFocusIdRef.current) return;
    const id = textFocusIdRef.current;
    const el = frameRef.current?.querySelector<HTMLTextAreaElement>(`[data-fill-text="${id}"]`);
    if (el) {
      el.focus();
      el.select();
      textFocusIdRef.current = null;
    }
  }, [items.length]);

  useSecondTouchCancels(dragState !== null, () => {
    setDragState(null);
  });

  // Delete selected item with Delete/Backspace when focus is not inside a text input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selectedItemId) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      e.preventDefault();
      e.stopPropagation();
      onDeleteFillItem(page.id, selectedItemId);
      setSelectedItemId(null);
      setLiveMsg("Item removed.");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selectedItemId, page.id, onDeleteFillItem]);

  const placeSignatureInRect = (sig: SavedSignature, viewRect: SrcRect) => {
    const srcRect = viewToSrc(viewRect, geom.box, page.crop, effRot);
    const item = savedSigToItem(sig, srcRect);
    onAddFillItem(page.id, item);
    setSelectedItemId(item.id);
    setTool("select");
    setLiveMsg(sig.slot === "initials" ? "Initials placed." : "Signature placed.");
  };

  const fitSigViewRectCentered = (
    cx: number,
    cy: number,
    aspectRatio: number,
    isInitials: boolean
  ): SrcRect => {
    const w = isInitials ? DEFAULT_INIT_WIDTH_FRAC : DEFAULT_SIG_WIDTH_FRAC;
    const visAspect = vis.width / Math.max(1, vis.height);
    const h = Math.min(0.45, Math.max(0.025, (w * visAspect) / Math.max(0.2, aspectRatio)));
    const x = Math.max(0, Math.min(1 - w, cx - w / 2));
    const y = Math.max(0, Math.min(1 - h, cy - h / 2));
    return { x, y, width: w, height: h };
  };

  const fitSigInsideWidget = (widget: InteractiveFormWidget, aspectRatio: number): SrcRect => {
    const wv = srcToView(widget.rect, geom.box, page.crop, effRot);
    const visAspect = vis.width / Math.max(1, vis.height);
    const boxVisualAspect = (wv.width * visAspect) / Math.max(1e-4, wv.height);
    let drawW = wv.width;
    let drawH = wv.height;
    if (aspectRatio > boxVisualAspect) {
      drawH = (drawW * visAspect) / Math.max(0.2, aspectRatio);
    } else {
      drawW = (drawH * aspectRatio) / Math.max(0.2, visAspect);
    }
    return {
      x: Math.max(0, Math.min(1 - drawW, wv.x + (wv.width - drawW) / 2)),
      y: Math.max(0, Math.min(1 - drawH, wv.y + (wv.height - drawH) / 2)),
      width: drawW,
      height: drawH,
    };
  };

  const handleSigToolClick = (slot: "signature" | "initials") => {
    const list = slot === "initials" ? initSigs : fullSigs;
    if (list.length === 0) {
      pendingSigSlotRef.current = { slot };
      setModalSlot(slot);
      setPickerSlot(null);
      return;
    }
    if (pickerSlot === slot) {
      setPickerSlot(null);
    } else {
      setPickerSlot(slot);
      setTool(slot);
    }
  };

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === "select") {
      setSelectedItemId(null);
      return;
    }
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.pointerType === "touch" && touchPointerCount() > 1) {
      tapStartRef.current = null;
      return;
    }
    tapStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  };

  const handleSurfacePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = tapStartRef.current;
    tapStartRef.current = null;
    if (!start || start.pointerId !== e.pointerId || tool === "select") return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;

    const frame = frameRef.current;
    if (!frame) return;
    const r = frame.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
    const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));

    if (tool === "signature" || tool === "initials") {
      const sig = tool === "initials" ? activeInitSig : activeFullSig;
      if (!sig) {
        pendingSigSlotRef.current = { slot: tool };
        setModalSlot(tool);
        return;
      }
      const vr = fitSigViewRectCentered(cx, cy, sig.aspectRatio, tool === "initials");
      placeSignatureInRect(sig, vr);
      return;
    }

    if (tool === "check" || tool === "cross") {
      const sizePt = 18;
      const w = Math.min(0.18, Math.max(0.025, sizePt / Math.max(1, vis.width)));
      const h = Math.min(0.18, Math.max(0.025, sizePt / Math.max(1, vis.height)));
      const vr: SrcRect = {
        x: Math.max(0, Math.min(1 - w, cx - w / 2)),
        y: Math.max(0, Math.min(1 - h, cy - h / 2)),
        width: w,
        height: h,
      };
      const item: FillSignItem = {
        id: makeId("fs"),
        kind: tool,
        rect: viewToSrc(vr, geom.box, page.crop, effRot),
        color: inkColor,
      };
      onAddFillItem(page.id, item);
      setSelectedItemId(item.id);
      setTool("select");
      setLiveMsg(tool === "check" ? "Checkmark placed." : "Cross placed.");
      return;
    }

    const isDate = tool === "date";
    const fontSizePt = 12;
    const text = isDate ? formatTodayDate() : "Type text";
    const w = isDate ? Math.min(0.32, Math.max(0.14, 95 / Math.max(1, vis.width))) : Math.min(0.4, Math.max(0.18, 120 / Math.max(1, vis.width)));
    const h = Math.max(0.032, (fontSizePt * 1.55) / Math.max(1, vis.height));
    const vr: SrcRect = {
      x: Math.max(0, Math.min(1 - w, cx - w * 0.15)),
      y: Math.max(0, Math.min(1 - h, cy - h / 2)),
      width: w,
      height: h,
    };
    const item: FillSignItem = {
      id: makeId("fs"),
      kind: "text",
      rect: viewToSrc(vr, geom.box, page.crop, effRot),
      text,
      fontSizePt,
      color: inkColor,
    };
    textFocusIdRef.current = isDate ? null : item.id;
    onAddFillItem(page.id, item);
    setSelectedItemId(item.id);
    setTool("select");
    setLiveMsg(isDate ? "Date placed." : "Text box placed.");
  };

  const beginItemDrag = (
    e: React.PointerEvent<HTMLElement>,
    item: FillSignItem,
    mode: "move" | "resize"
  ) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.pointerType === "touch" && touchPointerCount() > 1) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedItemId(item.id);
    const vr = srcToView(item.rect, geom.box, page.crop, effRot);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic PointerEvents without an active pointer ID.
    }
    setDragState({
      mode,
      itemId: item.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origView: vr,
      origFontSizePt: item.kind === "text" ? item.fontSizePt : undefined,
      aspectRatio:
        item.kind === "signature-vector" || item.kind === "signature-image"
          ? item.aspectRatio
          : undefined,
      draftView: vr,
      draftFontSizePt: item.kind === "text" ? item.fontSizePt : undefined,
    });
  };

  const handleItemPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState || dragState.pointerId !== e.pointerId) return;
    if (e.pointerType === "touch" && touchPointerCount() > 1) {
      setDragState(null);
      return;
    }
    const frame = frameRef.current;
    if (!frame) return;
    const r = frame.getBoundingClientRect();
    const dx = (e.clientX - dragState.startClientX) / Math.max(1, r.width);
    const dy = (e.clientY - dragState.startClientY) / Math.max(1, r.height);

    if (dragState.mode === "move") {
      const next: SrcRect = {
        x: Math.max(0, Math.min(1 - dragState.origView.width, dragState.origView.x + dx)),
        y: Math.max(0, Math.min(1 - dragState.origView.height, dragState.origView.y + dy)),
        width: dragState.origView.width,
        height: dragState.origView.height,
      };
      setDragState({ ...dragState, draftView: next });
    } else {
      const visAspect = vis.width / Math.max(1, vis.height);
      const w = Math.max(0.025, Math.min(1 - dragState.origView.x, dragState.origView.width + dx));
      let h: number;
      if (dragState.aspectRatio) {
        h = (w * visAspect) / Math.max(0.2, dragState.aspectRatio);
        if (dragState.origView.y + h > 1) {
          h = 1 - dragState.origView.y;
        }
      } else {
        h = Math.max(0.02, Math.min(1 - dragState.origView.y, dragState.origView.height + dy));
      }
      const nextFont =
        dragState.origFontSizePt !== undefined
          ? Math.max(
              6,
              Math.min(
                48,
                Math.round(dragState.origFontSizePt * (h / Math.max(0.01, dragState.origView.height)))
              )
            )
          : undefined;
      setDragState({
        ...dragState,
        draftView: { x: dragState.origView.x, y: dragState.origView.y, width: w, height: h },
        draftFontSizePt: nextFont,
      });
    }
  };

  const commitItemDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState || dragState.pointerId !== e.pointerId) return;
    const { itemId, draftView, origView, draftFontSizePt, origFontSizePt, mode } = dragState;
    setDragState(null);
    const moved =
      Math.abs(draftView.x - origView.x) > 0.0005 ||
      Math.abs(draftView.y - origView.y) > 0.0005 ||
      Math.abs(draftView.width - origView.width) > 0.0005 ||
      Math.abs(draftView.height - origView.height) > 0.0005;
    if (!moved) return;
    const nextSrc = viewToSrc(draftView, geom.box, page.crop, effRot);
    const patch: Partial<FillSignItem> = { rect: nextSrc };
    if (draftFontSizePt !== undefined && draftFontSizePt !== origFontSizePt) {
      (patch as Partial<{ fontSizePt: number }>).fontSizePt = draftFontSizePt;
    }
    onUpdateFillItem(page.id, itemId, patch, true);
    setLiveMsg(mode === "move" ? "Item moved." : "Item resized.");
  };

  const nudgeItem = (item: FillSignItem, dx: number, dy: number) => {
    const vr = srcToView(item.rect, geom.box, page.crop, effRot);
    const next: SrcRect = {
      ...vr,
      x: Math.max(0, Math.min(1 - vr.width, vr.x + dx)),
      y: Math.max(0, Math.min(1 - vr.height, vr.y + dy)),
    };
    onUpdateFillItem(page.id, item.id, { rect: viewToSrc(next, geom.box, page.crop, effRot) }, true);
    setLiveMsg(dx < 0 ? "Moved left." : dx > 0 ? "Moved right." : dy < 0 ? "Moved up." : "Moved down.");
  };

  const handleDownloadSigned = async () => {
    setIsExporting(true);
    try {
      const hasRedactions = group.pages.some((p) => p.redactions.length > 0);
      const hasCleanScans = group.pages.some((p) => Boolean(p.cleanScan));
      let latestSources = sources;
      if (onEnsureSourcesParsed && (hasRedactions || hasCleanScans)) {
        const ids = [...new Set(group.pages.map((p) => p.sourceId))];
        const parsed = await onEnsureSourcesParsed(ids);
        latestSources = parsed.sources;
      }
      const fontBytes = await loadUnicodeFontBytes();
      const outName = `${group.name}-signed.pdf`;

      if (hasRedactions) {
        if (onDownloadGroup) {
          onDownloadGroup(group, outName);
          return;
        }
        const { exportGroupWithRedactions } = await import("../pdf/exportRedacted");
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
          { stamps, clean: cleanOnExport, smallerFile }
        );
        triggerDownload(res.bytes, outName, "application/pdf");
        onExported?.();
        onToast(`Exported ${outName}`, "success");
      } else {
        const { exportGroupsToPdfBytes } = await import("../pdf/exportPdf");
        const res = await exportGroupsToPdfBytes([group], latestSources, {
          renderCleanScan: hasCleanScans ? onRenderCleanScan : undefined,
          unicodeFontBytes: fontBytes,
          stamps,
          clean: cleanOnExport,
          smallerFile,
        });
        triggerDownload(res.bytes, outName, "application/pdf");
        onExported?.();
        for (const w of res.warnings) onToast(w, "warning");
        onToast(`Exported ${outName}`, "success");
      }
    } catch (err: unknown) {
      onToast((err as Error)?.message || "Failed to export signed PDF", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const toolBtn = (active: boolean) =>
    `inline-flex h-8 shrink-0 items-center gap-1 rounded-control border px-2 text-xs font-medium transition-colors ${
      active
        ? "border-cobalt bg-cobalt-subtle text-cobalt"
        : "border-line bg-sheet text-ink hover:border-cobalt hover:text-cobalt"
    }`;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Live region for screen-reader item movement announcements */}
      <div className="sr-only" aria-live="polite">
        {liveMsg}
      </div>

      {/* Contextual Fill & Sign toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sheet/95 px-3 py-2 text-xs sm:px-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={tool === "select"}
            onClick={() => {
              setTool("select");
              setPickerSlot(null);
            }}
            title="Select items or fill form fields"
            className={toolBtn(tool === "select")}
          >
            <MousePointer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Fill</span>
          </button>

          <div ref={pickerRef} className="relative flex items-center gap-1">
            <button
              type="button"
              aria-pressed={tool === "signature"}
              aria-haspopup={fullSigs.length > 0 ? "menu" : undefined}
              onClick={() => handleSigToolClick("signature")}
              className={toolBtn(tool === "signature")}
            >
              <PenTool className="h-3.5 w-3.5" />
              <span>Signature</span>
              {fullSigs.length > 0 && <ChevronDown className="h-3 w-3 opacity-70" />}
            </button>

            <button
              type="button"
              aria-pressed={tool === "initials"}
              aria-haspopup={initSigs.length > 0 ? "menu" : undefined}
              onClick={() => handleSigToolClick("initials")}
              className={toolBtn(tool === "initials")}
            >
              <PenLine className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Initials</span>
              {initSigs.length > 0 && <ChevronDown className="h-3 w-3 opacity-70" />}
            </button>

            {pickerSlot && (
              <div
                role="menu"
                aria-label={pickerSlot === "initials" ? "Saved initials" : "Saved signatures"}
                className="absolute left-0 top-9 z-60 w-64 rounded-panel border border-line bg-sheet p-1.5 shadow-lg"
              >
                {(pickerSlot === "initials" ? initSigs : fullSigs).map((sig) => {
                  const isActive =
                    pickerSlot === "initials"
                      ? activeInitSig?.id === sig.id
                      : activeFullSig?.id === sig.id;
                  return (
                    <div
                      key={sig.id}
                      className={`flex items-center gap-1 rounded-control p-1 ${
                        isActive ? "bg-cobalt-subtle" : "hover:bg-page"
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (pickerSlot === "initials") setActiveInitId(sig.id);
                          else setActiveSigId(sig.id);
                          setTool(pickerSlot);
                          setPickerSlot(null);
                        }}
                        className="flex h-10 flex-1 items-center justify-center rounded-[3px] border border-line/70 bg-white p-1"
                      >
                        {sig.kind === "vector" ? (
                          <SignatureVectorSvg strokes={sig.strokes} color={sig.color} />
                        ) : (
                          <SignatureImage pngBytes={sig.pngBytes} alt="Saved signature" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSignature(sig.id)}
                        aria-label="Delete saved signature"
                        className="rounded-control p-1.5 text-ink-soft hover:bg-over-bg hover:text-over"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    pendingSigSlotRef.current = { slot: pickerSlot };
                    setModalSlot(pickerSlot);
                    setPickerSlot(null);
                  }}
                  className="mt-1 flex w-full items-center gap-1.5 rounded-control border-t border-line px-2 py-2 text-left text-xs font-medium text-cobalt hover:bg-cobalt-subtle"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New {pickerSlot === "initials" ? "initials" : "signature"}…
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            aria-pressed={tool === "text"}
            onClick={() => {
              setTool("text");
              setPickerSlot(null);
            }}
            className={toolBtn(tool === "text")}
          >
            <Type className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Text</span>
          </button>

          <button
            type="button"
            aria-pressed={tool === "date"}
            onClick={() => {
              setTool("date");
              setPickerSlot(null);
            }}
            className={toolBtn(tool === "date")}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Date</span>
          </button>

          <button
            type="button"
            aria-pressed={tool === "check"}
            aria-label="Checkmark"
            onClick={() => {
              setTool("check");
              setPickerSlot(null);
            }}
            className={toolBtn(tool === "check")}
          >
            <Check className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            aria-pressed={tool === "cross"}
            aria-label="Cross mark"
            onClick={() => {
              setTool("cross");
              setPickerSlot(null);
            }}
            className={toolBtn(tool === "cross")}
          >
            <X className="h-3.5 w-3.5" />
          </button>

          {/* Selected item controls */}
          {selectedItem && (
            <>
              <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
              {selectedItem.kind === "text" && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label="Decrease text size"
                    onClick={() =>
                      onUpdateFillItem(page.id, selectedItem.id, {
                        fontSizePt: Math.max(6, selectedItem.fontSizePt - 1),
                      })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-control border border-line bg-sheet text-ink hover:bg-cobalt-subtle"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="tabular w-7 text-center font-mono text-[11px] text-ink-soft">
                    {selectedItem.fontSizePt}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase text size"
                    onClick={() =>
                      onUpdateFillItem(page.id, selectedItem.id, {
                        fontSizePt: Math.min(48, selectedItem.fontSizePt + 1),
                      })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-control border border-line bg-sheet text-ink hover:bg-cobalt-subtle"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              )}

              {selectedItem.kind !== "signature-image" && (
                <div className="flex items-center gap-1" role="group" aria-label="Selected ink color">
                  {INK_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      aria-label={c.label}
                      title={c.label}
                      onClick={() => {
                        setInkColor(c.value);
                        onUpdateFillItem(page.id, selectedItem.id, { color: c.value });
                      }}
                      className={`h-5 w-5 rounded-full border-2 ${
                        selectedItem.color === c.value
                          ? "border-cobalt ring-1 ring-cobalt/40"
                          : "border-white shadow-sm"
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}
                </div>
              )}

              <button
                type="button"
                aria-label="Remove item"
                onClick={() => {
                  onDeleteFillItem(page.id, selectedItem.id);
                  setSelectedItemId(null);
                  setLiveMsg("Item removed.");
                }}
                className="inline-flex h-7 items-center gap-1 rounded-control border border-line px-2 text-over hover:bg-over-bg"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Remove</span>
              </button>
            </>
          )}
        </div>

        {/* Export & form options */}
        <div className="flex flex-wrap items-center gap-2">
          {groupHasCryptoSignature && (
            <span className="inline-flex items-center gap-1 rounded-control bg-near-bg px-2 py-1 text-[11px] font-medium text-near">
              <AlertTriangle className="h-3 w-3" />
              Editing invalidates existing signature
            </span>
          )}
          {groupHasForm && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-soft">
              <input
                type="checkbox"
                checked={Boolean(group.keepFormFieldsEditable)}
                onChange={(e) => onSetKeepFormFieldsEditable(group.id, e.target.checked)}
                className="h-3.5 w-3.5 accent-cobalt"
              />
              Keep fields editable
            </label>
          )}
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleDownloadSigned()}
            className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
          >
            <Download className="h-3.5 w-3.5" />
            {isExporting ? "Exporting…" : "Download signed PDF"}
          </button>
        </div>
      </div>

      {tool !== "select" && (
        <div className="border-b border-cobalt/30 bg-cobalt-subtle/70 px-4 py-1 text-center text-[11px] font-medium text-cobalt">
          Click or tap anywhere on the page to place your{" "}
          {tool === "check"
            ? "checkmark"
            : tool === "cross"
              ? "cross mark"
              : tool === "initials"
                ? "initials"
                : tool}
          .
        </div>
      )}

      {/* Scrollable page stage */}
      <div
        data-page-scroller
        className="flex flex-1 touch-pan-x touch-pan-y overflow-auto p-3 sm:p-6"
      >
        <div
          ref={frameRef}
          data-page-frame
          onPointerDown={handleSurfacePointerDown}
          onPointerUp={handleSurfacePointerUp}
          style={{
            width: `${displayWidth}px`,
            aspectRatio: `${vis.width} / ${vis.height}`,
          }}
          className={`relative m-auto shrink-0 rounded-panel border border-line bg-white shadow-lg ${
            tool !== "select" ? "cursor-crosshair" : ""
          }`}
        >
          <canvas ref={canvasRef} className="pointer-events-none block h-full w-full" />

          {/* Preview any existing redaction boxes */}
          {page.redactions.map((box, i) => {
            const vr = srcToView(box, geom.box, page.crop, effRot);
            return (
              <div
                key={`red-${i}`}
                className="pointer-events-none absolute bg-black/90"
                style={{
                  left: `${vr.x * 100}%`,
                  top: `${vr.y * 100}%`,
                  width: `${vr.width * 100}%`,
                  height: `${vr.height * 100}%`,
                }}
              />
            );
          })}

          {/* Interactive AcroForm widget overlays */}
          {pageWidgets.map((w) => {
            const vr = srcToView(w.rect, geom.box, page.crop, effRot);
            const curVal =
              page.formValues && w.fieldName in page.formValues
                ? page.formValues[w.fieldName]
                : w.initialValue;
            const style: React.CSSProperties = {
              left: `${vr.x * 100}%`,
              top: `${vr.y * 100}%`,
              width: `${vr.width * 100}%`,
              height: `${vr.height * 100}%`,
            };
            const fieldLabel = w.label || w.fieldName;

            if (w.kind === "text") {
              const fontPx = Math.max(
                9,
                Math.min(18, (w.multiLine ? 11 : 12) * (displayWidth / Math.max(1, vis.width)))
              );
              return w.multiLine ? (
                <textarea
                  key={w.id}
                  aria-label={fieldLabel}
                  value={String(curVal ?? "")}
                  maxLength={w.maxLen}
                  disabled={w.readOnly}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onSetFormValue(group.id, source.id, w.fieldName, e.target.value)}
                  style={{ ...style, fontSize: `${fontPx}px` }}
                  className="absolute resize-none border border-cobalt/50 bg-cobalt-subtle/25 px-1 py-0.5 leading-tight text-[#111827] outline-none focus:border-cobalt focus:bg-white/95"
                />
              ) : (
                <input
                  key={w.id}
                  type="text"
                  aria-label={fieldLabel}
                  value={String(curVal ?? "")}
                  maxLength={w.maxLen}
                  disabled={w.readOnly}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onSetFormValue(group.id, source.id, w.fieldName, e.target.value)}
                  style={{ ...style, fontSize: `${fontPx}px` }}
                  className="absolute border border-cobalt/50 bg-cobalt-subtle/25 px-1 text-[#111827] outline-none focus:border-cobalt focus:bg-white/95"
                />
              );
            }

            if (w.kind === "checkbox") {
              const checked = curVal === true;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="checkbox"
                  aria-label={fieldLabel}
                  aria-checked={checked}
                  disabled={w.readOnly}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetFormValue(group.id, source.id, w.fieldName, !checked);
                  }}
                  style={style}
                  className="absolute flex items-center justify-center border border-cobalt/70 bg-white/90 text-[#111827] hover:bg-cobalt-subtle/40"
                >
                  {checked && <Check className="h-4/5 w-4/5" strokeWidth={2.75} />}
                </button>
              );
            }

            if (w.kind === "radio") {
              const checked = typeof curVal === "string" && Boolean(w.onValue) && curVal === w.onValue;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="radio"
                  aria-label={w.onValue ? `${fieldLabel}: ${w.onValue}` : fieldLabel}
                  aria-checked={checked}
                  disabled={w.readOnly}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetFormValue(group.id, source.id, w.fieldName, w.onValue ?? "");
                  }}
                  style={style}
                  className="absolute flex items-center justify-center rounded-full border border-cobalt/70 bg-white/90 hover:bg-cobalt-subtle/40"
                >
                  {checked && <span className="h-1/2 w-1/2 rounded-full bg-[#111827]" />}
                </button>
              );
            }

            if (w.kind === "select") {
              const fontPx = Math.max(
                9,
                Math.min(16, 11 * (displayWidth / Math.max(1, vis.width)))
              );
              return (
                <select
                  key={w.id}
                  aria-label={fieldLabel}
                  value={String(curVal ?? "")}
                  disabled={w.readOnly}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onSetFormValue(group.id, source.id, w.fieldName, e.target.value)}
                  style={{ ...style, fontSize: `${fontPx}px` }}
                  className="absolute border border-cobalt/50 bg-cobalt-subtle/25 px-0.5 text-[#111827] outline-none focus:border-cobalt focus:bg-white/95"
                >
                  <option value="" />
                  {(w.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              );
            }

            if (w.kind === "signature" && !w.readOnly) {
              return (
                <button
                  key={w.id}
                  type="button"
                  aria-label={`Sign ${fieldLabel}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (activeFullSig) {
                      placeSignatureInRect(
                        activeFullSig,
                        fitSigInsideWidget(w, activeFullSig.aspectRatio)
                      );
                    } else {
                      pendingSigSlotRef.current = { slot: "signature", targetWidget: w };
                      setModalSlot("signature");
                    }
                  }}
                  style={style}
                  className="absolute flex items-center justify-center border-2 border-dashed border-cobalt/70 bg-cobalt-subtle/25 text-[11px] font-semibold text-cobalt hover:bg-cobalt-subtle/50"
                >
                  Sign here
                </button>
              );
            }
            return null;
          })}

          {/* Placed Fill & Sign items */}
          {items.map((item) => {
            const isDragging = dragState?.itemId === item.id;
            const vr = isDragging
              ? dragState.draftView
              : srcToView(item.rect, geom.box, page.crop, effRot);
            const isSelected = selectedItemId === item.id;
            const fontSizePx =
              item.kind === "text"
                ? Math.max(
                    6,
                    (isDragging && dragState.draftFontSizePt !== undefined
                      ? dragState.draftFontSizePt
                      : item.fontSizePt) *
                      (displayWidth / Math.max(1, vis.width))
                  )
                : 12;

            return (
              <div
                key={item.id}
                role="group"
                tabIndex={0}
                aria-label={
                  item.kind === "text"
                    ? `Text item: ${item.text}. Use arrow keys to move, Delete to remove.`
                    : item.kind === "check"
                      ? "Checkmark. Use arrow keys to move, Delete to remove."
                      : item.kind === "cross"
                        ? "Cross mark. Use arrow keys to move, Delete to remove."
                        : "Signature. Use arrow keys to move, Delete to remove."
                }
                style={{
                  left: `${vr.x * 100}%`,
                  top: `${vr.y * 100}%`,
                  width: `${vr.width * 100}%`,
                  height: `${vr.height * 100}%`,
                  WebkitUserSelect: "none",
                  userSelect: "none",
                }}
                onPointerDown={(e) => {
                  if (item.kind === "text" && (e.target as HTMLElement).tagName === "TEXTAREA") {
                    e.stopPropagation();
                    setSelectedItemId(item.id);
                    return;
                  }
                  beginItemDrag(e, item, "move");
                }}
                onPointerMove={handleItemPointerMove}
                onPointerUp={commitItemDrag}
                onPointerCancel={() => setDragState(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedItemId(item.id);
                }}
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
                  const step = e.shiftKey ? 0.04 : 0.01;
                  if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    nudgeItem(item, -step, 0);
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    nudgeItem(item, step, 0);
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    nudgeItem(item, 0, -step);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    nudgeItem(item, 0, step);
                  }
                }}
                className={`absolute touch-none outline-none ${
                  isDragging ? "cursor-grabbing" : "cursor-grab"
                } ${
                  isSelected
                    ? "ring-2 ring-cobalt ring-offset-1"
                    : "hover:ring-1 hover:ring-cobalt/60"
                }`}
              >
                {item.kind === "text" && (
                  <textarea
                    data-fill-text={item.id}
                    aria-label="Placed text"
                    value={item.text}
                    onChange={(e) =>
                      onUpdateFillItem(page.id, item.id, { text: e.target.value }, false)
                    }
                    onBlur={() => {
                      if (!item.text.trim()) {
                        onDeleteFillItem(page.id, item.id);
                        setSelectedItemId(null);
                      }
                    }}
                    style={{ fontSize: `${fontSizePx}px`, color: item.color }}
                    className="block h-full w-full resize-none overflow-hidden border-0 bg-transparent p-0 font-sans leading-[1.2] outline-none"
                  />
                )}

                {item.kind === "check" && (
                  <svg viewBox="0 0 100 100" className="pointer-events-none block h-full w-full">
                    <polyline
                      points="15,54 40,80 86,20"
                      fill="none"
                      stroke={item.color}
                      strokeWidth={14}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}

                {item.kind === "cross" && (
                  <svg viewBox="0 0 100 100" className="pointer-events-none block h-full w-full">
                    <line
                      x1="20"
                      y1="20"
                      x2="80"
                      y2="80"
                      stroke={item.color}
                      strokeWidth={14}
                      strokeLinecap="round"
                    />
                    <line
                      x1="80"
                      y1="20"
                      x2="20"
                      y2="80"
                      stroke={item.color}
                      strokeWidth={14}
                      strokeLinecap="round"
                    />
                  </svg>
                )}

                {item.kind === "signature-vector" && (
                  <SignatureVectorSvg strokes={item.strokes} color={item.color} />
                )}

                {item.kind === "signature-image" && (
                  <SignatureImage pngBytes={item.pngBytes} alt="Placed signature" />
                )}

                {isSelected && (
                  <button
                    type="button"
                    aria-label="Resize item"
                    onPointerDown={(e) => beginItemDrag(e, item, "resize")}
                    onPointerMove={handleItemPointerMove}
                    onPointerUp={commitItemDrag}
                    onPointerCancel={() => setDragState(null)}
                    style={{ WebkitUserSelect: "none", userSelect: "none" }}
                    className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-cobalt shadow-sm"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {modalSlot && (
        <SignatureModal
          slot={modalSlot}
          defaultColor={inkColor}
          onConfirm={(sig, remember) => {
            onSaveSignature(sig, remember);
            if (sig.slot === "initials") setActiveInitId(sig.id);
            else setActiveSigId(sig.id);
            const pending = pendingSigSlotRef.current;
            pendingSigSlotRef.current = null;
            setModalSlot(null);
            if (pending?.targetWidget) {
              placeSignatureInRect(sig, fitSigInsideWidget(pending.targetWidget, sig.aspectRatio));
            } else {
              setTool(sig.slot);
              setLiveMsg(
                sig.slot === "initials"
                  ? "Initials ready. Click or tap the page to place."
                  : "Signature ready. Click or tap the page to place."
              );
            }
          }}
          onCancel={() => {
            pendingSigSlotRef.current = null;
            setModalSlot(null);
          }}
        />
      )}
    </div>
  );
}
