import { useEffect, useRef, useState } from "react";
import { Check, FileMinus2, Hash, Save, ShieldAlert, Wrench } from "lucide-react";

export type Phase4Tool = "blankPages" | "stamps" | "xray";

interface ToolsMenuProps {
  autosaveEnabled: boolean;
  autosaveLockedByOtherTab: boolean;
  onOpenTool: (tool: Phase4Tool) => void;
  onToggleAutosave: () => void;
}

export function ToolsMenu({
  autosaveEnabled,
  autosaveLockedByOtherTab,
  onOpenTool,
  onToggleAutosave,
}: ToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const focusables = () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>("[role^='menuitem']:not(:disabled)") ??
          []
      );

    // Focus first item on open for keyboard users
    const items = focusables();
    items[0]?.focus();

    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const list = focusables();
        if (list.length === 0) return;
        e.preventDefault();
        const cur = list.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "ArrowDown"
            ? (cur + 1) % list.length
            : (cur - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const select = (action: () => void) => {
    setOpen(false);
    buttonRef.current?.focus();
    action();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors ${
          open
            ? "border-cobalt bg-cobalt-subtle text-cobalt"
            : "border-line bg-sheet text-ink hover:border-cobalt hover:text-cobalt"
        }`}
      >
        <Wrench className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Tools</span>
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Tools"
          className="absolute right-0 top-10 z-60 w-64 rounded-panel border border-line bg-sheet p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => select(() => onOpenTool("blankPages"))}
            className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none"
          >
            <FileMinus2 className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
            <span>Remove blank pages…</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => select(() => onOpenTool("stamps"))}
            className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none"
          >
            <Hash className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
            <span>Page numbers &amp; Bates…</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => select(() => onOpenTool("xray"))}
            className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
            <span>Privacy X-Ray…</span>
          </button>

          <div className="my-1 h-px bg-line" role="separator" />

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={autosaveEnabled}
            disabled={autosaveLockedByOtherTab}
            onClick={() => select(onToggleAutosave)}
            className="flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="flex items-center gap-2.5">
              <Save className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
              <span>
                {autosaveLockedByOtherTab
                  ? "Autosave is on in another tab"
                  : "Keep my workspace if I close the tab"}
              </span>
            </span>
            {autosaveEnabled && !autosaveLockedByOtherTab && (
              <Check className="h-3.5 w-3.5 shrink-0 text-cobalt" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
