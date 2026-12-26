import {
  ArrowRightLeft,
  Crop,
  FolderPlus,
  PenTool,
  RotateCcw,
  RotateCw,
  ScanText,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";

interface SelectionBarProps {
  count: number;
  /** A tool sheet is docked on the right: centre the bar in the space left of it. */
  besideSheet?: boolean;
  hasScans: boolean;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onFillSign: () => void;
  onMagicCopy: () => void;
  onCrop: () => void;
  onRedact: () => void;
  onCleanScan: () => void;
  onMove?: () => void;
  onExtract: () => void;
  onDelete: () => void;
  onClear: () => void;
}

export function SelectionBar({
  count,
  besideSheet = false,
  hasScans,
  onRotateLeft,
  onRotateRight,
  onFillSign,
  onMagicCopy,
  onCrop,
  onRedact,
  onCleanScan,
  onMove,
  onExtract,
  onDelete,
  onClear,
}: SelectionBarProps) {
  if (count === 0) return null;

  return (
    <div
      role="toolbar"
      aria-label="Selected pages actions"
      className={`fixed bottom-4 z-40 flex max-w-[calc(100vw-16px)] -translate-x-1/2 overflow-x-auto ${
        besideSheet ? "left-1/2 lg:left-[calc((100%-380px)/2)] lg:max-w-[calc(100vw-396px)]" : "left-1/2"
      } items-center gap-0.5 rounded-panel border border-line bg-sheet px-1 py-1.5 shadow-lg sm:bottom-5 sm:gap-1 sm:px-2.5`}
    >
      <span className="tabular whitespace-nowrap px-1.5 font-mono text-xs font-semibold text-ink sm:px-2">
        {count}
        <span className="hidden sm:inline"> selected</span>
      </span>
      <span className="mx-0.5 h-4 w-px bg-line sm:mx-1" aria-hidden="true" />
      <button
        type="button"
        onClick={onFillSign}
        title="Fill forms and sign page (S)"
        aria-label="Fill & Sign"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-1.5 sm:px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <PenTool className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Sign</span>
      </button>
      <button
        type="button"
        onClick={onMagicCopy}
        title="Magic Copy: copy text, tables, equations or images (M)"
        aria-label="Magic Copy"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-1.5 sm:px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <ScanText className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Magic Copy</span>
      </button>
      <button
        type="button"
        onClick={onCrop}
        title="Smart crop selected pages (C)"
        aria-label="Crop"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-1.5 sm:px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <Crop className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Crop</span>
      </button>
      <button
        type="button"
        onClick={onRedact}
        title="Black out text or areas for good"
        aria-label="Redact"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-1.5 sm:px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <Square className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Redact</span>
      </button>
      {hasScans && (
        <button
          type="button"
          onClick={onCleanScan}
          title="Deskew and whiten selected scanned pages"
          aria-label="Clean scan"
          className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Clean</span>
        </button>
      )}
      <span className="mx-0.5 h-4 w-px bg-line sm:mx-1" aria-hidden="true" />
      <button
        type="button"
        onClick={onRotateLeft}
        title="Rotate left 90°"
        aria-label="Rotate left"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        <span className="hidden lg:inline">Left</span>
      </button>
      <button
        type="button"
        onClick={onRotateRight}
        title="Rotate right 90°"
        aria-label="Rotate right"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <RotateCw className="h-3.5 w-3.5" />
        <span className="hidden lg:inline">Right</span>
      </button>
      {onMove && (
        <button
          type="button"
          onClick={onMove}
          title="Move selected pages to front, back, page number, or another document"
          aria-label="Move to"
          className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Move</span>
        </button>
      )}
      <button
        type="button"
        onClick={onExtract}
        title="Extract selected pages into a new document group"
        aria-label="Extract"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <FolderPlus className="h-3.5 w-3.5" />
        <span className="hidden lg:inline">Extract</span>
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Delete selected pages (Del)"
        aria-label="Delete"
        className="inline-flex h-8 items-center gap-1 coarse:h-10 whitespace-nowrap rounded-control px-2 text-xs font-medium text-over transition-colors hover:bg-over-bg"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span className="hidden lg:inline">Delete</span>
      </button>
      <span className="mx-0.5 h-4 w-px bg-line sm:mx-1" aria-hidden="true" />
      <button
        type="button"
        onClick={onClear}
        title="Clear selection (Esc)"
        aria-label="Clear selection"
        className="inline-flex h-8 w-8 items-center coarse:h-10 coarse:w-10 justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
