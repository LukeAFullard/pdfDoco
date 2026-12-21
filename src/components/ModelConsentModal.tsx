import { useEffect, useRef, useState } from "react";
import { Download, ShieldCheck, X } from "lucide-react";
import { MODEL_REGISTRY, type ModelPackId } from "../ml/modelRegistry";
import { downloadAndCacheModelPack } from "../ml/modelStore";

interface ModelConsentModalProps {
  packId: ModelPackId;
  onReady: () => void;
  onCancel: () => void;
}

export function ModelConsentModal({ packId, onReady, onCancel }: ModelConsentModalProps) {
  const pack = MODEL_REGISTRY[packId];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{ loaded: number; total: number }>({
    loaded: 0,
    total: pack.approxBytes,
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
    const handleClose = () => {
      abortRef.current?.abort();
      onCancel();
    };
    dialog.addEventListener("close", handleClose);
    return () => {
      dialog.removeEventListener("close", handleClose);
      abortRef.current?.abort();
      if (dialog.open) dialog.close();
    };
  }, [onCancel]);

  const handleDownload = async () => {
    setError(null);
    setDownloading(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await downloadAndCacheModelPack(
        packId,
        (p) => setProgress({ loaded: p.loaded, total: p.total }),
        ctrl.signal
      );
      onReady();
    } catch (err: unknown) {
      if ((err as DOMException)?.name === "AbortError") return;
      setError((err as Error)?.message || "Download failed. Please check your connection.");
      setDownloading(false);
    }
  };

  const pct =
    progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="model-consent-title"
      className="m-auto w-full max-w-md rounded-panel bg-transparent p-0"
    >
      <div className="rounded-panel border border-line bg-sheet p-5 text-ink shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-cobalt" />
            <h1 id="model-consent-title" className="text-sm font-semibold text-ink">
              Download local AI model
            </h1>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Cancel model download"
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 space-y-3 text-xs leading-relaxed text-ink-soft">
          <div className="rounded-control border border-line bg-page p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">{pack.name}</span>
              <span className="tabular font-mono text-[11px] font-semibold text-cobalt">
                {pack.approxLabel}
              </span>
            </div>
            <p className="mt-1">{pack.description}</p>
            <p className="mt-1.5 font-mono text-[10px] text-ink-soft">
              License: {pack.license} · {pack.attribution}
            </p>
          </div>

          <p className="flex items-start gap-2 text-[11px]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fits" />
            <span>
              Downloaded once and cached offline in your browser. Your PDFs and images{" "}
              <strong className="text-ink">never leave your device</strong>. You can clear cached
              models anytime in Privacy &amp; Licenses.
            </span>
          </p>

          {downloading && (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-page">
                <div
                  className="h-full bg-cobalt transition-all"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
              <p className="tabular flex justify-between font-mono text-[10px] text-ink-soft">
                <span>Downloading to browser cache...</span>
                <span>{pct}%</span>
              </p>
            </div>
          )}

          {error && (
            <p className="rounded-control bg-over-bg px-2.5 py-2 text-[11px] text-over">{error}</p>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownload()}
            className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
          >
            <Download className="h-3.5 w-3.5" />
            {downloading ? "Downloading..." : `Download ${pack.approxLabel}`}
          </button>
        </div>
      </div>
    </dialog>
  );
}
