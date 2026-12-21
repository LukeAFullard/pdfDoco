import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { getCachedPdfDoc, startRenderPdfPage } from "../pdf/pdfjs";
import type { PageRef, SourceFile } from "../state/types";

interface QuickPeekModalProps {
  pages: Array<{ page: PageRef; groupName: string; indexInGroup: number }>;
  activeIndex: number;
  sources: Record<string, SourceFile>;
  onChangeIndex: (idx: number) => void;
  onRotate: (pageId: string, delta: 90 | -90) => void;
  onDelete: (pageId: string) => void;
  onClose: () => void;
}

export function QuickPeekModal({
  pages,
  activeIndex,
  sources,
  onChangeIndex,
  onRotate,
  onDelete,
  onClose,
}: QuickPeekModalProps) {
  const [zoom, setZoom] = useState(1);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const entry = pages[activeIndex];
  const source = entry ? sources[entry.page.sourceId] : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && activeIndex > 0) {
        onChangeIndex(activeIndex - 1);
      } else if (e.key === "ArrowRight" && activeIndex < pages.length - 1) {
        onChangeIndex(activeIndex + 1);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIndex, pages.length, onChangeIndex]);

  useEffect(() => {
    if (!entry || !source || source.kind !== "image") {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([source.bytes.buffer as ArrayBuffer], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [entry, source]);

  useEffect(() => {
    if (!entry || !source || source.kind !== "pdf") return;
    const doc = getCachedPdfDoc(source.id);
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    const targetWidth = Math.round(760 * zoom);
    const render = startRenderPdfPage(doc, entry.page.sourcePageIndex, canvas, {
      targetWidth,
      userRotation: entry.page.rotation,
      crop: entry.page.crop,
      background: "#ffffff",
    });
    render.promise.catch(() => {
      // cancelled
    });
    return () => render.cancel();
  }, [entry, source, zoom]);

  if (!entry || !source) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick peek preview"
      className="fixed inset-0 z-50 flex flex-col bg-ink/70 backdrop-blur-[2px]"
      onClick={onClose}
    >
      {/* Top toolbar */}
      <div
        className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-sheet px-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-ink">{entry.groupName}</span>
          <span className="tabular font-mono text-xs text-ink-soft">
            p. {entry.indexInGroup + 1} · {activeIndex + 1} / {pages.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            aria-label="Zoom out"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="tabular w-12 text-center font-mono text-xs text-ink">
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

          <span className="mx-1.5 h-4 w-px bg-line" aria-hidden="true" />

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

          <span className="mx-1.5 h-4 w-px bg-line" aria-hidden="true" />

          <button
            type="button"
            onClick={onClose}
            title="Close (Esc or Space)"
            aria-label="Close preview"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Preview surface */}
      <div
        className="relative flex flex-1 items-center justify-center overflow-auto p-6"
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

        <div className="rounded-panel border border-line bg-white p-1 shadow-lg">
          {source.kind === "pdf" ? (
            <canvas
              ref={canvasRef}
              style={{ width: `${Math.round(760 * zoom)}px`, maxWidth: "none" }}
              className="block h-auto"
            />
          ) : imgUrl ? (
            <img
              src={imgUrl}
              alt={source.name}
              style={{
                width: `${Math.round(760 * zoom)}px`,
                transform: `rotate(${entry.page.rotation}deg)`,
              }}
              className="block h-auto"
            />
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onChangeIndex(Math.min(pages.length - 1, activeIndex + 1))}
          disabled={activeIndex >= pages.length - 1}
          aria-label="Next page"
          className="fixed right-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-panel border border-line bg-sheet/95 text-ink shadow-sm hover:border-cobalt hover:text-cobalt disabled:opacity-30"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
