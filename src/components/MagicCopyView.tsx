import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ScanText,
  Sigma,
  Table2,
  Type,
  X,
} from "lucide-react";
import { getCachedPdfDoc } from "../pdf/pdfjs";
import { srcToView, totalRotation, viewToSrc, visiblePageSize } from "../pdf/coords";
import { extractPageImagesInWorker } from "../pdf/liteparseClient";
import {
  copyCanvasAsPngToClipboard,
  copyTextToClipboard,
  downloadCanvas,
  downloadRawBytes,
  estimateSnapshotPixels,
  extractRegionTextAndMarkdown,
  renderRegionSnapshotCanvas,
} from "../pdf/magicCopy";
import {
  collectRegionWords,
  extractTableFromRegion,
  findOverlappingTableBlock,
  formatTable,
  type EditableTable,
  type RegionWord,
  type TableFormat,
} from "../table/tableExtractor";
import {
  buildEquationSvg,
  copyCanvasPng,
  copyEquationForWord,
  formatLatexForCopy,
  renderLatexToMathML,
  type LatexWrap,
} from "../math/equationClipboard";
import { isModelPackCached } from "../ml/modelStore";
import { toExactArrayBuffer } from "../util/bytes";
import { recognizeFormulaInWorker } from "../ml/mlClient";
import { runRegionOcrOnCanvas } from "../pdf/ocrRunner";
import { ModelConsentModal } from "./ModelConsentModal";
import { TableEditorModal } from "./TableEditorModal";
import { isNativeDialogOpen } from "./useNativeDialog";
import {
  DrawMoveToggle,
  touchPointerCount,
  useNarrowScreen,
  useSecondTouchCancels,
  useTouchScreen,
} from "./TouchControls";
import type { ModelPackId } from "../ml/modelRegistry";
import type { ExtractedPageImage, PageRef, SourceFile, SrcRect, ToastTone } from "../state/types";

interface MagicCopyViewProps {
  page: PageRef;
  source: SourceFile;
  zoom: number;
  onToast: (msg: string, tone?: ToastTone) => void;
}

type PopoverTab = "text" | "table" | "equation" | "image";
type TextFormat = "text" | "markdown";
type ImgResolution = "original" | "150" | "300";

interface ActiveBox {
  srcRect: SrcRect;
  kind: "region" | "embedded";
  embedded?: ExtractedPageImage;
}

