import { useEffect, useState } from "react";
import { ShieldCheck, Trash2, X } from "lucide-react";
import {
  clearAllCachedModels,
  clearModelPack,
  getCachedModelSummary,
  type CachedModelSummary,
} from "../ml/modelStore";
import { getMlRuntimeInfo, terminateMlWorker } from "../ml/mlClient";

interface AboutModalProps {
  onClose: () => void;
  onSavedWorkspaceCleared?: () => void;
  onSavedSignaturesCleared?: () => void;
}

function formatMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AboutModal({
  onClose,
  onSavedWorkspaceCleared,
  onSavedSignaturesCleared,
}: AboutModalProps) {
  const [models, setModels] = useState<CachedModelSummary[]>([]);
  const [savedBytes, setSavedBytes] = useState(0);
  const [savedSigSummary, setSavedSigSummary] = useState<{ count: number; bytes: number }>({
    count: 0,
    bytes: 0,
  });

  const refresh = () => {
    getCachedModelSummary()
      .then(setModels)
      .catch(() => setModels([]));
    import("../state/autosave")
      .then((m) => m.getSavedWorkspaceSizeBytes())
      .then(setSavedBytes)
      .catch(() => setSavedBytes(0));
    import("../state/signatureStore")
      .then((m) => m.getPersistedSignaturesSummary())
      .then(setSavedSigSummary)
      .catch(() => setSavedSigSummary({ count: 0, bytes: 0 }));
  };

  useEffect(() => {
    refresh();
  }, []);

  const totalBytes = models.reduce((s, m) => s + m.bytes, 0);
  const runtime = getMlRuntimeInfo();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Privacy and licenses"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-panel border border-line bg-sheet p-5 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-fits" />
            <h2 className="text-sm font-semibold text-ink">Privacy, Licenses &amp; Local Models</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 space-y-3 text-xs leading-relaxed text-ink-soft">
          <p>
            <strong className="text-ink">100% client-side:</strong> All PDF reading, merging,
            splitting, rotating, signing, redacting, OCR, and exporting happen directly inside your
            browser. Files and passwords are never uploaded. Optional workspace autosave and saved
            signatures are off by default and stay on this device.
          </p>
          <p>
            <strong className="text-ink">No tracking, no cookies, no other companies:</strong> fonts
            are bundled, and optional AI models download from pdfDoco&rsquo;s own site only after
            you confirm, then stay in your browser for offline use.
          </p>

          <div className="rounded-control border border-line bg-page p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium text-ink">
                Saved Workspace{" "}
                <span className="tabular font-mono text-[11px] font-normal text-ink-soft">
                  ({savedBytes === 0 ? "none" : formatMb(savedBytes)})
                </span>
              </p>
              {savedBytes > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void import("../state/autosave")
                      .then((m) => m.clearSavedWorkspace())
                      .then(() => {
                        refresh();
                        onSavedWorkspaceCleared?.();
                      });
                  }}
                  className="rounded-control px-2 py-0.5 text-[11px] font-medium text-over hover:bg-over-bg"
                >
                  Clear saved workspace
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-ink-soft">
              Off by default. Passwords are never saved. A saved workspace is deleted the next time
              you open pdfDoco after 7 days, or now with the button above.
            </p>
          </div>

          <div className="rounded-control border border-line bg-page p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium text-ink">
                Saved Signatures{" "}
                <span className="tabular font-mono text-[11px] font-normal text-ink-soft">
                  (
                  {savedSigSummary.count === 0
                    ? "none"
                    : `${savedSigSummary.count} · ${formatMb(savedSigSummary.bytes)}`}
                  )
                </span>
              </p>
              {savedSigSummary.count > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void import("../state/signatureStore")
                      .then((m) => m.clearPersistedSignatures())
                      .then(() => {
                        refresh();
                        onSavedSignaturesCleared?.();
                      });
                  }}
                  className="rounded-control px-2 py-0.5 text-[11px] font-medium text-over hover:bg-over-bg"
                >
                  Clear saved signatures
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-ink-soft">
              Off by default. Signatures stay only in memory for this tab unless you tick
              &ldquo;Remember on this device&rdquo; when creating one.
            </p>
          </div>

          <div className="rounded-control border border-line bg-page p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium text-ink">
                Cached Local Models{" "}
                <span className="tabular font-mono text-[11px] font-normal text-ink-soft">
                  ({models.length === 0 ? "none downloaded" : formatMb(totalBytes)})
                </span>
              </p>
              {models.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    terminateMlWorker();
                    void clearAllCachedModels().then(refresh);
                  }}
                  className="rounded-control px-2 py-0.5 text-[11px] font-medium text-over hover:bg-over-bg"
                >
                  Clear all
                </button>
              )}
            </div>
            <p className="mt-1 font-mono text-[11px] text-ink-soft">
              Local AI runtime:{" "}
              <span className={runtime.threads > 1 ? "text-fits" : "text-ink-soft"}>
                {runtime.label}
              </span>
            </p>
            {models.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {models.map((m) => (
                  <li
                    key={m.packId}
                    className="flex items-center justify-between gap-2 rounded-control border border-line/70 bg-sheet px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-medium text-ink">{m.name}</div>
                      <div className="tabular font-mono text-[10px] text-ink-soft">
                        {formatMb(m.bytes)} · {m.license}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        terminateMlWorker();
                        void clearModelPack(m.packId).then(refresh);
                      }}
                      aria-label={`Delete cached model ${m.name}`}
                      className="rounded-control p-1 text-ink-soft hover:bg-over-bg hover:text-over"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-control border border-line bg-page p-3">
            <p className="font-medium text-ink">License: MIT (pdfDoco)</p>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
              <li>pdfjs-dist — Apache-2.0</li>
              <li>@llamaindex/liteparse-wasm — Apache-2.0 (PDFium: Apache-2.0/BSD-3)</li>
              <li>diff-match-patch — Apache-2.0 · pixelmatch — ISC</li>
              <li>@cantoo/pdf-lib, @cantoo/fontkit, page-flip — MIT</li>
              <li>onnxruntime-web, ppu-paddle-ocr, temml — MIT</li>
              <li>fflate, minisearch, @dnd-kit, lucide-react, React — MIT</li>
              <li>PP-OCRv6_tiny, PP-OCRv5, SLANet_plus — Apache-2.0 (PaddleOCR)</li>
              <li>pix2text-mfr-int8 — MIT (Breezedeus / Microsoft TrOCR)</li>
              <li>IBM Plex Sans &amp; Mono, Liberation Sans — SIL OFL 1.1</li>
            </ul>
            <a
              href={`${import.meta.env.BASE_URL}third-party-licenses.txt`}
              target="_blank"
              rel="noopener"
              className="mt-2 inline-block text-cobalt underline hover:no-underline"
            >
              Full licence texts
            </a>
          </div>

          <p className="flex flex-wrap gap-x-4 gap-y-1">
            <a
              href={`${import.meta.env.BASE_URL}privacy/`}
              target="_blank"
              rel="noopener"
              className="text-cobalt underline hover:no-underline"
            >
              Privacy policy
            </a>
            <a
              href={`${import.meta.env.BASE_URL}terms/`}
              target="_blank"
              rel="noopener"
              className="text-cobalt underline hover:no-underline"
            >
              Terms of use
            </a>
            <a
              href="mailto:hello@timedoco.com"
              className="text-cobalt underline hover:no-underline"
            >
              hello@timedoco.com
            </a>
          </p>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-control border border-line px-3 text-xs font-medium text-ink hover:bg-cobalt-subtle"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
