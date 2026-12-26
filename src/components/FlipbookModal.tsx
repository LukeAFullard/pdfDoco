import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Download, X } from "lucide-react";
import {
  buildFlipbookBundle,
  buildFlipbookContents,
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
import { exportGroupsToPdfBytes, triggerDownload, type CleanScanExportRaster } from "../pdf/exportPdf";
import { exportGroupWithRedactions } from "../pdf/exportRedacted";
import { loadUnicodeFontBytes } from "../pdf/unicodeFont";
import type { CleanOptions, DocGroup, PageRef, SourceFile, StampSpec, ToastTone } from "../state/types";
import { useNativeDialog } from "./useNativeDialog";

interface FlipbookModalProps {
  group: DocGroup;
  sources: Record<string, SourceFile>;
  smallerFile?: boolean;
  stamps?: StampSpec;
  cleanOnExport?: CleanOptions;
  onExported?: () => void;
  onRenderCleanScan?: (page: PageRef, source: SourceFile) => Promise<CleanScanExportRaster>;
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


/** Thrown when the user stops an export from the redaction leak prompt. */
class ExportCancelled extends Error {}

export function FlipbookModal({
  group,
  sources,
  smallerFile,
  stamps,
  cleanOnExport,
  onExported,
  onRenderCleanScan,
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
  // Set while an export waits for the user: the bundled PDF's redaction check found the
  // redacted words still readable elsewhere in the document.
  const [leakPrompt, setLeakPrompt] = useState<{
    matches: Array<{ text: string; pages: number[] }>;
    resolve: (includeAnyway: boolean) => void;
  } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  // Preview images are rendered once per page; text and links (which arrive later, after
  // text extraction) are merged in separately so they don't trigger a re-render.
  const [previewImages, setPreviewImages] = useState<Map<string, string>>(() => new Map());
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

  // Search and the Contents panel need each document's text. Extract it in the background
  // so the live preview can search too; the preview re-renders when the text arrives.
  const parseRequestedRef = useRef(false);
  useEffect(() => {
    if (parseRequestedRef.current || !onEnsureSourcesParsed) return;
    const hasRedactions = group.pages.some((p) => p.redactions.length > 0);
    if (!includeSearchText && !hasRedactions) return;
    const ids = [...new Set(group.pages.map((p) => p.sourceId))];
    const pending = ids.filter((id) => sources[id]?.kind === "pdf" && sources[id]?.parseStatus !== "done");
    if (pending.length === 0) return;
    parseRequestedRef.current = true;
    void onEnsureSourcesParsed(pending).catch(() => {});
  }, [includeSearchText, group.pages, sources, onEnsureSourcesParsed]);

  // Render lightweight preview images (first 12 pages max for a snappy live preview)
  const sourcesRef = useRef(sources);
  useEffect(() => {
    sourcesRef.current = sources;
  }, [sources]);
  useEffect(() => {
    let cancelled = false;
    const pages = group.pages.slice(0, 12);
    void (async () => {
      const out = new Map<string, string>();
      for (const page of pages) {
        if (cancelled) return;
        const src = sourcesRef.current[page.sourceId];
        if (!src) continue;
        const c = document.createElement("canvas");
        try {
          // Sharp enough that zooming in the preview looks like the exported book
          await renderWorkspacePageToCanvas(page, src, c, {
            targetWidth: 1000,
            background: "#ffffff",
            burnRedactions: true,
          });
          out.set(page.id, c.toDataURL("image/jpeg", 0.8));
        } catch {
          // ignore
        } finally {
          c.width = 0;
          c.height = 0;
        }
      }
      if (!cancelled) setPreviewImages(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [group]);

  const previewPages = useMemo<FlipbookPageAsset[]>(() => {
    if (previewImages.size === 0) return [];
    return prepareFlipbookPages(group, sources)
      .slice(0, 12)
      .flatMap((p) => {
        const img = previewImages.get(p.page.id);
        return img
          ? [{ pageNumber: p.pageNumber, aspectRatio: p.aspectRatio, src: img, links: p.links, textSpans: p.textSpans }]
          : [];
      });
  }, [group, sources, previewImages]);

  const contents = useMemo(() => buildFlipbookContents(group, sources), [group, sources]);

  // The live preview is written into the iframe from here rather than through a srcDoc prop:
  // changes (a typed title, text arriving) are batched, and the book reopens at the page
  // the user was reading instead of jumping back to the cover.
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const previewPageRef = useRef(1);
  const previewViewRef = useRef<"auto" | "single" | "double">("auto");
  // Messages from the isolated preview: the page being read (so an update reopens there)
  // and any Esc the player didn't use, which closes the builder.
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== previewFrameRef.current?.contentWindow) return;
      const data = ev.data as { source?: string; type?: string; detail?: { page?: unknown; view?: unknown } };
      if (data?.source !== "pdfdoco-flipbook") return;
      if (data.type === "escape") {
        dialogRef.current?.close();
      } else if (data.type === "page") {
        const page = data.detail?.page;
        const view = data.detail?.view;
        if (typeof page === "number" && page >= 1) previewPageRef.current = Math.floor(page);
        if (view === "single" || view === "double" || view === "auto") previewViewRef.current = view;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const previewWrittenRef = useRef(false);
  useEffect(() => {
    const frame = previewFrameRef.current;
    if (!frame || previewPages.length === 0) return;
    const lastPreviewPage = previewPages.length;
    const prune = (items: typeof contents): typeof contents =>
      items
        .filter((it) => it.page <= lastPreviewPage)
        .map((it) => ({ ...it, children: prune(it.children) }));
    const write = () => {
      frame.srcdoc = createFlipbookIndexHtml({
        title,
        bgColor,
        isDark: isColorDark(bgColor),
        pages: previewPages,
        includeSearchText,
        includeDownloadPdf: false,
        inlineAssets: true,
        contents: prune(contents),
        startPage: Math.min(previewPageRef.current, lastPreviewPage),
        startView: previewViewRef.current,
      });
      previewWrittenRef.current = true;
    };
    if (!previewWrittenRef.current) {
      write();
      return;
    }
    const timer = window.setTimeout(write, 350);
    return () => window.clearTimeout(timer);
  }, [title, bgColor, previewPages, includeSearchText, contents]);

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
      const hasCleanScans = group.pages.some((p) => Boolean(p.cleanScan));
      const hasOcrOverlays = group.pages.some((p) => Boolean(p.ocrOverlay?.length));
      let latestSources = sources;
      // Redacted pages need their text to keep redacted names out of the Contents panel
      if (onEnsureSourcesParsed && (includeSearchText || hasRedactions || (includeDownloadPdf && hasCleanScans))) {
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
                  hasCleanScans ? onRenderCleanScan : undefined,
                  undefined,
                  {
                    stamps,
                    clean: cleanOnExport,
                    smallerFile,
                    onProgress: (label) => setProgress(label),
                  }
                );
                if (res.check.status === "elsewhere") {
                  // Same rule as a normal redacted download: stop and ask before publishing it
                  const matches = res.check.matches;
                  setProgress("Waiting for your choice...");
                  const includeAnyway = await new Promise<boolean>((resolve) =>
                    setLeakPrompt({ matches, resolve })
                  );
                  setLeakPrompt(null);
                  if (!includeAnyway) throw new ExportCancelled();
                  setProgress("Building flipbook...");
                } else if (res.check.status === "unverifiable") {
                  onToast(
                    "The bundled PDF couldn't be checked for leftover redacted text (no readable text under the boxes, e.g. a scan without OCR).",
                    "warning"
                  );
                }
                return res.bytes;
              }
              const hasFillSign = group.pages.some(
                (p) =>
                  (p.fillItems?.length ?? 0) > 0 ||
                  Boolean(p.formValues && Object.keys(p.formValues).length > 0)
              );
              const fontBytes =
                hasCleanScans || hasOcrOverlays || hasFillSign || stamps?.enabled
                  ? await loadUnicodeFontBytes()
                  : undefined;
              const res = await exportGroupsToPdfBytes([group], latestSources, {
                renderCleanScan: hasCleanScans ? onRenderCleanScan : undefined,
                unicodeFontBytes: fontBytes,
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
      if (err instanceof ExportCancelled) {
        onToast("Flipbook not exported. Redact the remaining matches, or turn off the PDF button.", "info");
      } else {
        onToast(`Flipbook export failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
      }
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
            {/* No allow-same-origin: the preview runs isolated from the app and its storage,
                and talks back only through postMessage (see the effect above). */}
            <iframe
              ref={previewFrameRef}
              title="Flipbook live preview"
              sandbox="allow-scripts"
              allow="fullscreen"
              className={`block h-full w-full border-0 ${previewPages.length === 0 ? "hidden" : ""}`}
            />
            {previewPages.length === 0 && (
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
              <p className="mt-1 text-[11px] text-ink-soft">
                {quality === "sharp"
                  ? "Small print stays crisp when readers zoom in."
                  : quality === "small"
                    ? "Fastest to load. Text blurs if readers zoom in."
                    : "Good for reading. Pick Sharp if readers will zoom into small print."}
              </p>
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

            {leakPrompt && (
              <div
                role="alert"
                className="space-y-2 rounded-control border border-near/30 bg-near-bg px-2.5 py-2 text-[11px] text-near"
              >
                <p className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Redacted words are still readable elsewhere in this document, so the bundled PDF
                    (and those pages of the flipbook) would show them:{" "}
                    {leakPrompt.matches
                      .map((m) => `“${m.text}” on p. ${m.pages.join(", ")}`)
                      .join("; ")}
                    .
                  </span>
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => leakPrompt.resolve(false)}
                    className="rounded-control border border-near/40 bg-sheet px-2 py-1 font-medium text-ink hover:bg-page"
                  >
                    Cancel export
                  </button>
                  <button
                    type="button"
                    onClick={() => leakPrompt.resolve(true)}
                    className="rounded-control border border-near/40 px-2 py-1 font-medium hover:bg-near/10"
                  >
                    Include PDF anyway
                  </button>
                </div>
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
            <p className="text-[11px] text-ink-soft">
              The flipbook has no tracking and loads nothing from other sites.
            </p>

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
