import { X } from "lucide-react";
import type { ToastMessage } from "../state/types";

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 top-16 z-80 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((t) => {
        const toneClasses =
          t.tone === "error"
            ? "border-over/40 bg-sheet text-over"
            : t.tone === "warning"
              ? "border-near/40 bg-sheet text-near"
              : t.tone === "success"
                ? "border-fits/40 bg-sheet text-fits"
                : "border-line bg-sheet text-ink";
        return (
          <div
            key={t.id}
            className={`flex items-start justify-between gap-2 rounded-panel border px-3 py-2 text-xs shadow-md ${toneClasses}`}
          >
            <span className="leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
