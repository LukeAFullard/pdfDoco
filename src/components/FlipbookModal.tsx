import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Download, X } from "lucide-react";
import {
  buildFlipbookBundle,
  buildIframeSnippet,
  estimateFlipbookBytes,
  FLIPBOOK_QUALITY_PRESETS,
  formatBytesCompact,
  isColorDark,
  prepareFlipbookPages,
  type FlipbookQuality,
} from "../flipbook/flipbookBuilder";
import { createFlipbookIndexHtml, type FlipbookPageAsset } from "../flipbook/playerTemplate";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { exportGroupsToPdfBytes, triggerDownload } from "../pdf/exportPdf";
import { exportGroupWithRedactions } from "../pdf/exportRedacted";
import { loadUnicodeFontBytes } from "../pdf/unicodeFont";
import type { CleanOptions, DocGroup, SourceFile, StampSpec, ToastTone } from "../state/types";
import { useNativeDialog } from "./useNativeDialog";

interface FlipbookModalProps {
  group: DocGroup;
  sources: Record<string, SourceFile>;
  smallerFile?: boolean;
  stamps?: StampSpec;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onEnsureSourcesParsed?: (
    sourceIds: string[]
  ) => Promise<{ sources: Record<string, SourceFile>; failed: Array<{ name: string; error: string }> }>;
  onClose: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}

const BG_SWATCHES = [
  { label: "Light", hex: "#F2F4F7" },
  { label: "Dark", hex: "#16202B" },
];

async function canvasToWebpOrJpeg(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ bytes: Uint8Array; mime: "image/webp" | "image/jpeg" }> {
  const tryBlob = (mime: "image/webp" | "image/jpeg") =>
    new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));
  const webp = await tryBlob("image/webp");
  if (webp && webp.type === "image/webp") {
    return { bytes: new Uint8Array(await webp.arrayBuffer()), mime: "image/webp" };
  }
  const jpg = await tryBlob("image/jpeg");
  if (!jpg) throw new Error("Failed to encode flipbook page image");
  return { bytes: new Uint8Array(await jpg.arrayBuffer()), mime: "image/jpeg" };
}

