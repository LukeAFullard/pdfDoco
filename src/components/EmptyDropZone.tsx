import { useState } from "react";
import { FileUp, History, Layers, Loader2, PenTool, ShieldAlert, Sparkles, Square } from "lucide-react";

export type QuickStartAction = "merge" | "fill-sign" | "redact" | "xray";

interface RestoreBannerProps {
  fileCount: number;
  pageCount: number;
  relativeTime: string;
  onRestore: () => void;
  onDiscard: () => void;
}

interface EmptyDropZoneProps {
  isDragging: boolean;
  restoreBanner?: RestoreBannerProps;
  onBrowse: () => void;
  /** Opens the file picker and jumps straight into the chosen task once files load. */
  onQuickStart?: (action: QuickStartAction) => void;
  /** Loads the bundled sample PDFs so people can try every tool without a file of their own. */
  onTrySamples?: () => Promise<void>;
}

const QUICK_STARTS: Array<{ id: QuickStartAction; label: string; Icon: typeof Layers }> = [
  { id: "merge", label: "Merge PDFs", Icon: Layers },
  { id: "fill-sign", label: "Fill & Sign", Icon: PenTool },
  { id: "redact", label: "Redact", Icon: Square },
  { id: "xray", label: "Privacy X-Ray", Icon: ShieldAlert },
];

export function EmptyDropZone({
  isDragging,
  restoreBanner,
  onBrowse,
  onQuickStart,
  onTrySamples,
}: EmptyDropZoneProps) {
  const [loadingSamples, setLoadingSamples] = useState(false);
  return (
    <main className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-2xl flex-col items-center justify-center px-4 py-16">
      {restoreBanner && (
        <div
          role="region"
          aria-label="Restore saved workspace"
          className="mb-4 flex w-full flex-wrap items-center justify-between gap-3 rounded-panel border border-cobalt/30 bg-cobalt-subtle/60 px-4 py-3 text-xs text-ink"
        >
          <div className="flex items-start gap-2">
            <History className="mt-0.5 h-4 w-4 shrink-0 text-cobalt" />
            <div>
              <p className="font-medium text-ink">
                Restore your last workspace? {restoreBanner.fileCount}{" "}
                {restoreBanner.fileCount === 1 ? "file" : "files"} · {restoreBanner.pageCount}{" "}
                {restoreBanner.pageCount === 1 ? "page" : "pages"} · saved{" "}
                {restoreBanner.relativeTime}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-soft">
                Starts a fresh undo history. Passwords are never saved.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={restoreBanner.onDiscard}
              className="h-7 rounded-control border border-line bg-sheet px-2.5 text-xs font-medium text-ink-soft hover:border-over hover:text-over"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={restoreBanner.onRestore}
              className="h-7 rounded-control bg-cobalt px-2.5 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
            >
              Restore
            </button>
          </div>
        </div>
      )}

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
          Merge, reorder, fill &amp; sign, redact, or clean pages — or click to browse files.
        </p>
        <span className="mt-5 inline-flex h-8 items-center rounded-control border border-line bg-page px-3 text-xs font-medium text-ink transition-colors group-hover:border-cobalt group-hover:text-cobalt">
          Choose files
        </span>
      </button>

      {onQuickStart && (
        <div
          aria-label="Quick start"
          className="mt-4 flex flex-wrap items-center justify-center gap-2"
        >
          {QUICK_STARTS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onQuickStart(id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-sheet px-3 text-xs font-medium text-ink-soft transition-colors hover:border-cobalt hover:bg-cobalt-subtle hover:text-cobalt"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      )}

      {onTrySamples && (
        <button
          type="button"
          disabled={loadingSamples}
          onClick={() => {
            setLoadingSamples(true);
            void onTrySamples().finally(() => setLoadingSamples(false));
          }}
          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-xs font-medium text-cobalt hover:bg-cobalt-subtle disabled:opacity-60"
        >
          {loadingSamples ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          No PDF handy? Try it with sample files
        </button>
      )}

      <p className="mt-4 text-xs text-ink-soft">
        Everything stays in your browser. No uploads, no accounts, works offline.
      </p>
      <p className="mt-1.5 font-mono text-[11px] text-ink-soft/80">
        PDF · PNG · JPG · WebP
      </p>
    </main>
  );
}
