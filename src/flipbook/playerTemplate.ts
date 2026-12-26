import pageFlipBrowserRaw from "page-flip/dist/js/page-flip.browser.js?raw";

export interface FlipbookLinkOverlay {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  href?: string;
  /** 1-based target page number inside the exported flipbook (internal jump). */
  targetPage?: number;
}

export interface FlipbookTextSpan {
  text: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface FlipbookPageAsset {
  pageNumber: number; // 1-based
  aspectRatio: number; // width / height
  /** Relative path in ZIP mode (e.g. "pages/page-001.webp") or data URI in single-file mode. */
  src: string;
  links: FlipbookLinkOverlay[];
  textSpans: FlipbookTextSpan[];
}

/** One entry of the flipbook's Contents panel, built from the PDF's bookmarks. */
export interface FlipbookTocItem {
  title: string;
  /** 1-based page number inside the flipbook. */
  page: number;
  children: FlipbookTocItem[];
}

export interface FlipbookHtmlConfig {
  title: string;
  bgColor: string;
  isDark: boolean;
  pages: FlipbookPageAsset[];
  includeSearchText: boolean;
  includeDownloadPdf: boolean;
  /** Relative filename in ZIP mode or data URI in single-file mode. */
  pdfHref?: string;
  pdfDownloadName?: string;
  /** Optional public hosting base URL (e.g. "https://example.com/book/"). Omitted if empty. */
  hostingUrl?: string;
  /** When true, inline CSS/JS directly into index.html (single-file export & live preview). */
  inlineAssets: boolean;
  /** Optional override for external cover path used in og:image (ZIP mode defaults to "pages/page-001.webp"). */
  ogCoverPath?: string;
  /** Bookmarks shown in a Contents panel. Omitted or empty hides the panel. */
  contents?: FlipbookTocItem[];
  /** 1-based page to open at when the URL has no #page=N (keeps the live preview's place). */
  startPage?: number;
  /** One page, two pages, or decide from the screen (default). */
  startView?: "auto" | "single" | "double";
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isSafeExternalUrl(uri: string): boolean {
  try {
    const parsed = new URL(uri.trim());
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function normalizeHostingBase(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!isSafeExternalUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return trimmed.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Inline stroke icons (24-unit viewBox) so the exported player has no external assets. */
const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
  spread:
    '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  contents: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  fullscreen:
    '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  prev: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
} as const;

function icon(name: keyof typeof ICONS): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

export function buildFlipbookCss(bgColor: string, isDark: boolean): string {
  const barBg = isDark ? "rgba(22, 32, 43, 0.94)" : "rgba(255, 255, 255, 0.94)";
  const barBorder = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(22, 32, 43, 0.14)";
  const fg = isDark ? "#f2f4f7" : "#16202b";
  const fgMuted = isDark ? "#a7b1bd" : "#5a6776";
  const accent = isDark ? "#e0b15e" : "#8a6118";
  const accentSubtle = isDark ? "rgba(224, 177, 94, 0.16)" : "rgba(154, 110, 34, 0.1)";

  return `
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;padding:0;height:100%;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:${escapeHtml(bgColor)};color:${fg};overflow:hidden;-webkit-text-size-adjust:100%}
button,input{font:inherit}
.fb-root{display:flex;flex-direction:column;height:100%;width:100%}
.fb-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;height:48px;padding:0 10px;background:${barBg};border-bottom:1px solid ${barBorder};-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);z-index:30;flex-shrink:0}
.fb-title{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto}
.fb-controls{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.fb-group{display:inline-flex;align-items:center;gap:2px}
.fb-btn{appearance:none;-webkit-appearance:none;border:1px solid ${barBorder};background:transparent;color:${fg};border-radius:6px;height:30px;min-width:30px;padding:0 7px;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;text-decoration:none;line-height:1;white-space:nowrap}
.fb-btn svg,.fb-nav svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
.fb-btn:hover{border-color:${accent};color:${accent}}
.fb-btn:focus-visible,.fb-nav:focus-visible,.fb-input:focus-visible,.fb-thumb:focus-visible,.fb-toc-item:focus-visible{outline:2px solid ${accent};outline-offset:1px}
.fb-btn:disabled{opacity:.38;cursor:default;border-color:${barBorder};color:${fg}}
.fb-btn[aria-pressed="true"]{border-color:${accent};color:${accent};background:${accentSubtle}}
.fb-zoom-val{min-width:50px;font-variant-numeric:tabular-nums}
.fb-pagebox{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:${fgMuted};font-variant-numeric:tabular-nums;white-space:nowrap}
.fb-input{height:30px;border-radius:6px;border:1px solid ${barBorder};background:transparent;color:${fg};font-size:12px;outline:none}
.fb-input:focus{border-color:${accent}}
.fb-page-input{width:4ch;min-width:4ch;text-align:center;padding:0 4px;font-variant-numeric:tabular-nums;box-sizing:content-box}
.fb-search{position:relative;display:inline-flex;align-items:center}
.fb-search svg{position:absolute;left:8px;width:14px;height:14px;fill:none;stroke:${fgMuted};stroke-width:2;stroke-linecap:round;pointer-events:none}
.fb-search-input{width:150px;padding:0 8px 0 27px;-webkit-appearance:none;appearance:none}
.fb-stage{position:relative;flex:1;overflow:hidden;touch-action:pan-y}
.fb-stage.is-zoomed{touch-action:none;-webkit-user-select:none;user-select:none}
.fb-zoom-layer{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;transform-origin:0 0;transition:transform .18s ease}
.fb-zoom-layer.no-anim{transition:none}
.fb-stage.is-zoomed .fb-zoom-layer{cursor:grab}
.fb-stage.is-dragging .fb-zoom-layer{cursor:grabbing}
.fb-book{flex:0 0 auto}
.pf-page{position:relative;background:#fff;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.18)}
.pf-page img{display:block;width:100%;height:100%;object-fit:contain;-webkit-user-select:none;user-select:none;-webkit-user-drag:none;pointer-events:none}
.pf-page img:not([src]){visibility:hidden}
.pf-link{position:absolute;display:block;z-index:5;border-radius:2px;transition:background .15s}
.pf-link:hover{background:rgba(42,75,215,.12);outline:1px solid rgba(42,75,215,.35)}
.pf-text-layer{position:absolute;top:0;left:0;right:0;bottom:0;z-index:3;color:transparent;overflow:hidden}
.pf-text-span{position:absolute;white-space:nowrap;line-height:1;color:transparent;transform-origin:left bottom}
.pf-text-span::selection{background:rgba(217,165,74,.38);color:transparent}
.pf-text-span.is-match{background:rgba(232,170,40,.5);border-radius:2px;box-shadow:0 0 0 1px rgba(180,120,10,.55)}
.fb-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:15;width:40px;height:56px;border-radius:8px;border:1px solid ${barBorder};background:${barBg};color:${fg};cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.fb-nav svg{width:22px;height:22px}
.fb-nav:hover{border-color:${accent};color:${accent}}
.fb-nav:disabled{opacity:0;pointer-events:none}
.fb-nav-prev{left:12px}
.fb-nav-next{right:12px}
.fb-thumbs{display:none;position:absolute;bottom:0;left:0;right:0;height:112px;background:${barBg};border-top:1px solid ${barBorder};padding:8px 12px;gap:8px;overflow-x:auto;align-items:center;z-index:25;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.fb-thumbs.is-open{display:flex}
.fb-thumb{border:2px solid transparent;border-radius:4px;padding:0;background:#fff;cursor:pointer;height:86px;flex-shrink:0;overflow:hidden;position:relative}
.fb-thumb.is-active{border-color:${accent}}
.fb-thumb img{height:100%;width:100%;object-fit:contain;display:block}
.fb-thumb span{position:absolute;bottom:2px;right:3px;font-size:10px;background:rgba(0,0,0,.65);color:#fff;padding:0 4px;border-radius:2px}
.fb-panel{position:absolute;z-index:26;background:${barBg};border:1px solid ${barBorder};box-shadow:0 10px 30px rgba(0,0,0,.2);display:flex;flex-direction:column;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.fb-toc{top:8px;left:8px;bottom:8px;width:320px;max-width:calc(100% - 16px);border-radius:8px}
.fb-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 6px 6px 14px;border-bottom:1px solid ${barBorder};font-size:13px;font-weight:600}
.fb-panel-head .fb-btn{border-color:transparent}
.fb-toc-list{overflow:auto;padding:6px;flex:1;-webkit-overflow-scrolling:touch}
.fb-toc-list ul{list-style:none;margin:0;padding:0}
.fb-toc-list ul ul{padding-left:14px}
.fb-toc-item{display:flex;width:100%;align-items:baseline;justify-content:space-between;gap:12px;text-align:left;border:0;background:transparent;color:${fg};font-size:13px;line-height:1.35;padding:7px 8px;border-radius:5px;cursor:pointer}
.fb-toc-item:hover,.fb-toc-item.is-current{background:${accentSubtle};color:${accent}}
.fb-toc-pg{color:${fgMuted};font-variant-numeric:tabular-nums;font-size:12px;flex-shrink:0}
.fb-search-nav{position:absolute;top:10px;left:50%;transform:translateX(-50%);z-index:24;display:flex;align-items:center;gap:2px;padding:3px 3px 3px 12px;border-radius:999px;background:${barBg};border:1px solid ${barBorder};box-shadow:0 4px 14px rgba(0,0,0,.14);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.fb-search-nav span{margin-right:4px}
.fb-search-nav .fb-btn{height:26px;min-width:26px;padding:0;border-radius:999px;border-color:transparent}
.fb-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (max-width:680px){
  .fb-title{display:none}
  .fb-bar{padding:0 6px}
  .fb-controls{gap:4px;width:100%;justify-content:space-between}
  .fb-search-input{width:100px}
  .fb-hide-sm{display:none!important}
  .fb-nav{width:30px;height:44px;opacity:.9}
  .fb-nav-prev{left:4px}
  .fb-nav-next{right:4px}
  .fb-thumbs{height:96px;padding:6px 8px}
  .fb-thumb{height:74px}
}
@media (max-width:420px){
  .fb-hide-xs{display:none!important}
  .fb-search-input{width:88px}
}
`.trim();
}

/**
 * Self-contained adapter wrapping pinned page-flip@2.0.7 in HTML mode (loadFromHTML).
 * One PageFlip instance lives for the whole session: page-flip's animation loop never
 * stops, so view changes and window resizes resize the same book instead of rebuilding it.
 * Zoom is a CSS transform on a layer around the book; while zoomed (or pinching), page-flip's
 * own mouse and touch handlers are kept out so dragging pans instead of turning pages.
 */
export function buildFlipbookJs(): string {
  const adapter = `
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  var stageEl = $("fb-stage");
  var zoomLayer = $("fb-zoom-layer");
  var pagesSrc = $("fb-pages");
  if (!stageEl || !zoomLayer || !pagesSrc || !window.St || !window.St.PageFlip) return;

  var prevBtn = $("fb-prev"), nextBtn = $("fb-next");
  var zoomInBtn = $("fb-zoom-in"), zoomOutBtn = $("fb-zoom-out"), zoomResetBtn = $("fb-zoom-reset");
  var pageInput = $("fb-page-input"), liveEl = $("fb-live");
  var viewBtn = $("fb-view-btn"), thumbsBtn = $("fb-thumbs-btn"), thumbsEl = $("fb-thumbs");
  var tocBtn = $("fb-toc-btn"), tocEl = $("fb-toc"), tocCloseBtn = $("fb-toc-close");
  var fullBtn = $("fb-full-btn");
  var dlBtn = $("fb-download");
  var searchInput = $("fb-search"), searchNav = $("fb-search-nav"), searchCount = $("fb-search-count");
  var searchPrevBtn = $("fb-search-prev"), searchNextBtn = $("fb-search-next"), searchClearBtn = $("fb-search-clear");

  var pageEls = Array.prototype.slice.call(pagesSrc.querySelectorAll(".pf-page"));
  var total = pageEls.length;
  if (total === 0) return;
  var srcs = pageEls.map(function (el) {
    var img = el.querySelector("img");
    return img ? img.getAttribute("data-src") || "" : "";
  });
  var aspect = parseFloat(stageEl.getAttribute("data-aspect") || "0.75") || 0.75;
  var NARROW = 680;
  var MAX_ZOOM = 4;
  var ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4];

  function clampIdx(i) { return Math.max(0, Math.min(total - 1, i)); }
  function isNarrow() { return stageEl.clientWidth < NARROW; }
  function isUi(t) {
    return !!(t && t.closest && t.closest("button, input, .fb-panel, .fb-thumbs, .fb-search-nav"));
  }
  function pageFromHash() {
    var m = (window.location.hash || "").match(/page=(\\d+)/i);
    return m ? clampIdx(parseInt(m[1], 10) - 1) : -1;
  }

  // ---- Layout: one page or a two-page spread, sized to fit the stage ----
  var viewMode = stageEl.getAttribute("data-start-view") || "auto";
  function computeLayout() {
    var narrow = isNarrow();
    var sw = Math.max(160, stageEl.clientWidth - (narrow ? 12 : 128));
    var sh = Math.max(160, stageEl.clientHeight - (narrow ? 12 : 40));
    var singleW = Math.min(sw, sh * aspect);
    var spreadW = Math.min(sw / 2, sh * aspect);
    var spread = false;
    if (total > 1 && !narrow) {
      if (viewMode === "double") spread = true;
      else if (viewMode === "auto") spread = spreadW >= singleW * 0.7;
    }
    var w = Math.max(80, Math.floor(spread ? spreadW : singleW));
    return { w: w, h: Math.max(100, Math.floor(w / aspect)), spread: spread };
  }

  var layout = computeLayout();
  var bookEl = document.createElement("div");
  bookEl.id = "fb-book";
  bookEl.className = "fb-book";
  function sizeBook(lay) {
    // page-flip shows two pages only when the block is at least two pages wide
    bookEl.style.width = (lay.spread ? lay.w * 2 : lay.w) + "px";
    bookEl.style.height = lay.h + "px";
    bookEl.style.minWidth = "0px";
    bookEl.style.minHeight = "0px";
  }
  sizeBook(layout);
  zoomLayer.appendChild(bookEl);

  var startIdx = pageFromHash();
  if (startIdx < 0) {
    var startAttr = parseInt(stageEl.getAttribute("data-start-page") || "", 10);
    if (startAttr > 0) startIdx = clampIdx(startAttr - 1);
  }
  var flip = new window.St.PageFlip(bookEl, {
    width: layout.w,
    height: layout.h,
    size: "fixed",
    autoSize: false,
    showCover: total > 2,
    usePortrait: true,
    startPage: startIdx >= 0 ? startIdx : 0,
    flippingTime: 700,
    maxShadowOpacity: 0.35,
    mobileScrollSupport: true,
    clickEventForward: false,
    useMouseEvents: true,
    disableFlipByClick: true,
    showPageCorners: true,
    swipeDistance: 30
  });
  flip.loadFromHTML(pageEls);
  sizeBook(layout);

  // Clicks are limited to page corners (so a double-click can zoom), but page-flip applies
  // that limit to its own turns too, and its "previous" target is not a corner in one-page
  // view: back buttons, swipes and Contents jumps would do nothing. Lift it for those calls.
  (function () {
    var controller = flip.getFlipController();
    var settings = flip.getSettings();
    ["flipNext", "flipPrev"].forEach(function (name) {
      var original = controller[name];
      controller[name] = function (corner) {
        var was = settings.disableFlipByClick;
        settings.disableFlipByClick = false;
        try { return original.call(controller, corner); } finally { settings.disableFlipByClick = was; }
      };
    });
  })();
  if (pagesSrc.parentNode) pagesSrc.parentNode.removeChild(pagesSrc);

  function visiblePages() {
    try {
      var coll = flip.getPageCollection();
      var spread = coll.getSpread()[coll.getCurrentSpreadIndex()];
      if (spread && spread.length) {
        return [Math.min.apply(null, spread), Math.max.apply(null, spread)];
      }
    } catch (_) {}
    var i = flip.getCurrentPageIndex();
    return [i, i];
  }

  // Page images load a few pages ahead so big books open fast
  function loadPage(i) {
    var el = pageEls[i];
    var img = el && el.querySelector("img");
    if (img && !img.getAttribute("src") && srcs[i]) img.setAttribute("src", srcs[i]);
  }
  function loadAround(a, b) {
    for (var i = Math.max(0, a - 4); i <= Math.min(total - 1, b + 5); i++) loadPage(i);
  }

  var current = 0;
  var lastHashPage = -1;
  function setPageInput(label) {
    if (!pageInput) return;
    pageInput.value = label;
    pageInput.style.width = Math.max(3, label.length + 1) + "ch";
  }
  function syncUI() {
    var v = visiblePages();
    var a = v[0], b = v[1];
    current = a;
    var label = a === b ? String(a + 1) : (a + 1) + "\\u2013" + (b + 1);
    if (document.activeElement !== pageInput) setPageInput(label);
    if (prevBtn) prevBtn.disabled = a <= 0;
    if (nextBtn) nextBtn.disabled = b >= total - 1;
    if (liveEl) {
      liveEl.textContent = (a === b ? "Page " + (a + 1) : "Pages " + (a + 1) + " and " + (b + 1)) + " of " + total;
    }
    if (a + 1 !== lastHashPage) {
      lastHashPage = a + 1;
      try { history.replaceState(null, "", "#page=" + (a + 1)); } catch (_) {}
      // For pages that embed the book and want to follow along
      announce();
    }
    if (thumbsEl) {
      var active = null;
      Array.prototype.forEach.call(thumbsEl.querySelectorAll(".fb-thumb"), function (btn, i) {
        var on = i >= a && i <= b;
        btn.classList.toggle("is-active", on);
        if (on && !active) active = btn;
      });
      if (active && thumbsEl.classList.contains("is-open")) scrollThumbIntoView(active);
    }
    if (viewBtn) {
      viewBtn.hidden = total < 2;
      viewBtn.setAttribute("aria-pressed", layout.spread ? "true" : "false");
      viewBtn.title = layout.spread ? "Show one page at a time" : "Show two pages side by side";
    }
    loadAround(a, b);
  }
  // For pages that embed the book and want to follow along (pdfDoco's preview uses it to
  // reopen at the same place after an update)
  function announce() {
    var detail = { page: current + 1, total: total, view: viewMode };
    try {
      window.dispatchEvent(new CustomEvent("flipbook:page", { detail: detail }));
    } catch (_) {}
    tellParent("page", detail);
  }
  // pdfDoco's preview runs the book in an isolated frame, so it can't listen to this window;
  // tell the embedding page by message instead. Only page numbers and key presses are sent.
  function tellParent(type, detail) {
    if (window.parent === window) return;
    try {
      window.parent.postMessage({ source: "pdfdoco-flipbook", type: type, detail: detail }, "*");
    } catch (_) {}
  }
  function scrollThumbIntoView(btn) {
    var left = btn.offsetLeft - (thumbsEl.clientWidth - btn.offsetWidth) / 2;
    thumbsEl.scrollLeft = Math.max(0, left);
  }
  flip.on("flip", syncUI);
  flip.on("changeOrientation", syncUI);

  function goTo(i, animate) {
    i = clampIdx(i);
    loadAround(i, i + 1);
    var v = visiblePages();
    if (i >= v[0] && i <= v[1]) return;
    if (animate && flip.getState() === "read") flip.flip(i);
    else flip.turnToPage(i);
    syncUI();
  }

  function relayout(force) {
    var lay = computeLayout();
    if (!force && lay.w === layout.w && lay.h === layout.h && lay.spread === layout.spread) {
      clampPan();
      applyTransform(false);
      return;
    }
    var keep = current;
    layout = lay;
    resetZoom(false);
    var settings = flip.getSettings();
    settings.width = lay.w;
    settings.height = lay.h;
    sizeBook(lay);
    try {
      flip.update();
      flip.turnToPage(keep);
    } catch (_) {}
    syncUI();
  }
  var resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { relayout(false); }, 120);
  });

  // ---- Zoom and pan ----
  var zoom = 1, panX = 0, panY = 0;
  function isZoomed() { return zoom > 1.001; }
  function applyTransform(animate) {
    zoomLayer.classList.toggle("no-anim", !animate);
    zoomLayer.style.transform = isZoomed()
      ? "translate(" + panX + "px," + panY + "px) scale(" + zoom + ")"
      : "";
    stageEl.classList.toggle("is-zoomed", isZoomed());
    if (zoomResetBtn) zoomResetBtn.textContent = Math.round(zoom * 100) + "%";
    if (zoomOutBtn) zoomOutBtn.disabled = !isZoomed();
    if (zoomInBtn) zoomInBtn.disabled = zoom >= MAX_ZOOM - 0.001;
  }
  function contentBox() {
    var box = { x: bookEl.offsetLeft, y: bookEl.offsetTop, w: bookEl.offsetWidth, h: bookEl.offsetHeight };
    if (layout.spread) {
      var v = visiblePages();
      if (v[0] === v[1]) {
        box.w = box.w / 2;
        if (v[0] === 0) box.x += box.w;
      }
    }
    return box;
  }
  function clampAxis(p, size, start, len) {
    var margin = 12;
    if (len * zoom + margin * 2 <= size) return size / 2 - zoom * (start + len / 2);
    var min = size - margin - zoom * (start + len);
    var max = margin - zoom * start;
    return Math.min(max, Math.max(min, p));
  }
  function clampPan() {
    if (!isZoomed()) { zoom = 1; panX = 0; panY = 0; return; }
    var box = contentBox();
    panX = clampAxis(panX, stageEl.clientWidth, box.x, box.w);
    panY = clampAxis(panY, stageEl.clientHeight, box.y, box.h);
  }
  function zoomAt(nz, clientX, clientY, animate) {
    nz = Math.max(1, Math.min(MAX_ZOOM, nz));
    var r = stageEl.getBoundingClientRect();
    var lx = clientX - r.left, ly = clientY - r.top;
    var px = (lx - panX) / zoom, py = (ly - panY) / zoom;
    zoom = nz;
    panX = lx - nz * px;
    panY = ly - nz * py;
    clampPan();
    applyTransform(animate);
  }
  function zoomCentered(nz) {
    var r = stageEl.getBoundingClientRect();
    zoomAt(nz, r.left + r.width / 2, r.top + r.height / 2, true);
  }
  function stepZoom(dir) {
    var next = zoom, i;
    if (dir > 0) {
      for (i = 0; i < ZOOM_STEPS.length; i++) if (ZOOM_STEPS[i] > zoom + 0.01) { next = ZOOM_STEPS[i]; break; }
    } else {
      for (i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < zoom - 0.01) { next = ZOOM_STEPS[i]; break; }
    }
    zoomCentered(next);
  }
  function resetZoom(animate) {
    zoom = 1;
    panX = 0;
    panY = 0;
    applyTransform(animate !== false);
  }
  function panBy(dx, dy, animate) {
    panX += dx;
    panY += dy;
    clampPan();
    applyTransform(animate);
  }
  if (zoomInBtn) zoomInBtn.addEventListener("click", function () { stepZoom(1); });
  if (zoomOutBtn) zoomOutBtn.addEventListener("click", function () { stepZoom(-1); });
  if (zoomResetBtn) zoomResetBtn.addEventListener("click", function () { resetZoom(true); });

  // Keep page-flip's mouse handling out while zoomed: its coordinates ignore our transform.
  stageEl.addEventListener("mousedown", function (e) { if (isZoomed()) e.stopPropagation(); }, true);
  window.addEventListener("mousemove", function (e) { if (isZoomed()) e.stopPropagation(); }, true);
  window.addEventListener("mouseup", function (e) { if (isZoomed()) e.stopPropagation(); }, true);

  // Mouse and pen: drag to pan when zoomed
  var down = null, drag = null;
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.started) {
      if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 4) return;
      drag.started = true;
      stageEl.classList.add("is-dragging");
    }
    panX = e.clientX - drag.ox;
    panY = e.clientY - drag.oy;
    clampPan();
    applyTransform(false);
  }
  function onDragEnd(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    stageEl.classList.remove("is-dragging");
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragEnd);
  }
  stageEl.addEventListener("pointerdown", function (e) {
    down = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch" || e.button !== 0 || isUi(e.target) || !isZoomed()) return;
    e.preventDefault();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - panX, oy: e.clientY - panY, started: false };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
  });

  // Ctrl/Cmd + wheel and trackpad pinch zoom at the pointer; the wheel pans while zoomed
  stageEl.addEventListener("wheel", function (e) {
    if (isUi(e.target)) return;
    var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stageEl.clientHeight : 1;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      var dy = Math.max(-40, Math.min(40, e.deltaY * unit));
      zoomAt(zoom * Math.exp(-dy * 0.01), e.clientX, e.clientY, false);
    } else if (isZoomed()) {
      e.preventDefault();
      panBy(-e.deltaX * unit, -e.deltaY * unit, false);
    }
  }, { passive: false });

  // Safari trackpad pinch (gesture events). Touch pinches are handled below instead.
  var gestureZoom = 1;
  stageEl.addEventListener("gesturestart", function (e) { e.preventDefault(); gestureZoom = zoom; });
  stageEl.addEventListener("gesturechange", function (e) {
    e.preventDefault();
    if (touch) return;
    zoomAt(gestureZoom * e.scale, e.clientX, e.clientY, false);
  });
  stageEl.addEventListener("gestureend", function (e) { e.preventDefault(); });

  // Touch: pinch to zoom, drag to pan when zoomed. Swipes and corner drags stay with page-flip.
  var touch = null;
  var swipe = null;
  function touchDist(a, b) {
    var dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
    return Math.sqrt(dx * dx + dy * dy) || 1;
  }
  function cancelFlipGesture() {
    try {
      var ui = flip.getUI();
      if (ui) ui.touchPoint = null;
      if (flip.isUserTouch) flip.userStop({ x: 0, y: 0 }, !flip.isUserMove);
    } catch (_) {}
  }
  function startPan(t) {
    touch = { mode: "pan", sx: t.clientX, sy: t.clientY, ox: t.clientX - panX, oy: t.clientY - panY, moved: false };
  }
  window.addEventListener("touchstart", function (e) {
    if (!stageEl.contains(e.target)) return;
    swipe = null;
    if (e.touches.length >= 2) {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      cancelFlipGesture();
      var a = e.touches[0], b = e.touches[1];
      touch = { mode: "pinch", d0: touchDist(a, b), z0: zoom, mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2 };
      zoomLayer.classList.add("no-anim");
      return;
    }
    if (isUi(e.target)) return;
    if (isZoomed()) {
      e.stopPropagation();
      startPan(e.touches[0]);
    } else if (touch) {
      e.stopPropagation();
    } else {
      var t0 = e.touches[0];
      swipe = { x: t0.clientX, y: t0.clientY, t: Date.now(), page: current };
    }
  }, { capture: true, passive: false });
  window.addEventListener("touchmove", function (e) {
    if (!touch) return;
    e.stopPropagation();
    if (touch.mode === "pinch" && e.touches.length >= 2) {
      if (e.cancelable) e.preventDefault();
      var a = e.touches[0], b = e.touches[1];
      var mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
      var nz = Math.max(1, Math.min(MAX_ZOOM, touch.z0 * touchDist(a, b) / touch.d0));
      var r = stageEl.getBoundingClientRect();
      var px = (touch.mx - r.left - panX) / zoom, py = (touch.my - r.top - panY) / zoom;
      zoom = nz;
      panX = mx - r.left - nz * px;
      panY = my - r.top - nz * py;
      touch.mx = mx;
      touch.my = my;
      clampPan();
      applyTransform(false);
    } else if (touch.mode === "pan" && e.touches.length === 1) {
      var t = e.touches[0];
      if (!touch.moved && Math.abs(t.clientX - touch.sx) + Math.abs(t.clientY - touch.sy) < 8) return;
      touch.moved = true;
      if (e.cancelable) e.preventDefault();
      panX = t.clientX - touch.ox;
      panY = t.clientY - touch.oy;
      clampPan();
      applyTransform(false);
    } else if (e.cancelable) {
      e.preventDefault();
    }
  }, { capture: true, passive: false });
  function onTouchEnd(e) {
    if (!touch) return;
    e.stopPropagation();
    if (e.touches.length === 0) {
      touch = null;
      zoomLayer.classList.remove("no-anim");
      if (zoom < 1.05) resetZoom(true);
    } else if (touch.mode === "pinch" && e.touches.length === 1) {
      if (isZoomed()) {
        startPan(e.touches[0]);
        touch.moved = true;
      } else {
        touch = { mode: "hold" };
      }
    }
  }
  window.addEventListener("touchend", onTouchEnd, true);
  window.addEventListener("touchcancel", onTouchEnd, true);

  // page-flip only counts swipes shorter than 250 ms, and once the browser treats a slower
  // swipe as a scroll its drag-to-turn stops too. Turn the page for any clear sideways swipe
  // that page-flip didn't act on.
  window.addEventListener("touchend", function (e) {
    var s = swipe;
    swipe = null;
    if (!s || touch || isZoomed() || e.touches.length > 0) return;
    var t = e.changedTouches[0];
    if (!t) return;
    var dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5 || Date.now() - s.t > 900) return;
    setTimeout(function () {
      if (flip.getState() !== "read" || current !== s.page) return;
      if (dx < 0) flip.flipNext();
      else flip.flipPrev();
    }, 0);
  }, true);

  // Click or tap: turn the page (left or right side); double-click or double-tap: zoom in or out
  var lastTap = null, tapTimer = 0;
  stageEl.addEventListener("click", function (e) {
    if (isUi(e.target)) return;
    var link = e.target.closest ? e.target.closest("a") : null;
    if (link) {
      var target = link.getAttribute("data-goto-page");
      if (target) {
        e.preventDefault();
        goTo(parseInt(target, 10) - 1, true);
      }
      return;
    }
    if (down && Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 10) return;
    var r = bookEl.getBoundingClientRect();
    var inBook = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    var now = Date.now();
    if (lastTap && now - lastTap.t < 320 && Math.abs(e.clientX - lastTap.x) + Math.abs(e.clientY - lastTap.y) < 40) {
      clearTimeout(tapTimer);
      lastTap = null;
      if (isZoomed()) resetZoom(true);
      else if (inBook) zoomAt(2.5, e.clientX, e.clientY, true);
      return;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    clearTimeout(tapTimer);
    if (!inBook || isZoomed() || flip.getState() !== "read") return;
    var x = e.clientX;
    tapTimer = setTimeout(function () {
      if (isZoomed() || flip.getState() !== "read") return;
      var rr = bookEl.getBoundingClientRect();
      var frac = (x - rr.left) / Math.max(1, rr.width);
      if (layout.spread ? frac < 0.5 : frac < 0.3) flip.flipPrev();
      else flip.flipNext();
    }, 300);
  });

  if (prevBtn) prevBtn.addEventListener("click", function () { flip.flipPrev(); });
  if (nextBtn) nextBtn.addEventListener("click", function () { flip.flipNext(); });

  // ---- Go to page ----
  if (pageInput) {
    pageInput.addEventListener("focus", function () { pageInput.select(); });
    pageInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        var n = parseInt(pageInput.value, 10);
        if (!isNaN(n)) goTo(n - 1, false);
        pageInput.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        pageInput.blur();
      }
    });
    pageInput.addEventListener("blur", syncUI);
  }

  // ---- One page / two pages ----
  if (viewBtn) {
    viewBtn.addEventListener("click", function () {
      viewMode = layout.spread ? "single" : "double";
      relayout(true);
      announce();
    });
  }

  // ---- Panels: all pages (thumbnails) and contents (bookmarks) ----
  var thumbsFilled = false;
  function setThumbs(open) {
    if (!thumbsEl) return;
    thumbsEl.classList.toggle("is-open", open);
    if (thumbsBtn) thumbsBtn.setAttribute("aria-pressed", open ? "true" : "false");
    if (!open) return;
    setToc(false);
    if (!thumbsFilled) {
      thumbsFilled = true;
      Array.prototype.forEach.call(thumbsEl.querySelectorAll("img[data-thumb]"), function (img) {
        var i = parseInt(img.getAttribute("data-thumb"), 10);
        if (srcs[i]) img.src = srcs[i];
      });
    }
    var active = thumbsEl.querySelector(".fb-thumb.is-active");
    if (active) scrollThumbIntoView(active);
  }
  function setToc(open) {
    if (!tocEl) return;
    tocEl.hidden = !open;
    if (tocBtn) tocBtn.setAttribute("aria-pressed", open ? "true" : "false");
    if (!open) return;
    setThumbs(false);
    var items = tocEl.querySelectorAll(".fb-toc-item");
    var best = null;
    Array.prototype.forEach.call(items, function (btn) {
      btn.classList.remove("is-current");
      var p = parseInt(btn.getAttribute("data-goto-page"), 10) - 1;
      if (p <= current) best = btn;
    });
    if (best) {
      best.classList.add("is-current");
      if (best.scrollIntoView) best.scrollIntoView({ block: "nearest" });
    }
  }
  function closePanels() {
    var open = (thumbsEl && thumbsEl.classList.contains("is-open")) || (tocEl && !tocEl.hidden);
    setThumbs(false);
    setToc(false);
    return !!open;
  }
  if (thumbsBtn && thumbsEl) {
    thumbsBtn.addEventListener("click", function () { setThumbs(!thumbsEl.classList.contains("is-open")); });
    thumbsEl.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("button[data-thumb-idx]") : null;
      if (!btn) return;
      var i = parseInt(btn.getAttribute("data-thumb-idx"), 10);
      if (!isNaN(i)) { resetZoom(true); goTo(i, true); }
    });
  }
  if (tocBtn && tocEl) {
    tocBtn.addEventListener("click", function () { setToc(tocEl.hidden); });
    if (tocCloseBtn) tocCloseBtn.addEventListener("click", function () { setToc(false); tocBtn.focus(); });
    tocEl.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("[data-goto-page]") : null;
      if (!btn) return;
      var p = parseInt(btn.getAttribute("data-goto-page"), 10);
      if (isNaN(p)) return;
      resetZoom(true);
      goTo(p - 1, true);
      setToc(false);
    });
  }

  // ---- Full screen (hidden where the browser can't do it, e.g. iPhone Safari) ----
  if (fullBtn) {
    var fsEnabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (!fsEnabled) fullBtn.hidden = true;
    var fsElement = function () { return document.fullscreenElement || document.webkitFullscreenElement; };
    var syncFs = function () {
      var on = !!fsElement();
      fullBtn.setAttribute("aria-pressed", on ? "true" : "false");
      fullBtn.title = on ? "Exit full screen" : "Full screen";
    };
    fullBtn.addEventListener("click", function () {
      var root = document.documentElement;
      if (fsElement()) {
        var exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document);
      } else {
        var req = root.requestFullscreen || root.webkitRequestFullscreen;
        if (req) {
          var p = req.call(root);
          if (p && p.catch) p.catch(function () {});
        }
      }
    });
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
  }

  // ---- Search across the embedded text ----
  var searchIndex = null, query = "", hits = [], hitPos = -1, searchTimer = 0;
  function normText(s) { return String(s || "").toLowerCase().replace(/\\s+/g, " ").trim(); }
  function buildSearchIndex() {
    searchIndex = pageEls.map(function (el) {
      var spans = Array.prototype.slice.call(el.querySelectorAll(".pf-text-span"));
      var text = "", starts = [], ends = [];
      spans.forEach(function (sp) {
        var t = normText(sp.textContent);
        if (!t) { starts.push(-1); ends.push(-1); return; }
        if (text) text += " ";
        starts.push(text.length);
        text += t;
        ends.push(text.length);
      });
      return { spans: spans, text: text, starts: starts, ends: ends };
    });
  }
  function markMatches() {
    Array.prototype.forEach.call(bookEl.querySelectorAll(".pf-text-span.is-match"), function (sp) {
      sp.classList.remove("is-match");
    });
    if (!query) return;
    hits.forEach(function (i) {
      var p = searchIndex[i], from = 0, pos;
      while ((pos = p.text.indexOf(query, from)) !== -1) {
        var end = pos + query.length;
        for (var k = 0; k < p.spans.length; k++) {
          if (p.starts[k] >= 0 && p.starts[k] < end && p.ends[k] > pos) p.spans[k].classList.add("is-match");
        }
        from = pos + 1;
      }
    });
  }
  function updateSearchNav() {
    if (!searchNav) return;
    searchNav.hidden = query.length < 2;
    if (searchCount) {
      searchCount.textContent = hits.length === 0
        ? "No matches"
        : (hitPos >= 0 ? (hitPos + 1) + " of " : "") + hits.length + (hits.length === 1 ? " page" : " pages");
    }
    if (searchPrevBtn) searchPrevBtn.disabled = hits.length < 2;
    if (searchNextBtn) searchNextBtn.disabled = hits.length < 2;
  }
  function runSearch(raw, jump) {
    if (!searchIndex) buildSearchIndex();
    var q = normText(raw);
    query = q.length >= 2 ? q : "";
    hits = [];
    hitPos = -1;
    if (query) {
      for (var i = 0; i < total; i++) if (searchIndex[i].text.indexOf(query) !== -1) hits.push(i);
    }
    markMatches();
    if (hits.length && jump) {
      hitPos = 0;
      for (var j = 0; j < hits.length; j++) if (hits[j] >= current) { hitPos = j; break; }
      goTo(hits[hitPos], false);
    }
    updateSearchNav();
  }
  function stepHit(dir) {
    if (!hits.length) return;
    hitPos = (hitPos + dir + hits.length) % hits.length;
    goTo(hits[hitPos], false);
    updateSearchNav();
  }
  if (searchInput) {
    searchInput.addEventListener("input", function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { runSearch(searchInput.value, true); }, 180);
    });
    searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(searchTimer);
        var q = normText(searchInput.value);
        if ((q.length >= 2 ? q : "") !== query) runSearch(searchInput.value, true);
        else stepHit(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        if (searchInput.value) {
          e.preventDefault();
          searchInput.value = "";
          runSearch("", false);
        } else {
          searchInput.blur();
        }
      }
    });
    if (searchPrevBtn) searchPrevBtn.addEventListener("click", function () { stepHit(-1); });
    if (searchNextBtn) searchNextBtn.addEventListener("click", function () { stepHit(1); });
    if (searchClearBtn) searchClearBtn.addEventListener("click", function () {
      searchInput.value = "";
      runSearch("", false);
      searchInput.focus();
    });
  }

  // ---- Keyboard ----
  window.addEventListener("keydown", function (e) {
    var tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key, handled = true;
    if (k === "ArrowLeft" || k === "PageUp") flip.flipPrev();
    else if (k === "ArrowRight" || k === "PageDown") flip.flipNext();
    else if (k === "ArrowUp" && isZoomed()) panBy(0, 80, true);
    else if (k === "ArrowDown" && isZoomed()) panBy(0, -80, true);
    else if (k === "Home") goTo(0, false);
    else if (k === "End") goTo(total - 1, false);
    else if (k === "+" || k === "=") stepZoom(1);
    else if (k === "-" || k === "_") stepZoom(-1);
    else if (k === "0") resetZoom(true);
    else if (k === "Escape") {
      if (closePanels()) handled = true;
      else if (isZoomed()) resetZoom(true);
      else handled = false;
    } else handled = false;
    if (handled) e.preventDefault();
  });
  // An Esc the book didn't use (no panel to close, zoom or search to clear) is the embedding
  // page's to handle, e.g. closing pdfDoco's builder
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !e.defaultPrevented) tellParent("escape", null);
  });

  window.addEventListener("hashchange", function () {
    var i = pageFromHash();
    if (i >= 0 && i !== current) goTo(i, false);
  });

  if (dlBtn) {
    dlBtn.addEventListener("click", function (e) {
      var href = dlBtn.getAttribute("href") || "";
      var comma = href.indexOf(",");
      if (href.indexOf("data:") !== 0 || comma < 0 || !window.URL || !URL.createObjectURL) return;
      try {
        var bin = atob(href.slice(comma + 1));
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        var mime = href.slice(5, comma).split(";")[0] || "application/pdf";
        var url = URL.createObjectURL(new Blob([arr], { type: mime }));
        var a = document.createElement("a");
        a.href = url;
        a.download = dlBtn.getAttribute("download") || "document.pdf";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        e.preventDefault();
      } catch (_) {}
    });
  }

  applyTransform(false);
  syncUI();
})();
`.trim();

  return `${pageFlipBrowserRaw}\n;\n${adapter}`;
}

function renderTocItems(items: FlipbookTocItem[]): string {
  if (items.length === 0) return "";
  return `<ul>${items
    .map(
      (item) =>
        `<li><button type="button" class="fb-toc-item" data-goto-page="${item.page}"><span>${escapeHtml(item.title)}</span><span class="fb-toc-pg">${item.page}</span></button>${renderTocItems(item.children)}</li>`
    )
    .join("")}</ul>`;
}

/**
 * Generates the complete standalone HTML document for both the exported flipbook
 * (ZIP folder or single-file HTML) and the live preview inside pdfDoco.
 */
export function createFlipbookIndexHtml(config: FlipbookHtmlConfig): string {
  const safeTitle = escapeHtml(config.title || "Flipbook");
  const hostingBase = normalizeHostingBase(config.hostingUrl);
  const coverRef = config.ogCoverPath ?? "pages/page-001.webp";
  const pageCount = config.pages.length;

  const ogTags = hostingBase
    ? [
        `<meta property="og:title" content="${safeTitle}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:url" content="${escapeHtml(hostingBase)}/">`,
        `<meta property="og:image" content="${escapeHtml(hostingBase)}/${escapeHtml(coverRef)}">`,
      ].join("\n  ")
    : `<meta property="og:title" content="${safeTitle}">`;

  const firstAspect = config.pages[0]?.aspectRatio || 0.75;

  // Images carry data-src: the player loads pages near the one being read, so large books
  // open quickly and a single-file export holds each image only once.
  const pageNodes = config.pages
    .map((pg, idx) => {
      const linksHtml = pg.links
        .map((l) => {
          const style = `left:${l.xPct.toFixed(3)}%;top:${l.yPct.toFixed(3)}%;width:${l.wPct.toFixed(3)}%;height:${l.hPct.toFixed(3)}%`;
          if (l.targetPage !== undefined) {
            return `<a class="pf-link" href="#page=${l.targetPage}" data-goto-page="${l.targetPage}" style="${style}" aria-label="Go to page ${l.targetPage}"></a>`;
          }
          if (l.href && isSafeExternalUrl(l.href)) {
            return `<a class="pf-link" href="${escapeHtml(l.href.trim())}" target="_blank" rel="noopener noreferrer" style="${style}" aria-label="Open link"></a>`;
          }
          return "";
        })
        .join("");

      const textHtml =
        config.includeSearchText && pg.textSpans.length > 0
          ? `<div class="pf-text-layer">${pg.textSpans
              .map(
                (s) =>
                  `<span class="pf-text-span" style="left:${s.xPct.toFixed(2)}%;top:${s.yPct.toFixed(2)}%;width:${s.wPct.toFixed(2)}%;height:${s.hPct.toFixed(2)}%;font-size:${Math.max(8, Math.round(s.hPct * 7))}px">${escapeHtml(s.text)}</span>`
              )
              .join("")}</div>`
          : "";

      return `<div class="pf-page" data-page-idx="${idx}"><img data-src="${escapeHtml(pg.src)}" alt="Page ${pg.pageNumber}" decoding="async" draggable="false">${textHtml}${linksHtml}</div>`;
    })
    .join("\n      ");

  const thumbsHtml = config.pages
    .map(
      (pg, idx) =>
        `<button type="button" class="fb-thumb" data-thumb-idx="${idx}" aria-label="Page ${pg.pageNumber}" style="width:${Math.round(86 * (pg.aspectRatio || firstAspect))}px"><img data-thumb="${idx}" alt="" loading="lazy" decoding="async"><span>${pg.pageNumber}</span></button>`
    )
    .join("");

  const cssBlock = config.inlineAssets
    ? `<style>${buildFlipbookCss(config.bgColor, config.isDark)}</style>`
    : `<link rel="stylesheet" href="./player.css">`;

  const jsBlock = config.inlineAssets
    ? `<script>${buildFlipbookJs().replace(/<\/script>/gi, "<\\/script>")}</script>`
    : `<script src="./player.js"></script>`;

  const downloadBtn =
    config.includeDownloadPdf && config.pdfHref
      ? `<a id="fb-download" class="fb-btn" href="${escapeHtml(config.pdfHref)}" download="${escapeHtml(config.pdfDownloadName ?? "document.pdf")}" title="Download PDF" aria-label="Download PDF">${icon("download")}<span class="fb-hide-sm">PDF</span></a>`
      : "";

  const searchBox = config.includeSearchText
    ? `<label class="fb-search">${icon("search")}<input id="fb-search" class="fb-input fb-search-input" type="search" placeholder="Search" aria-label="Search this flipbook" autocomplete="off" enterkeyhint="search"></label>`
    : "";

  const searchNav = config.includeSearchText
    ? `<div id="fb-search-nav" class="fb-search-nav" role="status" hidden><span id="fb-search-count"></span><button id="fb-search-prev" type="button" class="fb-btn" aria-label="Previous match" title="Previous match (Shift+Enter)">${icon("up")}</button><button id="fb-search-next" type="button" class="fb-btn" aria-label="Next match" title="Next match (Enter)">${icon("down")}</button><button id="fb-search-clear" type="button" class="fb-btn" aria-label="Clear search" title="Clear search">${icon("close")}</button></div>`
    : "";

  const contents = config.contents ?? [];
  const tocBtn =
    contents.length > 0
      ? `<button id="fb-toc-btn" type="button" class="fb-btn" aria-pressed="false" aria-controls="fb-toc" title="Contents" aria-label="Contents">${icon("contents")}</button>`
      : "";
  const tocPanel =
    contents.length > 0
      ? `<aside id="fb-toc" class="fb-panel fb-toc" aria-label="Contents" hidden><div class="fb-panel-head"><span>Contents</span><button id="fb-toc-close" type="button" class="fb-btn" aria-label="Close contents">${icon("close")}</button></div><nav class="fb-toc-list">${renderTocItems(contents)}</nav></aside>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${safeTitle}</title>
  ${ogTags}
  ${cssBlock}
</head>
<body>
  <div class="fb-root">
    <header class="fb-bar">
      <div class="fb-title">${safeTitle}</div>
      <div class="fb-controls">
        ${searchBox}
        <div class="fb-group fb-hide-xs">
          <button id="fb-zoom-out" type="button" class="fb-btn" title="Zoom out (−)" aria-label="Zoom out">${icon("zoomOut")}</button>
          <button id="fb-zoom-reset" type="button" class="fb-btn fb-zoom-val fb-hide-sm" title="Fit to screen (0)" aria-label="Fit to screen">100%</button>
          <button id="fb-zoom-in" type="button" class="fb-btn" title="Zoom in (+). You can also double-click, pinch, or Ctrl+scroll." aria-label="Zoom in">${icon("zoomIn")}</button>
        </div>
        <div class="fb-pagebox"><input id="fb-page-input" class="fb-input fb-page-input" type="text" inputmode="numeric" autocomplete="off" aria-label="Page number. Type a page and press Enter to go there." title="Type a page number and press Enter" value="1"><span>/ ${pageCount}</span></div>
        <button id="fb-view-btn" type="button" class="fb-btn fb-hide-sm" aria-pressed="false" aria-label="Two-page view" title="Show two pages side by side">${icon("spread")}</button>
        ${tocBtn}
        <button id="fb-thumbs-btn" type="button" class="fb-btn" aria-pressed="false" aria-controls="fb-thumbs" title="All pages" aria-label="All pages">${icon("grid")}</button>
        <button id="fb-full-btn" type="button" class="fb-btn" aria-pressed="false" title="Full screen" aria-label="Full screen">${icon("fullscreen")}</button>
        ${downloadBtn}
      </div>
    </header>
    <main id="fb-stage" class="fb-stage" data-aspect="${firstAspect.toFixed(4)}"${config.startPage ? ` data-start-page="${Math.max(1, Math.floor(config.startPage))}"` : ""}${config.startView && config.startView !== "auto" ? ` data-start-view="${config.startView}"` : ""}>
      <div id="fb-zoom-layer" class="fb-zoom-layer"></div>
      <button id="fb-prev" type="button" class="fb-nav fb-nav-prev" aria-label="Previous page" title="Previous page (←)">${icon("prev")}</button>
      <button id="fb-next" type="button" class="fb-nav fb-nav-next" aria-label="Next page" title="Next page (→)">${icon("next")}</button>
      ${searchNav}
      ${tocPanel}
      <div id="fb-thumbs" class="fb-thumbs" aria-label="All pages">${thumbsHtml}</div>
      <div id="fb-live" class="fb-sr" aria-live="polite"></div>
    </main>
    <div id="fb-pages" hidden>
      ${pageNodes}
    </div>
  </div>
  ${jsBlock}
</body>
</html>`;
}
