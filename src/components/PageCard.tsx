import { useEffect, useRef, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, Maximize2, MoreHorizontal, RotateCw, ScanText } from "lucide-react";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { srcToView, totalRotation, visiblePageSize } from "../pdf/coords";
import { toExactArrayBuffer } from "../util/bytes";
import type { PageRef, SourceFile, StampSpec } from "../state/types";

interface PageCardProps {
  page: PageRef;
  pageNumberInGroup: number;
  source: SourceFile;
  groupColor: string;
  isSelected: boolean;
  searchMatchCount?: number;
  isSearchDimmed?: boolean;
  blankStatus?: "blank" | "nearly-blank";
  stampLabel?: string | null;
  stampLegend?: string;
  stampPosition?: StampSpec["position"];
  stampWhiteBacking?: boolean;
  /** Minimum card width in CSS px, from the thumbnail size slider. */
  thumbSize?: number;
  onSelect: (e: React.MouseEvent) => void;
  onRotate: () => void;
  onPeek: () => void;
  onMagicCopy: () => void;
  /** Opens the page actions menu at a viewport point. */
  onOpenMenu: (x: number, y: number) => void;
}

/** Render widths are bucketed so dragging the size slider doesn't re-render every pixel. */
function thumbRenderWidth(thumbSize: number): number {
  if (thumbSize <= 150) return 180;
  if (thumbSize <= 220) return 260;
  return 380;
}

