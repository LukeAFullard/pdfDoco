import { useEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import {
  Check,
  Crop,
  FileMinus2,
  Hash,
  Keyboard,
  PenTool,
  Save,
  ScanText,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import type { StudioMode } from "./QuickPeekModal";

export type Phase4Tool = "blankPages" | "stamps" | "xray";

/** Extra items shown only on narrow screens, where the top bar has no room for them. */
export interface CompactMenuItem {
  label: string;
  icon: ComponentType<{ className?: string }>;
  checked?: boolean;
  onSelect: () => void;
}

interface ToolsMenuProps {
  autosaveEnabled: boolean;
  autosaveLockedByOtherTab: boolean;
  /** Label for the page the page tools act on, e.g. "page 3 of Lease". */
  pageToolsTarget?: string;
  compactItems?: CompactMenuItem[];
  onOpenTool: (tool: Phase4Tool) => void;
  onOpenPageTool?: (mode: Exclude<StudioMode, "preview">) => void;
  onOpenShortcuts?: () => void;
  onToggleAutosave: () => void;
}

const PAGE_TOOLS: Array<{
  mode: Exclude<StudioMode, "preview">;
  label: string;
  hint: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { mode: "fill-sign", label: "Fill & Sign", hint: "S", icon: PenTool },
  { mode: "magic-copy", label: "Magic Copy", hint: "M", icon: ScanText },
  { mode: "crop", label: "Smart Crop", hint: "C", icon: Crop },
  { mode: "redact", label: "Redact", hint: "", icon: Square },
  { mode: "clean-scan", label: "Clean Scan", hint: "", icon: Sparkles },
];

export function ToolsMenu({
  autosaveEnabled,
  autosaveLockedByOtherTab,
  pageToolsTarget,
  compactItems,
  onOpenTool,
  onOpenPageTool,
  onOpenShortcuts,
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
      ).filter((el) => el.offsetParent !== null); // skip items hidden at this screen size

    // Focus first item on open for keyboard users
    const items = focusables();
    items[0]?.focus();

    const onPointerDown = (e: PointerEvent) => {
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

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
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
        aria-label="Tools"
        title="Tools: page tools, blank pages, page numbers, Privacy X-Ray"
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
          className="absolute right-0 top-10 z-60 max-h-[calc(100vh-4rem)] w-64 overflow-y-auto rounded-panel border border-line bg-sheet p-1 shadow-lg sm:left-0 sm:right-auto"
        >
          {onOpenPageTool && (
            <>
              <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
                Page tools{pageToolsTarget ? ` · ${pageToolsTarget}` : ""}
              </p>
              {PAGE_TOOLS.map((t) => (
                <button
                  key={t.mode}
                  type="button"
                  role="menuitem"
                  onClick={() => select(() => onOpenPageTool(t.mode))}
                  className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none"
                >
                  <t.icon className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
                  <span className="flex-1">{t.label}</span>
                  {t.hint && (
                    <kbd className="rounded-[3px] border border-line px-1 font-mono text-[10px] text-ink-soft">
                      {t.hint}
                    </kbd>
                  )}
                </button>
              ))}
              <div className="my-1 h-px bg-line" role="separator" />
              <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
                Whole workspace
              </p>
            </>
          )}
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

          {onOpenShortcuts && (
            <button
              type="button"
              role="menuitem"
              onClick={() => select(onOpenShortcuts)}
              className="hidden w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none sm:flex"
            >
              <Keyboard className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
              <span className="flex-1">Keyboard shortcuts</span>
              <kbd className="rounded-[3px] border border-line px-1 font-mono text-[10px] text-ink-soft">
                ?
              </kbd>
            </button>
          )}

          {compactItems && compactItems.length > 0 && (
            <div className="sm:hidden">
              <div className="my-1 h-px bg-line" role="separator" />
              {compactItems.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={item.checked}
                  onClick={() => select(item.onSelect)}
                  className="flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-xs text-ink transition-colors hover:bg-cobalt-subtle focus:bg-cobalt-subtle focus:outline-none"
                >
                  <span className="flex items-center gap-2.5">
                    <item.icon className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
                    <span>{item.label}</span>
                  </span>
                  {item.checked && <Check className="h-3.5 w-3.5 shrink-0 text-cobalt" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
