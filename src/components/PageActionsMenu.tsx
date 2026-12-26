import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftToLine,
  ArrowRightLeft,
  ArrowRightToLine,
  CornerDownRight,
  CornerUpLeft,
  Crop,
  Eye,
  PenTool,
  RotateCcw,
  RotateCw,
  ScanText,
  Scissors,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import type { StudioMode } from "./QuickPeekModal";

export type PageAction =
  | { kind: "tool"; mode: StudioMode }
  | { kind: "rotate"; delta: 90 | -90 }
  | { kind: "moveFront" }
  | { kind: "moveBack" }
  | { kind: "moveTo" }
  | { kind: "moveSelectedBefore" }
  | { kind: "moveSelectedAfter" }
  | { kind: "splitAfter" }
  | { kind: "delete" };

interface PageActionsMenuProps {
  /** Viewport position to open at (a right-click point or the ⋯ button corner). */
  x: number;
  y: number;
  title: string;
  isScan: boolean;
  canSplitAfter?: boolean;
  canMoveFront?: boolean;
  canMoveBack?: boolean;
  /** Number of currently selected pages when this page is not part of that selection. */
  insertSelectedCount?: number;
  onAction: (action: PageAction) => void;
  onClose: () => void;
}

interface Item {
  label: string;
  hint?: string;
  icon: ComponentType<{ className?: string }>;
  action: PageAction;
  danger?: boolean;
}

/**
 * Every page tool in one place, opened from a page card's ⋯ button or by right-clicking
 * the card, so nothing needs Page Studio to be found first.
 */
export function PageActionsMenu({
  x,
  y,
  title,
  isScan,
  canSplitAfter = false,
  canMoveFront = true,
  canMoveBack = true,
  insertSelectedCount = 0,
  onAction,
  onClose,
}: PageActionsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  const arrangeItems: Item[] = [
    ...(insertSelectedCount > 0
      ? [
          {
            label: `Move ${insertSelectedCount} selected before this page`,
            icon: CornerUpLeft,
            action: { kind: "moveSelectedBefore" as const },
          },
          {
            label: `Move ${insertSelectedCount} selected after this page`,
            icon: CornerDownRight,
            action: { kind: "moveSelectedAfter" as const },
          },
        ]
      : []),
    ...(canMoveFront
      ? [{ label: "Move to front", icon: ArrowLeftToLine, action: { kind: "moveFront" as const } }]
      : []),
    ...(canMoveBack
      ? [{ label: "Move to back", icon: ArrowRightToLine, action: { kind: "moveBack" as const } }]
      : []),
    {
      label: "Move to page / document…",
      icon: ArrowRightLeft,
      action: { kind: "moveTo" as const },
    },
  ];

  const groups: Item[][] = [
    [
      { label: "Open", hint: "Space", icon: Eye, action: { kind: "tool", mode: "preview" } },
      { label: "Fill & Sign", hint: "S", icon: PenTool, action: { kind: "tool", mode: "fill-sign" } },
      { label: "Magic Copy", hint: "M", icon: ScanText, action: { kind: "tool", mode: "magic-copy" } },
      { label: "Smart Crop", hint: "C", icon: Crop, action: { kind: "tool", mode: "crop" } },
      { label: "Redact", icon: Square, action: { kind: "tool", mode: "redact" } },
      {
        label: isScan ? "Clean Scan" : "Clean Scan (for scanned pages)",
        icon: Sparkles,
        action: { kind: "tool", mode: "clean-scan" },
      },
    ],
    arrangeItems,
    [
      { label: "Rotate left", icon: RotateCcw, action: { kind: "rotate", delta: -90 } },
      { label: "Rotate right", icon: RotateCw, action: { kind: "rotate", delta: 90 } },
      ...(canSplitAfter
        ? [{ label: "Split after this page", icon: Scissors, action: { kind: "splitAfter" as const } }]
        : []),
    ],
    [{ label: "Delete page", hint: "Del", icon: Trash2, action: { kind: "delete" }, danger: true }],
  ];

  // Keep the menu on screen.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    const top = y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height) : y;
    setPos({ left, top });
  }, [x, y]);

  // The parent passes a new onClose on every render; keep the latest in a ref so the
  // listeners below are attached once and focus is not reset while the user arrows around.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const onClose = () => onCloseRef.current();
    const openedAt = performance.now();
    const items = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']") ?? []);
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const list = items();
        const cur = list.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "ArrowDown" ? (cur + 1) % list.length : (cur - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };
    // Right-clicking a half-visible card focuses it and the browser scrolls it into view
    // straight away; only a scroll that comes later is the user moving on.
    const onScroll = () => {
      if (performance.now() - openedAt > 300) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={title}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-60 max-h-[calc(100vh-16px)] w-64 overflow-y-auto rounded-panel border border-line bg-sheet p-1 text-ink shadow-lg"
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="truncate px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
        {title}
      </p>
      {groups.map((items, gi) => (
        <div key={gi}>
          {gi > 0 && <div className="my-1 h-px bg-line" role="separator" />}
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onAction(item.action);
              }}
              className={`flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-xs transition-colors focus:outline-none ${
                item.danger
                  ? "text-over hover:bg-over-bg focus:bg-over-bg"
                  : "text-ink hover:bg-cobalt-subtle focus:bg-cobalt-subtle"
              }`}
            >
              <item.icon className={`h-3.5 w-3.5 shrink-0 ${item.danger ? "" : "text-ink-soft"}`} />
              <span className="flex-1">{item.label}</span>
              {item.hint && (
                <kbd className="rounded-[3px] border border-line px-1 font-mono text-[10px] text-ink-soft">
                  {item.hint}
                </kbd>
              )}
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body
  );
}
