import { ShieldCheck, X } from "lucide-react";

interface AboutModalProps {
  onClose: () => void;
}

export function AboutModal({ onClose }: AboutModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Privacy and licenses"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-panel border border-line bg-sheet p-5 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-fits" />
            <h2 className="text-sm font-semibold text-ink">Privacy & Open-Source Licenses</h2>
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
            splitting, rotating, and exporting happen directly inside your browser. Files and
            passwords are never uploaded or saved to disk.
          </p>
          <p>
            <strong className="text-ink">No tracking or external fonts:</strong> IBM Plex Sans and
            IBM Plex Mono are bundled locally. No analytics or telemetry run inside this app.
          </p>
          <div className="rounded-control border border-line bg-page p-3">
            <p className="font-medium text-ink">License: MIT (pdfDoco)</p>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
              <li>pdfjs-dist — Apache-2.0</li>
              <li>@llamaindex/liteparse-wasm — Apache-2.0 (PDFium: Apache-2.0/BSD-3)</li>
              <li>diff-match-patch — Apache-2.0 · pixelmatch — ISC</li>
              <li>@cantoo/pdf-lib, @cantoo/fontkit, page-flip — MIT</li>
              <li>fflate, minisearch, @dnd-kit, lucide-react, React — MIT</li>
              <li>IBM Plex Sans &amp; Mono, Liberation Sans — SIL OFL 1.1</li>
            </ul>
          </div>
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