export function FlipbookModal({
  group,
  sources,
  smallerFile,
  stamps,
  cleanOnExport,
  onExported,
  onEnsureSourcesParsed,
  onClose,
  onToast,
}: FlipbookModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(group.name);
  const [bgColor, setBgColor] = useState("#F2F4F7");
  const [quality, setQuality] = useState<FlipbookQuality>("balanced");
  const [includeDownloadPdf, setIncludeDownloadPdf] = useState(false);
  const [includeSearchText, setIncludeSearchText] = useState(true);
  const [singleFile, setSingleFile] = useState(false);
  const [hostingUrl, setHostingUrl] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [previewPages, setPreviewPages] = useState<FlipbookPageAsset[]>([]);
  const [copiedStatus, setCopiedStatus] = useState<"" | "Copied" | "Copy failed">("");

  const copyTimerRef = useRef<number | null>(null);

  // Open as native modal dialog (handles focus trap, top layer, Esc, and focus return)
  useNativeDialog(dialogRef, onClose);

  // Light-dismiss click-outside fallback where closedby="any" is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  // Render lightweight preview pages (first 12 pages max for snappy live preview)
  useEffect(() => {
    let cancelled = false;
    const prepared = prepareFlipbookPages(group, sources).slice(0, 12);
    void (async () => {
      const out: FlipbookPageAsset[] = [];
      for (const p of prepared) {
        if (cancelled) return;
        const src = sources[p.page.sourceId];
        if (!src) continue;
        const c = document.createElement("canvas");
        try {
          await renderWorkspacePageToCanvas(p.page, src, c, {
            targetWidth: 560,
            background: "#ffffff",
            burnRedactions: true,
          });
          const dataUrl = c.toDataURL("image/jpeg", 0.72);
          out.push({
            pageNumber: p.pageNumber,
            aspectRatio: p.aspectRatio,
            src: dataUrl,
            links: p.links,
            textSpans: p.textSpans,
          });
        } catch {
          // ignore
        } finally {
          c.width = 0;
          c.height = 0;
        }
      }
      if (!cancelled) setPreviewPages(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [group, sources]);

  const previewHtml = useMemo(() => {
    if (previewPages.length === 0) return "";
    return createFlipbookIndexHtml({
      title,
      bgColor,
      isDark: isColorDark(bgColor),
      pages: previewPages,
      includeSearchText,
      includeDownloadPdf: false,
      inlineAssets: true,
    });
  }, [title, bgColor, previewPages, includeSearchText]);

  const estPdfBytes = useMemo(() => {
    if (!includeDownloadPdf) return 0;
    const usedIds = new Set(group.pages.map((p) => p.sourceId));
    return [...usedIds].reduce((sum, id) => sum + (sources[id]?.bytes.byteLength ?? 0), 0);
  }, [includeDownloadPdf, group.pages, sources]);

  const estimate = useMemo(
    () => estimateFlipbookBytes(group.pages.length, quality, singleFile, estPdfBytes),
    [group.pages.length, quality, singleFile, estPdfBytes]
  );

  const snippet = useMemo(() => buildIframeSnippet(hostingUrl), [hostingUrl]);

  const handleCopySnippet = async () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedStatus((prev) => (prev === "Copied" ? "Copied" : "Copied"));
    } catch {
      setCopiedStatus("Copy failed");
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedStatus(""), 2000);
  };

  const handleExport = async () => {
    setIsExporting(true);
    setProgress("Preparing pages...");
    try {
      const hasRedactions = group.pages.some((p) => p.redactions.length > 0);
      let latestSources = sources;
      if (onEnsureSourcesParsed && (includeSearchText || (includeDownloadPdf && hasRedactions))) {
        const ids = [...new Set(group.pages.map((p) => p.sourceId))];
        const parsed = await onEnsureSourcesParsed(ids);
        latestSources = parsed.sources;
        if (hasRedactions) {
          for (const f of parsed.failed) {
            onToast(
              `Text extraction failed for ${f.name} — redacted text cannot be verified automatically.`,
              "warning"
            );
          }
        }
      }
      const bundle = await buildFlipbookBundle({
        group,
        sources: latestSources,
        title,
        bgColor,
        quality,
        includeSearchText,
        includeDownloadPdf,
        singleFile,
        hostingUrl,
        onProgress: (cur, tot) => setProgress(`Rendering page ${cur} of ${tot}...`),
        renderPageImage: async (page, source, targetWidth, webpQuality) => {
          const c = document.createElement("canvas");
          try {
            await renderWorkspacePageToCanvas(page, source, c, {
              targetWidth,
              background: "#ffffff",
              burnRedactions: true,
            });
            return await canvasToWebpOrJpeg(c, webpQuality);
          } finally {
            c.width = 0;
            c.height = 0;
          }
        },
        buildDownloadPdfBytes: includeDownloadPdf
          ? async () => {
              if (hasRedactions) {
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
                  undefined,
                  undefined,
                  {
                    stamps,
                    clean: cleanOnExport,
                    smallerFile,
                    onProgress: (label) => setProgress(label),
                  }
                );
                if (res.check.status === "elsewhere") {
                  onToast(
                    "Note: redacted text still appears unredacted on other pages inside the bundled PDF.",
                    "warning"
                  );
                }
                return res.bytes;
              }
              const res = await exportGroupsToPdfBytes([group], latestSources, {
                stamps,
                clean: cleanOnExport,
                smallerFile,
                onProgress: (label) => setProgress(label),
              });
              return res.bytes;
            }
          : undefined,
      });
      triggerDownload(bundle.bytes, bundle.filename, bundle.mime);
      onExported?.();
      onToast(`Exported ${bundle.filename}`, "success");
    } catch (err: unknown) {
      onToast(`Flipbook export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsExporting(false);
      setProgress(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="flipbook-modal-title"
      className="m-0 h-screen max-h-none w-screen max-w-none bg-transparent p-0 sm:m-auto sm:h-[90vh] sm:w-[95vw] sm:max-w-[1280px] sm:rounded-panel"
    >
      <div className="flex h-full flex-col overflow-hidden border border-line bg-sheet text-ink shadow-2xl sm:rounded-panel">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h1 id="flipbook-modal-title" className="text-sm font-semibold text-ink">
            Flipbook Builder — <span className="font-normal text-ink-soft">{group.name}</span>
          </h1>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close flipbook builder"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Live interactive preview (same page-flip player as exported bundle) */}
          <div className="relative flex-1 bg-page">
            {previewHtml ? (
              <iframe
                title="Flipbook live preview"
                srcDoc={previewHtml}
                sandbox="allow-scripts allow-same-origin"
                className="block h-full w-full border-0"
                onLoad={(e) => {
                  // After a click in the preview, key presses go to the iframe; pass Esc
                  // back up so it still closes the builder.
                  e.currentTarget.contentWindow?.addEventListener("keydown", (ev) => {
                    if (ev.key === "Escape") dialogRef.current?.close();
                  });
                }}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-ink-soft">
                Rendering live preview...
              </div>
            )}
            {group.pages.length > 12 && (
              <span className="pointer-events-none absolute bottom-3 left-3 rounded-control bg-ink/75 px-2 py-1 text-[10px] text-white">
                Previewing first 12 of {group.pages.length} pages (export includes all)
              </span>
            )}
          </div>

          {/* Right compact controls */}
          <aside className="flex w-full shrink-0 flex-col gap-3.5 overflow-auto border-t border-line bg-sheet p-4 text-xs lg:w-80 lg:border-l lg:border-t-0">
            <div>
              <label htmlFor="fb-title-input" className="block font-semibold text-ink">
                Title
              </label>
              <input
                id="fb-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 h-8 w-full rounded-control border border-line bg-page px-2.5 text-xs text-ink outline-none focus:border-cobalt"
              />
            </div>

            <div>
              <span className="block font-semibold text-ink">Background</span>
              <div className="mt-1 flex items-center gap-2">
                {BG_SWATCHES.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    onClick={() => setBgColor(s.hex)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-control border px-2 font-medium ${
                      bgColor.toLowerCase() === s.hex.toLowerCase()
                        ? "border-cobalt bg-cobalt-subtle text-cobalt"
                        : "border-line text-ink-soft hover:text-ink"
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-full border border-line"
                      style={{ backgroundColor: s.hex }}
                    />
                    {s.label}
                  </button>
                ))}
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  aria-label="Custom background color"
                  className="h-7 w-9 cursor-pointer rounded-control border border-line bg-sheet p-0.5"
                />
              </div>
            </div>

            <div>
              <span className="block font-semibold text-ink">Quality</span>
              <div className="mt-1 grid grid-cols-3 gap-1 rounded-control border border-line bg-page p-0.5 text-[11px]">
                {(Object.keys(FLIPBOOK_QUALITY_PRESETS) as FlipbookQuality[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuality(q)}
                    className={`h-7 rounded-[3px] font-medium transition-colors ${
                      quality === q ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    {FLIPBOOK_QUALITY_PRESETS[q].label.split(" ")[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 rounded-control border border-line bg-page p-3">
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Include searchable text</span>
                <input
                  type="checkbox"
                  checked={includeSearchText}
                  onChange={(e) => setIncludeSearchText(e.target.checked)}
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Show Download PDF button</span>
                <input
                  type="checkbox"
                  checked={includeDownloadPdf}
                  onChange={(e) => setIncludeDownloadPdf(e.target.checked)}
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Single HTML file</span>
                <input
                  type="checkbox"
                  checked={singleFile}
                  onChange={(e) => setSingleFile(e.target.checked)}
                />
              </label>
            </div>

            {estimate.exceedsSingleHtmlSoftLimit && (
              <div className="flex items-start gap-2 rounded-control border border-near/30 bg-near-bg px-2.5 py-2 text-[11px] text-near">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Estimated size exceeds 25 MB because base64 adds +33% overhead. ZIP folder is recommended for fast loading.
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={isExporting || group.pages.length === 0}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
            >
              <Download className="h-3.5 w-3.5" />
              {progress
                ? progress
                : `Download ${singleFile ? "HTML" : "ZIP"} (~${formatBytesCompact(estimate.bytes)})`}
            </button>

            <div className="mt-auto space-y-2 border-t border-line pt-3">
              <div>
                <label htmlFor="fb-host-url" className="block text-[11px] font-medium text-ink-soft">
                  Where will you host it? <span className="font-normal">(optional, for social preview)</span>
                </label>
                <input
                  id="fb-host-url"
                  type="url"
                  placeholder="https://example.com/my-book/"
                  value={hostingUrl}
                  onChange={(e) => setHostingUrl(e.target.value)}
                  className="mt-1 h-8 w-full rounded-control border border-line bg-page px-2 text-[11px] text-ink outline-none focus:border-cobalt"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-ink-soft">Embed snippet</span>
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopySnippet()}
                      aria-label="Copy iframe embed snippet"
                      className="inline-flex h-6 items-center gap-1 rounded-control border border-line px-1.5 text-[10px] font-medium text-ink-soft hover:border-cobalt hover:text-cobalt"
                    >
                      {copiedStatus === "Copied" ? (
                        <Check className="h-3 w-3 text-fits" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      Copy
                    </button>
                    <span role="status" className="text-[10px] text-fits">
                      {copiedStatus}
                    </span>
                  </span>
                </div>
                <pre className="mt-1 overflow-x-auto rounded-control border border-line bg-page p-2 font-mono text-[10px] text-ink-soft">
                  <code>{snippet}</code>
                </pre>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </dialog>
  );
}
