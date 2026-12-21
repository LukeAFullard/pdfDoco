import { Crop, FolderPlus, RotateCcw, RotateCw, Sparkles, Trash2, X } from "lucide-react";

interface SelectionBarProps {
  count: number;
  hasScans: boolean;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onCrop: () => void;
  onCleanScan: () => void;
  onExtract: () => void;
  onDelete: () => void;
  onClear: () => void;
}

export function SelectionBar({
  count,
  hasScans,
  onRotateLeft,
  onRotateRight,
  onCrop,
  onCleanScan,
  onExtract,
  onDelete,
  onClear,
}: SelectionBarProps) {
  if (count === 0) return null;

  return (
    <div
      role="toolbar"
      aria-label="Selected pages actions"
      className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-panel border border-line bg-sheet px-2.5 py-1.5 shadow-lg"
    >
      <span className="tabular px-2 font-mono text-xs font-semibold text-ink">
        {count} selected
      </span>
      <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
      <button
        type="button"
        onClick={onRotateLeft}
        title="Rotate left 90°"
        className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Left</span>
      </button>
      <button
        type="button"
        onClick={onRotateRight}
        title="Rotate right 90°"
        className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <RotateCw className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Right</span>
      </button>
      <button
        type="button"
        onClick={onCrop}
        title="Smart crop selected pages"
        className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <Crop className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Crop</span>
      </button>
      {hasScans && (
        <button
          type="button"
          onClick={onCleanScan}
          title="Deskew and whiten selected scanned pages"
          className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Clean</span>
        </button>
      )}
      <button
        type="button"
        onClick={onExtract}
        title="Extract selected pages into a new document group"
        className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
      >
        <FolderPlus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Extract</span>
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Delete selected pages"
        className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-over transition-colors hover:bg-over-bg"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Delete</span>
      </button>
      <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
      <button
        type="button"
        onClick={onClear}
        title="Clear selection (Esc)"
        aria-label="Clear selection"
        className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
