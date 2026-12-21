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
      className="fixed bottom-20 right-4 z-80 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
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
            <div className="min-w-0 flex-1">
              <span className="leading-snug">{t.message}</span>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.onClick();
                    onDismiss(t.id);
                  }}
                  className="ml-2 inline-flex rounded-control border border-current/25 px-1.5 py-0.5 text-[11px] font-medium hover:bg-cobalt-subtle"
                >
                  {t.action.label}
                </button>
              )}
            </div>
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
