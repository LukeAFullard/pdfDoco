import { useRef } from "react";
import { Keyboard, X } from "lucide-react";
import { useNativeDialog } from "./useNativeDialog";

interface ShortcutsModalProps {
  onClose: () => void;
}

const GROUPS: Array<{ title: string; items: Array<{ keys: string[]; label: string }> }> = [
  {
    title: "Workspace",
    items: [
      { keys: ["/", "Ctrl+K"], label: "Search across all documents" },
      { keys: ["Ctrl+A"], label: "Select all pages" },
      { keys: ["Ctrl+Z"], label: "Undo" },
      { keys: ["Ctrl+Shift+Z"], label: "Redo" },
      { keys: ["Del"], label: "Delete selected pages" },
      { keys: ["Esc"], label: "Close modal, leave tool or clear selection" },
      { keys: ["?"], label: "Open this shortcuts guide" },
    ],
  },
  {
    title: "Page tools",
    items: [
      { keys: ["Space", "Enter"], label: "Open focused page in Page Studio" },
      { keys: ["S"], label: "Fill & Sign on selected page" },
      { keys: ["M"], label: "Magic Copy on selected page" },
      { keys: ["C"], label: "Smart Crop on selected page" },
      { keys: ["Shift+F10"], label: "Open actions menu for a page" },
    ],
  },
  {
    title: "Inside Page Studio",
    items: [
      { keys: ["1–6"], label: "Switch mode (Preview, Fill & Sign, Copy, Crop, Redact, Clean)" },
      { keys: ["←", "→"], label: "Previous / next page" },
      { keys: ["+", "-"], label: "Zoom in / out" },
    ],
  },
];

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useNativeDialog(dialogRef, onClose);

  return (
    <dialog
      ref={dialogRef}
      aria-label="Keyboard shortcuts"
      className="m-auto w-full max-w-lg rounded-panel border border-line bg-sheet p-0 text-ink shadow-xl backdrop:bg-ink/50 backdrop:backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-cobalt" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">Keyboard shortcuts</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
                {group.title}
              </h3>
              <ul className="divide-y divide-line/60 rounded-control border border-line bg-page">
                {group.items.map((item) => (
                  <li
                    key={item.label}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="text-ink">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k, idx) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          {idx > 0 && <span className="text-[10px] text-ink-soft">/</span>}
                          <kbd className="rounded-[3px] border border-line bg-sheet px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                            {k}
                          </kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
    </dialog>
  );
}
