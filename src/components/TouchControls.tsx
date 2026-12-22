import { useEffect, useRef, useState } from "react";
import { Hand, PenLine } from "lucide-react";

/** Tracks a CSS media query, e.g. "(any-pointer: coarse)". */
export function useMediaQuery(query: string): boolean {
  const get = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

// Fingers on the screen right now, wherever they landed. Window capture listeners run before
// React's own, so a component's pointerdown handler already counts the finger it is handling.
const touchPointers = new Set<number>();
let touchTrackerInstalled = false;

function installTouchTracker() {
  if (touchTrackerInstalled || typeof window === "undefined") return;
  touchTrackerInstalled = true;
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch") touchPointers.add(e.pointerId);
    },
    true
  );
  const lift = (e: PointerEvent) => touchPointers.delete(e.pointerId);
  window.addEventListener("pointerup", lift, true);
  window.addEventListener("pointercancel", lift, true);
}
installTouchTracker();

/** How many fingers are on the screen. */
export function touchPointerCount(): number {
  return touchPointers.size;
}

/**
 * While `active` (a box is being drawn, moved or resized), a second finger anywhere on the
 * screen calls `onCancel`: two fingers mean move or zoom the page, not draw.
 */
export function useSecondTouchCancels(active: boolean, onCancel: () => void) {
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    if (!active) return;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "touch" && touchPointers.size > 1) cancelRef.current();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [active]);
}

/** True when the device has a touch screen (phones, tablets, touch laptops). */
export function useTouchScreen(): boolean {
  return useMediaQuery("(any-pointer: coarse)");
}

/** True below Tailwind's `sm` breakpoint (phones held upright). */
export function useNarrowScreen(): boolean {
  return useMediaQuery("(max-width: 639px)");
}

/**
 * Draw / Move switch for the drawing tools on touch screens. In Draw, one finger draws a
 * box and two fingers move or zoom the page; in Move, one finger moves the page too.
 */
export function DrawMoveToggle({
  panMode,
  onChange,
}: {
  panMode: boolean;
  onChange: (panMode: boolean) => void;
}) {
  const base =
    "inline-flex h-9 items-center gap-1.5 rounded-[3px] px-3 text-xs font-medium transition-colors";
  return (
    <div
      role="group"
      aria-label="What one finger does"
      className="flex shrink-0 items-center gap-0.5 rounded-control border border-line bg-page p-0.5"
    >
      <button
        type="button"
        aria-pressed={!panMode}
        onClick={() => onChange(false)}
        className={`${base} ${!panMode ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"}`}
      >
        <PenLine className="h-3.5 w-3.5" />
        Draw
      </button>
      <button
        type="button"
        aria-pressed={panMode}
        onClick={() => onChange(true)}
        className={`${base} ${panMode ? "bg-sheet text-ink shadow-sm" : "text-ink-soft"}`}
      >
        <Hand className="h-3.5 w-3.5" />
        Move
      </button>
    </div>
  );
}
