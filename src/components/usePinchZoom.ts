import { useEffect, useRef } from "react";

/**
 * Two-finger pinch-to-zoom and pan for Page Studio on touch screens.
 *
 * The browser's own pinch-zoom is switched off over the page area (`touch-action: pan-x
 * pan-y` on the scroller), because it magnifies the whole app, toolbars included, and
 * leaves the page blurry. Instead, two fingers zoom just the page:
 *
 * - While the fingers move, the page frame (`[data-page-frame]`) is scaled with a CSS
 *   transform around the point between the fingers, which is smooth and costs nothing.
 * - When they lift, the new zoom is committed (the page re-renders sharp once) and the
 *   scroll position is adjusted so the point that was under the fingers stays there.
 *
 * One finger is left alone: it scrolls natively, or draws in Magic Copy and Redact, whose
 * drawing surfaces (`[data-draw-surface]`) use `touch-action: none`. On those surfaces the
 * browser doesn't scroll at all, so two-finger panning is done here too.
 */
export function usePinchZoom(
  /** Element the gestures are listened for on; scrollers and frames are found inside it. */
  host: HTMLElement | null,
  opts: {
    zoom: number;
    minZoom: number;
    maxZoom: number;
    onZoom: (zoom: number) => void;
  }
) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    if (!host) return;

    type Gesture = {
      scroller: HTMLElement;
      frame: HTMLElement;
      startDist: number;
      startMid: { x: number; y: number };
      startScroll: { left: number; top: number };
      /** Point under the fingers, in frame pixels at the starting zoom */
      anchor: { x: number; y: number };
      panHere: boolean;
      /** Whether this hook moves the page; decided on the first move (see onMove). */
      jsPan: boolean | null;
      scale: number;
      mid: { x: number; y: number };
    };
    let g: Gesture | null = null;

    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const midpoint = (t: TouchList) => ({
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    });

    const begin = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      const scroller = target?.closest<HTMLElement>("[data-page-scroller]");
      const frame = scroller?.querySelector<HTMLElement>("[data-page-frame]");
      if (!scroller || !frame) return;
      const mid = midpoint(e.touches);
      const r = frame.getBoundingClientRect();
      g = {
        scroller,
        frame,
        startDist: Math.max(1, dist(e.touches)),
        startMid: mid,
        startScroll: { left: scroller.scrollLeft, top: scroller.scrollTop },
        anchor: { x: mid.x - r.left, y: mid.y - r.top },
        panHere: Boolean(target?.closest("[data-draw-surface]")),
        jsPan: null,
        scale: 1,
        mid,
      };
      frame.style.transformOrigin = `${g.anchor.x}px ${g.anchor.y}px`;
      frame.style.willChange = "transform";
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && !g) begin(e);
    };

    const onMove = (e: TouchEvent) => {
      if (!g || e.touches.length < 2) return;
      // Pan here unless the browser is already scrolling (a first finger began a native
      // scroll before the second landed: its moves can no longer be cancelled). Moving the
      // page here as well would move it twice as far.
      if (g.jsPan === null) g.jsPan = g.panHere || e.cancelable;
      if (g.jsPan && e.cancelable) e.preventDefault();
      const { zoom, minZoom, maxZoom } = optsRef.current;
      const raw = dist(e.touches) / g.startDist;
      g.scale = Math.min(maxZoom, Math.max(minZoom, zoom * raw)) / zoom;
      g.mid = midpoint(e.touches);
      g.frame.style.transform = `scale(${g.scale})`;
      if (g.jsPan) {
        g.scroller.scrollLeft = g.startScroll.left - (g.mid.x - g.startMid.x);
        g.scroller.scrollTop = g.startScroll.top - (g.mid.y - g.startMid.y);
      }
    };

    const end = () => {
      if (!g) return;
      const { scroller, frame, scale, anchor, mid } = g;
      g = null;
      frame.style.transform = "";
      frame.style.transformOrigin = "";
      frame.style.willChange = "";
      if (Math.abs(scale - 1) < 0.02) return;
      const { zoom, onZoom } = optsRef.current;
      onZoom(Number((zoom * scale).toFixed(3)));
      // After React lays the page out at the new width, scroll so the anchor point is back
      // under the fingers.
      requestAnimationFrame(() => {
        const r = frame.getBoundingClientRect();
        scroller.scrollLeft += r.left + anchor.x * scale - mid.x;
        scroller.scrollTop += r.top + anchor.y * scale - mid.y;
      });
    };

    const onEnd = (e: TouchEvent) => {
      if (g && e.touches.length < 2) end();
    };

    host.addEventListener("touchstart", onStart, { passive: true });
    host.addEventListener("touchmove", onMove, { passive: false });
    host.addEventListener("touchend", onEnd);
    host.addEventListener("touchcancel", onEnd);
    return () => {
      end();
      host.removeEventListener("touchstart", onStart);
      host.removeEventListener("touchmove", onMove);
      host.removeEventListener("touchend", onEnd);
      host.removeEventListener("touchcancel", onEnd);
    };
  }, [host]);
}