export function PageCard({
  page,
  pageNumberInGroup,
  source,
  groupColor,
  isSelected,
  searchMatchCount,
  isSearchDimmed,
  blankStatus,
  stampLabel,
  stampLegend,
  stampPosition = "bottom-center",
  stampWhiteBacking,
  thumbSize = 150,
  onSelect,
  onRotate,
  onPeek,
  onMagicCopy,
  onOpenMenu,
}: PageCardProps) {
  const renderWidth = thumbRenderWidth(thumbSize);
  // Small cards keep only Magic Copy and ⋯ (which holds everything else).
  // Below this width the full toolbar would cover the selection checkbox, so "Open" (also
  // double-click, Enter or Space) moves into the ⋯ menu.
  const compactActions = thumbSize < 180;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.id,
    data: { type: "page", pageId: page.id },
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  const geom = source.pages[page.sourcePageIndex];
  const effectiveRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effectiveRot);
  const aspectRatio = `${vis.width} / ${vis.height}`;

  // Lazy-render thumbnails only when near the viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hasFillSignOverlay =
    (page.fillItems?.length ?? 0) > 0 ||
    Boolean(page.formValues && Object.keys(page.formValues).length > 0);
  const isSigned = Boolean(
    page.fillItems?.some((it) => it.kind === "signature-vector" || it.kind === "signature-image")
  );

  // Image source URL (for dropped PNG/JPG/WebP pages when not using Clean Scan or Fill & Sign)
  useEffect(() => {
    if (source.kind !== "image" || page.cleanScan || hasFillSignOverlay || !inView) {
      setImgUrl(null);
      return;
    }
    const blob = new Blob([toExactArrayBuffer(source.bytes)], {
      type: source.imageMime ?? "image/jpeg",
    });
    const url = URL.createObjectURL(blob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [source, page.cleanScan, hasFillSignOverlay, inView]);

  // Unified thumbnail rendering (applies Clean Scan, Smart Crop, Rotation, and Fill & Sign)
  useEffect(() => {
    if ((source.kind !== "pdf" && !page.cleanScan && !hasFillSignOverlay) || !inView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    renderWorkspacePageToCanvas(page, source, canvas, {
      targetWidth: renderWidth,
      background: "#ffffff",
    }).catch(() => {
      if (!cancelled) {
        // cancelled or failed silently on thumbnail
      }
    });
    return () => {
      cancelled = true;
    };
  }, [source, page, hasFillSignOverlay, inView, renderWidth]);

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : isSearchDimmed ? 0.38 : 1,
  };

  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        containerRef.current = node;
      }}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onSelect}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onPeek();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        // On touch screens a long press picks the page up to drag it; the ⋯ button opens
        // the menu there. Keep any existing selection intact so users can right-click a
        // destination page to insert selected pages before/after it.
        if ((e.nativeEvent as PointerEvent).pointerType === "touch") return;
        onOpenMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onPeek();
        } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          onOpenMenu(r.left + 12, r.top + 12);
        }
      }}
      aria-label={`Page ${pageNumberInGroup} of ${source.name}${isSelected ? ", selected" : ""}`}
      data-page-id={page.id}
      className={`group relative flex cursor-grab flex-col rounded-panel border bg-sheet p-2 transition-all select-none [-webkit-touch-callout:none] active:cursor-grabbing ${
        isSelected
          ? "border-cobalt ring-2 ring-cobalt/30"
          : searchMatchCount
            ? "border-accent ring-1 ring-accent/40"
            : "border-line hover:border-cobalt/50"
      }`}
    >
      {/* Thumbnail surface */}
      <div
        className="relative flex w-full items-center justify-center overflow-hidden rounded-[4px] border border-line/70 bg-white"
        style={{ aspectRatio, maxHeight: `${Math.round(thumbSize * 1.5)}px` }}
      >
        {source.kind === "pdf" || page.cleanScan || hasFillSignOverlay ? (
          <canvas ref={canvasRef} className="h-full w-full object-contain" />
        ) : imgUrl ? (
          <img
            src={imgUrl}
            alt={`${source.name} page ${pageNumberInGroup}`}
            draggable={false}
            style={{ transform: `rotate(${page.rotation}deg)` }}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="h-full w-full bg-page" />
        )}

        {/* Redaction box preview overlays */}
        {page.redactions.map((box, idx) => {
          const vr = srcToView(box, geom.box, page.crop, effectiveRot);
          return (
            <div
              key={idx}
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

        {/* Live CSS stamp preview (baked only on export) */}
        {stampLabel && (
          <div
            className={`pointer-events-none absolute px-1 font-sans text-[8px] leading-tight text-black ${
              stampWhiteBacking ? "bg-white/95 shadow-sm" : ""
            } ${
              stampPosition === "top-left"
                ? "left-1.5 top-1.5"
                : stampPosition === "top-center"
                  ? "left-1/2 top-1.5 -translate-x-1/2"
                  : stampPosition === "top-right"
                    ? "right-1.5 top-1.5"
                    : stampPosition === "bottom-left"
                      ? "bottom-1.5 left-1.5"
                      : stampPosition === "bottom-right"
                        ? "bottom-1.5 right-1.5"
                        : "bottom-1.5 left-1/2 -translate-x-1/2"
            }`}
          >
            {stampLabel}
          </div>
        )}
        {stampLegend && (
          <div
            className={`pointer-events-none absolute bottom-1.5 px-1 font-sans text-[7px] leading-tight text-black ${
              stampWhiteBacking ? "bg-white/95 shadow-sm" : ""
            } ${stampPosition.endsWith("left") ? "right-1.5" : "left-1.5"}`}
          >
            {stampLegend}
          </div>
        )}

        {/* Blank / Nearly blank badge */}
        {blankStatus && (
          <span
            className={`absolute left-1.5 bottom-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium shadow-sm ${
              blankStatus === "blank" ? "bg-over/90 text-white" : "bg-near/90 text-white"
            }`}
          >
            {blankStatus === "blank" ? "Blank" : "Nearly blank"}
          </span>
        )}

        {/* Selection indicator */}
        <span
          className={`absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-[4px] border transition-opacity ${
            isSelected
              ? "border-cobalt bg-cobalt text-white opacity-100 dark:text-[#0F141A]"
              : "border-line bg-sheet/90 text-transparent opacity-0 group-hover:opacity-100"
          }`}
          aria-hidden="true"
        >
          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
        </span>

        {/* Search hit badge */}
        {searchMatchCount !== undefined && searchMatchCount > 0 && (
          <span className="tabular absolute bottom-1.5 left-1.5 rounded-control bg-near-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-near shadow-sm">
            {searchMatchCount} {searchMatchCount === 1 ? "hit" : "hits"}
          </span>
        )}

        {/* Hover quick actions: the most-used tool, rotate, open, and every other tool in ⋯ */}
        <div
          className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-control border border-line bg-sheet/95 p-0.5 opacity-0 shadow-sm transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 coarse:pointer-events-auto coarse:opacity-100"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onMagicCopy}
            title="Magic Copy: copy text, tables, equations or images (M)"
            aria-label={`Magic Copy on page ${pageNumberInGroup}`}
            className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-soft hover:bg-cobalt-subtle hover:text-ink coarse:hidden"
          >
            <ScanText className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRotate}
            title="Rotate right 90°"
            aria-label={`Rotate page ${pageNumberInGroup}`}
            className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-soft hover:bg-cobalt-subtle hover:text-ink coarse:hidden"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          {!compactActions && (
            <button
              type="button"
              onClick={onPeek}
              title="Open in Page Studio (Space)"
              aria-label={`Preview page ${pageNumberInGroup}`}
              className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-soft hover:bg-cobalt-subtle hover:text-ink coarse:hidden"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onOpenMenu(r.left, r.bottom + 4);
            }}
            title="More actions"
            aria-label={`More actions for page ${pageNumberInGroup}`}
            className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-soft hover:bg-cobalt-subtle hover:text-ink coarse:h-8 coarse:w-8"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Footer badge */}
      <div className="mt-2 flex items-center justify-between gap-1 px-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: groupColor }}
            aria-hidden="true"
          />
          <span className="tabular font-mono text-[11px] font-medium text-ink">
            p. {pageNumberInGroup}
          </span>
        </div>
        <span className="tabular truncate font-mono text-[10px] text-ink-soft" title={source.name}>
          {isSigned ? "signed " : hasFillSignOverlay ? "filled " : ""}
          {page.redactions.length > 0 ? "redact " : ""}
          {page.cleanScan ? "clean " : ""}
          {page.crop ? "cropped " : ""}
          {effectiveRot !== 0 ? `${effectiveRot}°` : ""}
        </span>
      </div>
    </div>
  );
}
