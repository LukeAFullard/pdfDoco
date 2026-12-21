import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Eye, EyeOff, Image as ImageIcon, Type, X } from "lucide-react";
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
import type { ExtractedPageImage, PageRef, SourceFile, SrcRect, ToastTone } from "../state/types";

interface MagicCopyViewProps {
  page: PageRef;
  source: SourceFile;
  zoom: number;
  onToast: (msg: string, tone?: ToastTone) => void;
}

type PopoverTab = "text" | "image";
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
  const [imgUrl, setImgUrl] = useState<string | null>(null);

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
    const blob = new Blob([source.bytes.buffer as ArrayBuffer], {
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
        const blob = new Blob([activeBox.embedded.bytes.buffer as ArrayBuffer], {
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

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-magic-popover]")) return;
    const pt = pointerToNorm(e.clientX, e.clientY);
    setDragStart(pt);
    setDragCurrent(pt);
    setActiveBox(null);
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!dragStart) return;
    setDragCurrent(pointerToNorm(e.clientX, e.clientY));
  };

  const onStagePointerUp = () => {
    if (!dragStart || !dragCurrent) return;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    setDragStart(null);
    setDragCurrent(null);

    if (w < 0.015 || h < 0.015) return; // treat as plain click, handled by embedded image button
    const srcRect = viewToSrc({ x, y, width: w, height: h }, geom.box, page.crop, effRot);
    setActiveBox({ srcRect, kind: "region" });
    setTab("text");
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

  // Keep popover anchored inside the page frame
  const popoverStyle: React.CSSProperties = activeViewRect
    ? {
        left: `${Math.min(Math.max(2, activeViewRect.x * 100), 60)}%`,
        top:
          activeViewRect.y + activeViewRect.height < 0.72
            ? `${(activeViewRect.y + activeViewRect.height) * 100 + 1.5}%`
            : `${Math.max(2, activeViewRect.y * 100 - 22)}%`,
      }
    : {};

  return (
    <div className="flex flex-1 flex-col items-center gap-3 overflow-auto p-6">
      <p className="text-xs text-ink-soft">
        Drag a box to copy <strong className="text-ink">text, Markdown, or a crisp snapshot</strong>
        {embeddedImages.length > 0 ? " — or click any embedded image for original quality." : "."}
      </p>

      <div
        ref={stageRef}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        className="relative cursor-crosshair select-none rounded-panel border border-line bg-white shadow-lg"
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

        {/* Selected active box */}
        {activeViewRect && (
          <div
            className="pointer-events-none absolute border-2 border-cobalt bg-cobalt-subtle/25"
            style={{
              left: `${activeViewRect.x * 100}%`,
              top: `${activeViewRect.y * 100}%`,
              width: `${activeViewRect.width * 100}%`,
              height: `${activeViewRect.height * 100}%`,
            }}
          />
        )}

        {/* Anchored Magic Copy popover (z-60) */}
        {activeBox && (
          <div
            data-magic-popover
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={popoverStyle}
            className="absolute z-60 w-[300px] cursor-default rounded-panel border border-line bg-sheet p-2.5 shadow-xl"
          >
            <div className="mb-2 flex items-center justify-between gap-1">
              <div className="flex rounded-control border border-line bg-page p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTab("text")}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 font-medium ${
                    tab === "text" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                  }`}
                >
                  <Type className="h-3 w-3" />
                  Text
                </button>
                <button
                  type="button"
                  onClick={() => setTab("image")}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 font-medium ${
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
                className="rounded-control p-1 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {tab === "text" ? (
              <div className="space-y-2">
                {regionText?.isSparse ? (
                  <p className="rounded-control bg-near-bg px-2.5 py-2 text-[11px] leading-snug text-near">
                    No readable text in this box. Local OCR arrives in Phase 3 — or switch to{" "}
                    <button
                      type="button"
                      onClick={() => setTab("image")}
                      className="font-semibold underline"
                    >
                      Image
                    </button>{" "}
                    to copy a crisp snapshot.
                  </p>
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
            ) : (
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
  );
}