export function MagicCopyView({ page, source, zoom, onToast }: MagicCopyViewProps) {
  const geom = source.pages[page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const visSize = visiblePageSize(geom.box, page.crop, effRot);
  const parsedPage = source.liteParsePages.get(page.sourcePageIndex);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  // Touch: one finger draws (or moves the page, in Move), two fingers move and zoom (see
  // usePinchZoom). On phones the result panel is a sheet along the bottom of the screen.
  const touchScreen = useTouchScreen();
  const narrow = useNarrowScreen();
  const [panMode, setPanMode] = useState(false);
  const [sheetHost, setSheetHost] = useState<HTMLDivElement | null>(null);

  const [embeddedImages, setEmbeddedImages] = useState<ExtractedPageImage[]>([]);
  const [hoveredImgId, setHoveredImgId] = useState<string | null>(null);

  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [activeBox, setActiveBox] = useState<ActiveBox | null>(null);

  const [tab, setTab] = useState<PopoverTab>("text");
  const [textFormat, setTextFormat] = useState<TextFormat>(() => {
    try {
      const saved = localStorage.getItem("pdfdoco-magic-copy-format");
      return saved === "markdown" ? "markdown" : "text";
    } catch {
      return "text";
    }
  });
  const [showPreview, setShowPreview] = useState(false);
  const [editedText, setEditedText] = useState("");
  const [copiedFlag, setCopiedFlag] = useState(false);

  const [tableFormat, setTableFormat] = useState<TableFormat>("csv");
  const [tableEditorState, setTableEditorState] = useState<{
    table: EditableTable;
    cropUrl: string;
    words: RegionWord[];
  } | null>(null);

  const [equationLatex, setEquationLatex] = useState("");
  const [equationWrap, setEquationWrap] = useState<LatexWrap>("plain");
  const [equationTruncated, setEquationTruncated] = useState(false);
  const [equationBusy, setEquationBusy] = useState(false);
  const [equationConfidence, setEquationConfidence] = useState<number | null>(null);

  const [pendingConsent, setPendingConsent] = useState<{
    packId: ModelPackId;
    action: "ocr" | "equation";
  } | null>(null);

  const [imgRes, setImgRes] = useState<ImgResolution>("150");
  const [imgBg, setImgBg] = useState<"white" | "transparent">("white");
  const [dlFormat, setDlFormat] = useState<"png" | "webp">("png");
  const [isBusy, setIsBusy] = useState(false);

  // Render high-res base page (with Clean Scan, Crop, and Rotation)
  useEffect(() => {
    if (source.kind !== "pdf" && !page.cleanScan) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    import("../pdf/renderPage")
      .then(({ renderWorkspacePageToCanvas }) => {
        if (cancelled) return;
        return renderWorkspacePageToCanvas(page, source, canvas, {
          targetWidth: Math.round(760 * zoom),
          background: "#ffffff",
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [source, page, zoom]);

  useEffect(() => {
    if (source.kind !== "image" || page.cleanScan) {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([toExactArrayBuffer(source.bytes)], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [source, page.cleanScan]);

  // Lazily extract embedded images for THIS page only
  useEffect(() => {
    setActiveBox(null);
    setEmbeddedImages([]);
    if (source.kind !== "pdf") return;
    let cancelled = false;
    extractPageImagesInWorker(
      source.bytes,
      page.sourcePageIndex,
      geom.intrinsicRotation,
      source.password
    )
      .then((imgs) => {
        if (!cancelled) setEmbeddedImages(imgs);
      })
      .catch(() => {
        // Silent fallback — drag snapshot still works
      });
    return () => {
      cancelled = true;
    };
  }, [source.id, source.kind, source.bytes, source.password, page.sourcePageIndex, geom.intrinsicRotation]);

  // Extract region text + markdown whenever activeBox changes
  const regionText = useMemo(() => {
    if (!activeBox) return null;
    const pageLinks = source.links?.[page.sourcePageIndex] ?? [];
    return extractRegionTextAndMarkdown(parsedPage, activeBox.srcRect, pageLinks);
  }, [activeBox, parsedPage, source.links, page.sourcePageIndex]);

  useEffect(() => {
    if (!regionText) return;
    setEditedText(textFormat === "markdown" ? regionText.markdown : regionText.plainText);
  }, [regionText, textFormat]);

  const selectFormat = (fmt: TextFormat) => {
    setTextFormat(fmt);
    try {
      localStorage.setItem("pdfdoco-magic-copy-format", fmt);
    } catch {
      // ignore
    }
  };

  const handleCopyText = async () => {
    if (!editedText.trim()) return;
    try {
      await copyTextToClipboard(editedText);
      setCopiedFlag(true);
      onToast(
        textFormat === "markdown" ? "Copied Markdown to clipboard" : "Copied text to clipboard",
        "success"
      );
      window.setTimeout(() => setCopiedFlag(false), 1500);
    } catch {
      onToast("Clipboard write blocked by browser", "error");
    }
  };

  // Keyboard shortcuts inside Magic Copy popover: Enter / Ctrl+C copies text immediately, Esc closes
  useEffect(() => {
    if (!activeBox) return;
    const onKey = (e: KeyboardEvent) => {
      if (isNativeDialogOpen()) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        setActiveBox(null);
      } else if (
        tab === "text" &&
        !showPreview &&
        (e.key === "Enter" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c"))
      ) {
        if (editedText.trim()) {
          e.preventDefault();
          void handleCopyText();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const handleCopyImage = async () => {
    if (!activeBox) return;
    setIsBusy(true);
    try {
      const pdfDoc = source.kind === "pdf" ? getCachedPdfDoc(source.id) : undefined;
      if (imgRes === "original" && activeBox.embedded) {
        const blob = new Blob([toExactArrayBuffer(activeBox.embedded.bytes)], {
          type: `image/${activeBox.embedded.format === "jpg" ? "jpeg" : activeBox.embedded.format}`,
        });
        const bitmap = await createImageBitmap(blob);
        const c = document.createElement("canvas");
        c.width = bitmap.width;
        c.height = bitmap.height;
        c.getContext("2d")!.drawImage(bitmap, 0, 0);
        bitmap.close();
        const res = await copyCanvasAsPngToClipboard(c, `${activeBox.embedded.name}.png`);
        c.width = 0;
        c.height = 0;
        onToast(
          res === "copied" ? "Copied image (PNG) to clipboard" : "Downloaded PNG (clipboard unavailable)",
          "success"
        );
      } else {
        const dpi = imgRes === "300" ? 300 : 150;
        const { canvas } = await renderRegionSnapshotCanvas(
          pdfDoc,
          source,
          page,
          activeBox.srcRect,
          dpi,
          imgBg
        );
        const res = await copyCanvasAsPngToClipboard(canvas);
        canvas.width = 0;
        canvas.height = 0;
        onToast(
          res === "copied" ? "Copied snapshot to clipboard" : "Downloaded PNG (clipboard unavailable)",
          "success"
        );
      }
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 1500);
    } catch (err: unknown) {
      onToast(`Image copy failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadImage = async () => {
    if (!activeBox) return;
    setIsBusy(true);
    try {
      if (imgRes === "original" && activeBox.embedded) {
        const ext = activeBox.embedded.format === "jpeg" ? "jpg" : activeBox.embedded.format;
        const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
        downloadRawBytes(activeBox.embedded.bytes, `page-${page.sourcePageIndex + 1}-image.${ext}`, mime);
        onToast("Downloaded original image", "success");
      } else {
        const dpi = imgRes === "300" ? 300 : 150;
        const pdfDoc = source.kind === "pdf" ? getCachedPdfDoc(source.id) : undefined;
        const { canvas } = await renderRegionSnapshotCanvas(
          pdfDoc,
          source,
          page,
          activeBox.srcRect,
          dpi,
          imgBg
        );
        await downloadCanvas(canvas, `page-${page.sourcePageIndex + 1}-crop.${dlFormat}`, dlFormat);
        canvas.width = 0;
        canvas.height = 0;
        onToast(`Downloaded ${dlFormat.toUpperCase()} snapshot`, "success");
      }
    } catch (err: unknown) {
      onToast(`Download failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsBusy(false);
    }
  };

  const pointerToNorm = (clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const cancelDrag = () => {
    setDragStart(null);
    setDragCurrent(null);
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-magic-popover]")) return;
    if (e.pointerType === "touch") {
      // A second finger means move or zoom, not a box.
      if (touchPointerCount() > 1) return cancelDrag();
      if (panMode) return;
    }
    // The current box stays until this drag makes a new one or ends as a tap, so starting a
    // two-finger zoom doesn't throw it away.
    const pt = pointerToNorm(e.clientX, e.clientY);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!dragStart) return;
    // Keep the drag when the pointer leaves the page. Captured only once it moves, so a
    // plain click still reaches an embedded image's button.
    const stage = stageRef.current;
    if (stage && !stage.hasPointerCapture(e.pointerId)) {
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        // pointer already gone
      }
    }
    setDragCurrent(pointerToNorm(e.clientX, e.clientY));
  };

  useSecondTouchCancels(dragStart !== null, cancelDrag);

  const detectedTable = useMemo(() => {
    if (!activeBox || activeBox.kind !== "region") return null;
    const hit = findOverlappingTableBlock(parsedPage, activeBox.srcRect);
    if (!hit) return null;
    return extractTableFromRegion(parsedPage, page.ocrOverlay, activeBox.srcRect);
  }, [activeBox, parsedPage, page.ocrOverlay]);

  const makeRegionCanvas = async (dpi: 150 | 300 = 300, bg: "white" | "transparent" = "white") => {
    if (!activeBox) throw new Error("No region selected");
    const pdfDoc = source.kind === "pdf" ? getCachedPdfDoc(source.id) : undefined;
    const { canvas } = await renderRegionSnapshotCanvas(pdfDoc, source, page, activeBox.srcRect, dpi, bg);
    return canvas;
  };

  const handleRunRegionOcr = async () => {
    if (!activeBox) return;
    const cached = await isModelPackCached("pp-ocrv6-tiny");
    if (!cached) {
      setPendingConsent({ packId: "pp-ocrv6-tiny", action: "ocr" });
      return;
    }
    setIsBusy(true);
    try {
      const c = await makeRegionCanvas(300, "white");
      try {
        const res = await runRegionOcrOnCanvas(c, "pp-ocrv6-tiny");
        setEditedText(res.plainText);
        setShowPreview(true);
        onToast(
          res.plainText ? "Region OCR complete — review and copy" : "No text detected in region",
          res.plainText ? "success" : "info"
        );
      } finally {
        c.width = 0;
        c.height = 0;
      }
    } catch (err: unknown) {
      onToast(`Region OCR failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleOpenTableEditor = async () => {
    if (!activeBox) return;
    setIsBusy(true);
    try {
      const table = extractTableFromRegion(parsedPage, page.ocrOverlay, activeBox.srcRect);
      const { words } = collectRegionWords(parsedPage, page.ocrOverlay, activeBox.srcRect);
      const c = await makeRegionCanvas(150, "white");
      const cropUrl = c.toDataURL("image/png");
      c.width = 0;
      c.height = 0;
      setTableEditorState({ table, cropUrl, words });
    } catch (err: unknown) {
      onToast(`Could not open Table editor: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleRecognizeEquation = async () => {
    if (!activeBox) return;
    const cached = await isModelPackCached("pix2text-mfr-int8");
    if (!cached) {
      setPendingConsent({ packId: "pix2text-mfr-int8", action: "equation" });
      return;
    }
    setEquationBusy(true);
    setEquationTruncated(false);
    try {
      const c = await makeRegionCanvas(300, "white");
      try {
        const blob = await new Promise<Blob>((resolve, reject) =>
          c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))), "image/png")
        );
        const res = await recognizeFormulaInWorker(new Uint8Array(await blob.arrayBuffer()));
        if (res.truncated || !res.latex.trim()) {
          setEquationTruncated(true);
          setEquationLatex("");
          setEquationConfidence(null);
        } else {
          setEquationLatex(res.latex);
          setEquationConfidence(res.confidence);
        }
      } finally {
        c.width = 0;
        c.height = 0;
      }
    } catch (err: unknown) {
      onToast(`Equation OCR failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setEquationBusy(false);
    }
  };

  const onStagePointerUp = () => {
    if (!dragStart || !dragCurrent) return;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    setDragStart(null);
    setDragCurrent(null);

    if (w < 0.015 || h < 0.015) {
      // A tap: clears the box. A tap on an embedded image then selects it (its click runs next).
      setActiveBox(null);
      return;
    }
    const srcRect = viewToSrc({ x, y, width: w, height: h }, geom.box, page.crop, effRot);
    setActiveBox({ srcRect, kind: "region" });
    setEquationLatex("");
    setEquationTruncated(false);
    setEquationConfidence(null);
    const hasTable = Boolean(findOverlappingTableBlock(parsedPage, srcRect));
    setTab(hasTable ? "table" : "text");
    setImgRes("150");
    setShowPreview(false);
  };

  const dragViewRect =
    dragStart && dragCurrent
      ? {
          x: Math.min(dragStart.x, dragCurrent.x),
          y: Math.min(dragStart.y, dragCurrent.y),
          width: Math.abs(dragCurrent.x - dragStart.x),
          height: Math.abs(dragCurrent.y - dragStart.y),
        }
      : null;

  const activeViewRect = activeBox
    ? srcToView(activeBox.srcRect, geom.box, page.crop, effRot)
    : null;

  const resPx = useMemo(() => {
    if (!activeBox) return { widthPx: 0, heightPx: 0 };
    if (imgRes === "original" && activeBox.embedded) {
      return {
        widthPx: activeBox.embedded.pixelWidth,
        heightPx: activeBox.embedded.pixelHeight,
      };
    }
    return estimateSnapshotPixels(source, page, activeBox.srcRect, imgRes === "300" ? 300 : 150);
  }, [activeBox, imgRes, source, page]);

  const equationPreviewHtml = useMemo(
    () => (equationLatex.trim() ? renderLatexToMathML(equationLatex, true) : ""),
    [equationLatex]
  );

  // On phones, make room below the page and scroll the box clear of the bottom sheet.
  useEffect(() => {
    if (!narrow || !activeBox) return;
    const raf = requestAnimationFrame(() => {
      const scroller = scrollerRef.current;
      const box = stageRef.current?.querySelector<HTMLElement>("[data-active-box]");
      const sheet = sheetHost?.firstElementChild as HTMLElement | null;
      if (!scroller || !box || !sheet) return;
      const b = box.getBoundingClientRect();
      const sheetTop = sheet.getBoundingClientRect().top;
      const scrollerTop = scroller.getBoundingClientRect().top;
      const overlap = b.bottom + 12 - sheetTop;
      if (overlap > 0) scroller.scrollTop += Math.min(overlap, b.top - scrollerTop - 8);
    });
    return () => cancelAnimationFrame(raf);
  }, [narrow, activeBox, sheetHost]);

  const placePopover = (el: ReactElement) => (narrow && sheetHost ? createPortal(el, sheetHost) : el);

  // Keep popover anchored inside the page frame
  const popoverStyle: React.CSSProperties = activeViewRect
    ? {
        left: `${Math.min(Math.max(2, activeViewRect.x * 100), 54)}%`,
        top:
          activeViewRect.y + activeViewRect.height < 0.7
            ? `${(activeViewRect.y + activeViewRect.height) * 100 + 1.5}%`
            : `${Math.max(2, activeViewRect.y * 100 - 28)}%`,
      }
    : {};

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-center gap-2 px-3 pt-3">
        <p
          className={`border border-line bg-sheet px-3 py-1 text-xs text-ink-soft shadow-sm ${
            touchScreen ? "min-w-0 flex-1 rounded-panel sm:flex-none" : "rounded-full text-center"
          }`}
        >
          {touchScreen && panMode ? (
            <>
              One finger moves the page. Tap <strong className="text-ink">Draw</strong> to select.
            </>
          ) : touchScreen ? (
            <>
              Drag over what to copy. Two fingers move and zoom.
            </>
          ) : (
            <>
              Drag a box to copy <strong className="text-ink">text, tables, equations, or images</strong>
              {embeddedImages.length > 0 ? " — or click any embedded image for original quality." : "."}
            </>
          )}
        </p>
        {touchScreen && <DrawMoveToggle panMode={panMode} onChange={setPanMode} />}
      </div>

      <div
        ref={scrollerRef}
        data-page-scroller
        className={`flex flex-1 touch-pan-x touch-pan-y flex-col overflow-auto p-3 sm:p-6 ${
          narrow && activeBox ? "pb-[60vh]" : ""
        }`}
      >
        <div
          ref={stageRef}
          data-page-frame
          data-draw-surface={panMode ? undefined : ""}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={cancelDrag}
          className={`relative mx-auto shrink-0 select-none rounded-panel border border-line bg-white shadow-lg ${
            panMode ? "" : "cursor-crosshair touch-none"
          }`}
          style={{ width: `${Math.round(760 * zoom)}px`, aspectRatio: `${visSize.width} / ${visSize.height}` }}
        >
          {source.kind === "pdf" || page.cleanScan ? (
            <canvas ref={canvasRef} className="pointer-events-none block h-full w-full" />
          ) : imgUrl ? (
            <img
              src={imgUrl}
              alt={source.name}
              draggable={false}
              style={{ transform: `rotate(${page.rotation}deg)` }}
              className="pointer-events-none block h-full w-full object-contain"
            />
          ) : null}

          {/* Soft hover outlines on embedded raster images */}
          {embeddedImages.map((img) => {
            const vr = srcToView(img.rect, geom.box, page.crop, effRot);
            const isHov = hoveredImgId === img.id;
            return (
              <button
                key={img.id}
                type="button"
                onMouseEnter={() => setHoveredImgId(img.id)}
                onMouseLeave={() => setHoveredImgId((prev) => (prev === img.id ? null : prev))}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveBox({ srcRect: img.rect, kind: "embedded", embedded: img });
                  setTab("image");
                  setImgRes("original");
                }}
                aria-label={`Select embedded image ${img.pixelWidth} by ${img.pixelHeight} pixels`}
                style={{
                  left: `${vr.x * 100}%`,
                  top: `${vr.y * 100}%`,
                  width: `${vr.width * 100}%`,
                  height: `${vr.height * 100}%`,
                }}
                className={`absolute transition-colors ${
                  isHov
                    ? "border-2 border-cobalt bg-cobalt-subtle/20"
                    : "border border-dashed border-transparent hover:border-cobalt/60"
                }`}
              >
                {isHov && (
                  <span className="tabular absolute left-1.5 top-1.5 rounded-control bg-sheet/95 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink shadow-sm">
                    {img.pixelWidth}×{img.pixelHeight} px
                  </span>
                )}
              </button>
            );
          })}

          {/* Live drag rectangle */}
          {dragViewRect && (
            <div
              className="pointer-events-none absolute border-2 border-cobalt bg-cobalt-subtle/40"
              style={{
                left: `${dragViewRect.x * 100}%`,
                top: `${dragViewRect.y * 100}%`,
                width: `${dragViewRect.width * 100}%`,
                height: `${dragViewRect.height * 100}%`,
              }}
            />
          )}

          {/* Selected active box (hidden while a new one is drawn) */}
          {activeViewRect && !dragViewRect && (
            <div
              data-active-box
              className="pointer-events-none absolute border-2 border-cobalt bg-cobalt-subtle/25"
              style={{
                left: `${activeViewRect.x * 100}%`,
                top: `${activeViewRect.y * 100}%`,
                width: `${activeViewRect.width * 100}%`,
                height: `${activeViewRect.height * 100}%`,
              }}
            />
          )}

          {/* Magic Copy popover (z-60): anchored to the box, or a bottom sheet on phones */}
          {activeBox && !dragViewRect && placePopover(
            <div
              data-magic-popover
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={narrow ? undefined : popoverStyle}
              className={`z-60 cursor-default border border-line bg-sheet p-2.5 shadow-xl ${
                narrow
                  ? "fixed inset-x-2 bottom-2 max-h-[55vh] overflow-y-auto rounded-panel"
                  : "absolute w-[340px] rounded-panel"
              }`}
            >
              <div className="mb-2 flex items-center justify-between gap-1">
                <div className="flex rounded-control border border-line bg-page p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTab("text")}
                    className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-medium ${
                      tab === "text" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    <Type className="h-3 w-3" />
                    Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("table")}
                    className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-medium ${
                      tab === "table" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    <Table2 className="h-3 w-3" />
                    Table
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("equation");
                      if (!equationLatex && !equationBusy && !equationTruncated) {
                        void handleRecognizeEquation();
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-medium ${
                      tab === "equation" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    <Sigma className="h-3 w-3" />
                    Math
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("image")}
                    className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-medium ${
                      tab === "image" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    <ImageIcon className="h-3 w-3" />
                    Image
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveBox(null)}
                  aria-label="Close popover"
                  className="rounded-control p-1 text-ink-soft hover:bg-cobalt-subtle hover:text-ink coarse:p-2"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {tab === "text" && (
                <div className="space-y-2">
                  {regionText?.isSparse && !editedText.trim() ? (
                    <div className="space-y-2 rounded-control bg-near-bg px-2.5 py-2 text-[11px] leading-snug text-near">
                      <p>No native text found in this box.</p>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRunRegionOcr()}
                          className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-control bg-cobalt px-2 text-[11px] font-semibold text-white hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
                        >
                          <ScanText className="h-3 w-3" />
                          {isBusy ? "Running OCR..." : "Run local OCR"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab("image")}
                          className="inline-flex h-7 items-center rounded-control border border-near/50 px-2 font-medium hover:bg-near/10"
                        >
                          Image
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex rounded-control border border-line bg-page p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => selectFormat("text")}
                            className={`rounded-[2px] px-2 py-0.5 font-medium ${
                              textFormat === "text"
                                ? "bg-sheet text-ink shadow-sm"
                                : "text-ink-soft"
                            }`}
                          >
                            Plain text
                          </button>
                          <button
                            type="button"
                            onClick={() => selectFormat("markdown")}
                            className={`rounded-[2px] px-2 py-0.5 font-medium ${
                              textFormat === "markdown"
                                ? "bg-sheet text-ink shadow-sm"
                                : "text-ink-soft"
                            }`}
                          >
                            Markdown
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowPreview((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 text-[11px] text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
                        >
                          {showPreview ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                          Preview
                        </button>
                      </div>

                      {showPreview && (
                        <textarea
                          rows={4}
                          value={editedText}
                          onChange={(e) => setEditedText(e.target.value)}
                          className="w-full resize-y rounded-control border border-line bg-page p-2 font-mono text-[11px] text-ink outline-none focus:border-cobalt"
                        />
                      )}

                      <button
                        type="button"
                        onClick={() => void handleCopyText()}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-control bg-cobalt text-xs font-semibold text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
                      >
                        {copiedFlag ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedFlag ? "Copied!" : `Copy ${textFormat === "markdown" ? "Markdown" : "text"}`}
                      </button>
                    </>
                  )}
                </div>
              )}

              {tab === "table" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-ink">
                      {detectedTable
                        ? `Table (${detectedTable.rows.length}×${detectedTable.rows[0]?.length ?? 1})`
                        : "Extract as table"}
                    </span>
                    <div className="flex rounded-control border border-line bg-page p-0.5 text-[10px]">
                      {(["csv", "markdown", "latex", "html"] as TableFormat[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTableFormat(f)}
                          className={`rounded-[2px] px-1.5 py-0.5 font-medium uppercase ${
                            tableFormat === f ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"
                          }`}
                        >
                          {f === "markdown" ? "MD" : f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const t = extractTableFromRegion(parsedPage, page.ocrOverlay, activeBox.srcRect);
                        try {
                          await copyTextToClipboard(formatTable(t, tableFormat));
                          onToast(`Copied table as ${tableFormat.toUpperCase()}`, "success");
                        } catch {
                          onToast("Clipboard write blocked by browser", "error");
                        }
                      }}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-control bg-cobalt text-xs font-semibold text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy {tableFormat === "markdown" ? "MD" : tableFormat.toUpperCase()}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleOpenTableEditor()}
                      className="inline-flex h-8 items-center rounded-control border border-line px-2.5 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt disabled:opacity-50"
                    >
                      Edit &amp; fix
                    </button>
                  </div>
                </div>
              )}

              {tab === "equation" && (
                <div className="space-y-2">
                  {equationBusy ? (
                    <p className="py-3 text-center text-xs text-ink-soft">Reading the equation on this device...</p>
                  ) : equationTruncated ? (
                    <p className="rounded-control bg-near-bg px-2.5 py-2 text-[11px] text-near">
                      Couldn&apos;t read an equation here. Draw the box tightly around one equation,
                      or type the LaTeX below.
                    </p>
                  ) : equationConfidence !== null && equationConfidence < 0.75 ? (
                    <p className="rounded-control bg-near-bg px-2.5 py-2 text-[11px] text-near">
                      The reader wasn&apos;t sure about this one. Check it against the page before
                      you copy.
                    </p>
                  ) : null}

                  {equationPreviewHtml && (
                    <div
                      className="overflow-x-auto rounded-control border border-line bg-white p-2 text-center text-sm text-[#16202B]"
                      // Temml outputs sanitized Presentation MathML
                      dangerouslySetInnerHTML={{ __html: equationPreviewHtml }}
                    />
                  )}

                  <textarea
                    rows={2}
                    value={equationLatex}
                    onChange={(e) => {
                      setEquationLatex(e.target.value);
                      setEquationTruncated(false);
                    }}
                    placeholder="LaTeX expression (e.g. \frac{a}{b})"
                    aria-label="Editable LaTeX equation"
                    className="w-full resize-y rounded-control border border-line bg-page p-1.5 font-mono text-[11px] text-ink outline-none focus:border-cobalt"
                  />

                  <div className="flex items-center justify-between text-[10px]">
                    <div className="flex rounded-control border border-line bg-page p-0.5">
                      {(
                        [
                          ["plain", "Plain"],
                          ["inline", "$...$"],
                          ["display", "$$...$$"],
                        ] as const
                      ).map(([w, lbl]) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setEquationWrap(w)}
                          className={`rounded-[2px] px-1.5 py-0.5 font-mono ${
                            equationWrap === w ? "bg-sheet font-semibold text-ink shadow-sm" : "text-ink-soft"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRecognizeEquation()}
                      className="text-cobalt hover:underline"
                    >
                      Re-read
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!equationLatex.trim()}
                      onClick={async () => {
                        await copyTextToClipboard(formatLatexForCopy(equationLatex, equationWrap));
                        onToast("Copied LaTeX", "success");
                      }}
                      className="inline-flex h-7 items-center justify-center gap-1 rounded-control bg-cobalt text-[11px] font-semibold text-white hover:bg-cobalt-hover disabled:opacity-40 dark:text-[#0F141A]"
                    >
                      <Copy className="h-3 w-3" />
                      Copy LaTeX
                    </button>
                    <button
                      type="button"
                      disabled={!equationLatex.trim()}
                      onClick={async () => {
                        await copyEquationForWord(equationLatex, true);
                        onToast("Copied native Word equation (MathML)", "success");
                      }}
                      className="inline-flex h-7 items-center justify-center rounded-control border border-cobalt bg-cobalt-subtle text-[11px] font-medium text-cobalt hover:bg-cobalt/20 disabled:opacity-40"
                    >
                      Copy for Word
                    </button>
                    <button
                      type="button"
                      title="Google Docs does not support pasting native MathML equations yet, so this copies a crisp high-DPI transparent PNG."
                      onClick={async () => {
                        const c = await makeRegionCanvas(300, "transparent");
                        const res = await copyCanvasPng(c, "equation.png");
                        c.width = 0;
                        c.height = 0;
                        onToast(
                          res === "copied"
                            ? "Copied transparent PNG for Google Docs"
                            : "Downloaded equation.png for Google Docs",
                          "success"
                        );
                      }}
                      className="inline-flex h-7 items-center justify-center rounded-control border border-line text-[11px] font-medium text-ink hover:border-cobalt hover:text-cobalt"
                    >
                      Google Docs PNG
                    </button>
                    <button
                      type="button"
                      disabled={!equationLatex.trim()}
                      onClick={() => {
                        const svg = buildEquationSvg(equationLatex, true);
                        downloadRawBytes(new TextEncoder().encode(svg), "equation.svg", "image/svg+xml");
                        onToast("Downloaded equation.svg", "success");
                      }}
                      className="inline-flex h-7 items-center justify-center gap-1 rounded-control border border-line text-[11px] font-medium text-ink hover:border-cobalt hover:text-cobalt disabled:opacity-40"
                    >
                      <Download className="h-3 w-3" />
                      SVG
                    </button>
                  </div>
                  <p className="text-[10px] text-ink-soft">
                    Google Docs doesn&apos;t accept pasted MathML yet — use the PNG button for Docs/Slides.
                  </p>
                </div>
              )}

              {tab === "image" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex rounded-control border border-line bg-page p-0.5 text-[11px]">
                      {activeBox.embedded && (
                        <button
                          type="button"
                          onClick={() => setImgRes("original")}
                          className={`rounded-[2px] px-1.5 py-0.5 font-medium ${
                            imgRes === "original" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"
                          }`}
                        >
                          Original
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setImgRes("150")}
                        className={`rounded-[2px] px-1.5 py-0.5 font-medium ${
                          imgRes === "150" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"
                        }`}
                      >
                        150 DPI
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgRes("300")}
                        className={`rounded-[2px] px-1.5 py-0.5 font-medium ${
                          imgRes === "300" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"
                        }`}
                      >
                        300 DPI
                      </button>
                    </div>
                    <span className="tabular font-mono text-[10px] text-ink-soft">
                      {resPx.widthPx}×{resPx.heightPx}
                    </span>
                  </div>

                  {imgRes !== "original" && (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-ink-soft">Background</span>
                      <div className="flex rounded-control border border-line bg-page p-0.5">
                        <button
                          type="button"
                          onClick={() => setImgBg("white")}
                          className={`rounded-[2px] px-1.5 py-0.5 ${
                            imgBg === "white" ? "bg-sheet font-medium text-ink shadow-sm" : "text-ink-soft"
                          }`}
                        >
                          White
                        </button>
                        <button
                          type="button"
                          onClick={() => setImgBg("transparent")}
                          className={`rounded-[2px] px-1.5 py-0.5 ${
                            imgBg === "transparent"
                              ? "bg-sheet font-medium text-ink shadow-sm"
                              : "text-ink-soft"
                          }`}
                        >
                          Transparent
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleCopyImage()}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-control bg-cobalt text-xs font-semibold text-white hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy PNG
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDownloadImage()}
                      className="inline-flex h-8 items-center justify-center gap-1 rounded-control border border-line px-2.5 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {imgRes === "original" ? activeBox.embedded?.format.toUpperCase() : dlFormat.toUpperCase()}
                    </button>
                  </div>

                  {imgRes !== "original" && (
                    <div className="flex justify-end gap-1 font-mono text-[10px] text-ink-soft">
                      <span>Download as:</span>
                      <button
                        type="button"
                        onClick={() => setDlFormat("png")}
                        className={dlFormat === "png" ? "font-semibold text-cobalt underline" : ""}
                      >
                        PNG
                      </button>
                      <span>/</span>
                      <button
                        type="button"
                        onClick={() => setDlFormat("webp")}
                        className={dlFormat === "webp" ? "font-semibold text-cobalt underline" : ""}
                      >
                        WebP
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div ref={setSheetHost} />

      {tableEditorState && (
        <TableEditorModal
          initialTable={tableEditorState.table}
          cropImageUrl={tableEditorState.cropUrl}
          cropCanvasFactory={() => makeRegionCanvas(300, "white")}
          initialWords={tableEditorState.words}
          onClose={() => setTableEditorState(null)}
          onToast={onToast}
        />
      )}

      {pendingConsent && (
        <ModelConsentModal
          packId={pendingConsent.packId}
          onReady={() => {
            const action = pendingConsent.action;
            setPendingConsent(null);
            if (action === "ocr") void handleRunRegionOcr();
            else void handleRecognizeEquation();
          }}
          onCancel={() => setPendingConsent(null)}
        />
      )}
    </div>
  );
}
