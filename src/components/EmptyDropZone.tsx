import { FileUp } from "lucide-react";

interface EmptyDropZoneProps {
  isDragging: boolean;
  onBrowse: () => void;
}

export function EmptyDropZone({ isDragging, onBrowse }: EmptyDropZoneProps) {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-2xl flex-col items-center justify-center px-4 py-16">
      <button
        type="button"
        onClick={onBrowse}
        className={`group flex w-full flex-col items-center justify-center rounded-panel border border-dashed px-8 py-16 text-center transition-colors ${
          isDragging
            ? "border-cobalt bg-cobalt-subtle"
            : "border-line bg-sheet hover:border-cobalt/60"
        }`}
      >
        <div
          className={`mb-4 flex h-12 w-12 items-center justify-center rounded-panel border transition-colors ${
            isDragging
              ? "border-cobalt bg-cobalt-subtle text-cobalt"
              : "border-line bg-page text-ink-soft group-hover:border-cobalt/40 group-hover:text-cobalt"
          }`}
        >
          <FileUp className="h-6 w-6" strokeWidth={1.75} />
        </div>
        <h1 className="text-lg font-semibold tracking-tight text-ink">
          Drop PDFs or images here
        </h1>
        <p className="mt-1.5 text-sm text-ink-soft">
          Merge, reorder, rotate, split, or delete pages — or click to browse files.
        </p>
        <span className="mt-5 inline-flex h-8 items-center rounded-control border border-line bg-page px-3 text-xs font-medium text-ink transition-colors group-hover:border-cobalt group-hover:text-cobalt">
          Choose files
        </span>
      </button>

      <p className="mt-5 text-xs text-ink-soft">
        Everything stays in your browser. No uploads, no accounts, works offline.
      </p>
      <p className="mt-1.5 font-mono text-[11px] text-ink-soft/80">
        PDF · PNG · JPG · WebP
      </p>
    </main>
  );
}
