import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

interface ToolSheetProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Right-side tool drawer (380 px on desktop, bottom sheet on mobile) that keeps
 * the page canvas visible while users adjust stamps, blank pages, or X-Ray options.
 */
export function ToolSheet({ title, subtitle, onClose, children, footer }: ToolSheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label={title}
      className="fixed inset-x-0 bottom-0 z-50 flex max-h-[82vh] flex-col rounded-t-[8px] border border-line bg-sheet shadow-xl sm:inset-x-auto sm:bottom-0 sm:right-0 sm:top-14 sm:max-h-none sm:w-[380px] sm:rounded-none sm:border-b-0 sm:border-r-0 sm:border-t-0 sm:border-l"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[11px] leading-snug text-ink-soft">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>

      {footer && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-sheet px-4 py-3">
          {footer}
        </div>
      )}
    </aside>
  );
}
