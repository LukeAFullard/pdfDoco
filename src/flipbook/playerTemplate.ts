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

export function buildFlipbookCss(bgColor: string, isDark: boolean): string {
  const barBg = isDark ? "rgba(22, 32, 43, 0.92)" : "rgba(255, 255, 255, 0.92)";
  const barBorder = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(22, 32, 43, 0.12)";
  const fg = isDark ? "#f2f4f7" : "#16202b";
  const fgMuted = isDark ? "#a7b1bd" : "#5a6776";
  const accent = isDark ? "#d9a54a" : "#9a6e22";

  return `
*{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:${escapeHtml(bgColor)};color:${fg};overflow:hidden}
.fb-root{display:flex;flex-direction:column;height:100%;width:100%}
.fb-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;height:46px;padding:0 12px;background:${barBg};border-bottom:1px solid ${barBorder};backdrop-filter:blur(8px);z-index:20;flex-shrink:0}
.fb-title{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:34vw}
.fb-controls{display:flex;align-items:center;gap:4px;flex-wrap:nowrap}
.fb-btn{appearance:none;border:1px solid ${barBorder};background:transparent;color:${fg};border-radius:4px;height:28px;min-width:28px;padding:0 8px;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;text-decoration:none}
.fb-btn:hover{border-color:${accent};color:${accent}}
.fb-btn:disabled{opacity:.38;cursor:not-allowed}
.fb-page-ind{font-variant-numeric:tabular-nums;font-size:12px;color:${fgMuted};padding:0 6px;white-space:nowrap}
.fb-search-input{height:28px;width:130px;padding:0 8px;font-size:12px;border-radius:4px;border:1px solid ${barBorder};background:transparent;color:${fg};outline:none}
.fb-search-input:focus{border-color:${accent}}
.fb-stage{position:relative;flex:1;overflow:hidden;display:flex;align-items:center;justify-content:center;padding:18px;touch-action:pan-y}
.fb-zoom-layer{display:flex;align-items:center;justify-content:center;transform-origin:center center;transition:transform .16s ease}
.fb-zoom-layer.is-panning{transition:none;cursor:grabbing}
.fb-zoom-layer.is-zoomed{cursor:grab}
.fb-book{margin:0 auto}
.pf-page{position:relative;background:#fff;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.18)}
.pf-page img{display:block;width:100%;height:100%;object-fit:contain;user-select:none;-webkit-user-drag:none;pointer-events:none}
.pf-link{position:absolute;display:block;z-index:5;border-radius:2px;transition:background .15s}
.pf-link:hover{background:rgba(42,75,215,.12);outline:1px solid rgba(42,75,215,.35)}
.pf-text-layer{position:absolute;inset:0;z-index:3;pointer-events:auto;color:transparent;user-select:text;-webkit-user-select:text;overflow:hidden}
.pf-text-span{position:absolute;white-space:nowrap;line-height:1;color:transparent;transform-origin:left bottom}
.pf-text-span::selection{background:rgba(217,165,74,.38);color:transparent}
.pf-text-span.is-match{background:rgba(217,165,74,.45);border-radius:2px}
.fb-thumbs{display:none;position:absolute;bottom:0;left:0;right:0;height:112px;background:${barBg};border-top:1px solid ${barBorder};padding:8px 12px;gap:8px;overflow-x:auto;align-items:center;z-index:25}
.fb-thumbs.is-open{display:flex}
.fb-thumb{border:2px solid transparent;border-radius:4px;padding:0;background:#fff;cursor:pointer;height:86px;flex-shrink:0;overflow:hidden;position:relative}
.fb-thumb.is-active{border-color:${accent}}
.fb-thumb img{height:100%;width:auto;display:block}
.fb-thumb span{position:absolute;bottom:2px;right:3px;font-size:10px;background:rgba(0,0,0,.65);color:#fff;padding:0 4px;border-radius:2px}
.fb-nav-float{position:absolute;top:50%;transform:translateY(-50%);z-index:15;width:36px;height:48px;border-radius:6px;border:1px solid ${barBorder};background:${barBg};color:${fg};font-size:20px;cursor:pointer;display:flex;align-items:center;justify-content:center}
.fb-nav-prev{left:10px}
.fb-nav-next{right:10px}
.fb-nav-float:hover{border-color:${accent};color:${accent}}
@media (max-width:680px){
  .fb-title{max-width:26vw}
  .fb-search-input{width:92px}
  .fb-hide-sm{display:none}
  .fb-stage{padding:8px}
}
`.trim();
}

/**
 * Self-contained adapter wrapping pinned page-flip@2.0.7 in HTML mode (loadFromHTML).
 * Keeps page-flip behind one tiny module so future replacement is trivial.
 */
export function buildFlipbookJs(): string {
  const adapter = `
(function(){
  var bookEl = document.getElementById("fb-book");
  var zoomLayer = document.getElementById("fb-zoom-layer");
  var stageEl = document.getElementById("fb-stage");
  var indEl = document.getElementById("fb-page-ind");
  var thumbsEl = document.getElementById("fb-thumbs");
  var prevBtn = document.getElementById("fb-prev");
  var nextBtn = document.getElementById("fb-next");
  var zoomInBtn = document.getElementById("fb-zoom-in");
  var zoomOutBtn = document.getElementById("fb-zoom-out");
  var zoomResetBtn = document.getElementById("fb-zoom-reset");
  var thumbsBtn = document.getElementById("fb-thumbs-btn");
  var fullBtn = document.getElementById("fb-full-btn");
  var searchInput = document.getElementById("fb-search");

  if (!bookEl || !window.St || !window.St.PageFlip) return;

  var pageEls = Array.prototype.slice.call(bookEl.querySelectorAll(".pf-page"));
  var totalPages = pageEls.length;
  var baseAspect = parseFloat(bookEl.getAttribute("data-aspect") || "0.75") || 0.75;

  function computeBookDims() {
    var sw = Math.max(280, stageEl.clientWidth - 88);
    var sh = Math.max(240, stageEl.clientHeight - 36);
    var single = window.innerWidth < 760 || totalPages === 1;
    var maxW = single ? sw : sw / 2;
    var pageH = sh;
    var pageW = pageH * baseAspect;
    if (pageW > maxW) {
      pageW = maxW;
      pageH = pageW / baseAspect;
    }
    return { w: Math.max(180, Math.round(pageW)), h: Math.max(200, Math.round(pageH)), single: single };
  }

  var dims = computeBookDims();
  var flip = new window.St.PageFlip(bookEl, {
    width: dims.w,
    height: dims.h,
    size: "fixed",
    showCover: totalPages > 1,
    usePortrait: true,
    maxShadowOpacity: 0.35,
    mobileScrollSupport: true,
    clickEventForward: false,
    useMouseEvents: true,
  });
  flip.loadFromHTML(pageEls);

  var zoom = 1;
  var panX = 0;
  var panY = 0;
  var panning = false;
  var startX = 0;
  var startY = 0;

  function applyTransform() {
    zoomLayer.style.transform = "translate(" + panX + "px," + panY + "px) scale(" + zoom + ")";
    zoomLayer.classList.toggle("is-zoomed", zoom > 1.01);
    zoomResetBtn.textContent = Math.round(zoom * 100) + "%";
  }

  function setZoom(next) {
    zoom = Math.max(1, Math.min(3, Math.round(next * 10) / 10));
    if (zoom <= 1.01) { panX = 0; panY = 0; }
    applyTransform();
  }

  // Pause page-flip interactions while zoomed in so drag pans the zoomed spread instead
  zoomLayer.addEventListener("pointerdown", function(e) {
    if (zoom <= 1.01) return;
    e.stopPropagation();
    panning = true;
    startX = e.clientX - panX;
    startY = e.clientY - panY;
    zoomLayer.classList.add("is-panning");
    try { zoomLayer.setPointerCapture(e.pointerId); } catch (_) {}
  }, true);
  zoomLayer.addEventListener("pointermove", function(e) {
    if (!panning) return;
    e.stopPropagation();
    panX = e.clientX - startX;
    panY = e.clientY - startY;
    applyTransform();
  }, true);
  zoomLayer.addEventListener("pointerup", function(e) {
    if (!panning) return;
    e.stopPropagation();
    panning = false;
    zoomLayer.classList.remove("is-panning");
  }, true);

  zoomInBtn.addEventListener("click", function() { setZoom(zoom + 0.3); });
  zoomOutBtn.addEventListener("click", function() { setZoom(zoom - 0.3); });
  zoomResetBtn.addEventListener("click", function() { setZoom(1); });

  function updateUI(idx) {
    var pageNum = (idx || 0) + 1;
    indEl.textContent = pageNum + " / " + totalPages;
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx >= totalPages - 1;
    if (window.location.hash !== "#page=" + pageNum) {
      try { history.replaceState(null, "", "#page=" + pageNum); } catch (_) {}
    }
    if (thumbsEl) {
      Array.prototype.forEach.call(thumbsEl.querySelectorAll(".fb-thumb"), function(btn, i) {
        btn.classList.toggle("is-active", i === idx);
      });
    }
  }

  flip.on("flip", function(e) { updateUI(e.data); });

  // Hash deep link (#page=N) on load
  var matchHash = (window.location.hash || "").match(/page=(\\d+)/i);
  if (matchHash) {
    var targetIdx = Math.max(0, Math.min(totalPages - 1, parseInt(matchHash[1], 10) - 1));
    setTimeout(function() { try { flip.turnToPage(targetIdx); } catch (_) {} updateUI(targetIdx); }, 60);
  } else {
    updateUI(0);
  }

  prevBtn.addEventListener("click", function() { flip.flipPrev(); });
  nextBtn.addEventListener("click", function() { flip.flipNext(); });

  // Internal link jumps (#page=M)
  bookEl.addEventListener("click", function(e) {
    var a = e.target.closest ? e.target.closest("a[data-goto-page]") : null;
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    var target = parseInt(a.getAttribute("data-goto-page"), 10) - 1;
    if (!isNaN(target) && target >= 0 && target < totalPages) {
      setZoom(1);
      flip.flip(target);
    }
  });

  // Keyboard navigation
  window.addEventListener("keydown", function(e) {
    var tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "ArrowLeft") flip.flipPrev();
    else if (e.key === "ArrowRight") flip.flipNext();
    else if (e.key === "+" || e.key === "=") setZoom(zoom + 0.3);
    else if (e.key === "-") setZoom(zoom - 0.3);
    else if (e.key === "0") setZoom(1);
  });

  // Thumbnails drawer
  if (thumbsBtn && thumbsEl) {
    thumbsBtn.addEventListener("click", function() {
      thumbsEl.classList.toggle("is-open");
    });
    thumbsEl.addEventListener("click", function(e) {
      var btn = e.target.closest ? e.target.closest("button[data-thumb-idx]") : null;
      if (!btn) return;
      var i = parseInt(btn.getAttribute("data-thumb-idx"), 10);
      if (!isNaN(i)) { setZoom(1); flip.flip(i); }
    });
  }

  // Fullscreen
  if (fullBtn) {
    fullBtn.addEventListener("click", function() {
      if (document.fullscreenElement) {
        document.exitFullscreen && document.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      }
    });
  }

  // Optional search across embedded text spans
  if (searchInput) {
    searchInput.addEventListener("input", function() {
      var q = searchInput.value.trim().toLowerCase();
      var firstHitPage = -1;
      var spans = bookEl.querySelectorAll(".pf-text-span");
      for (var i = 0; i < spans.length; i++) {
        var sp = spans[i];
        var hit = q.length > 0 && sp.textContent.toLowerCase().indexOf(q) !== -1;
        sp.classList.toggle("is-match", hit);
        if (hit && firstHitPage === -1) {
          var pageNode = sp.closest ? sp.closest(".pf-page") : null;
          if (pageNode) firstHitPage = parseInt(pageNode.getAttribute("data-page-idx"), 10);
        }
      }
      if (firstHitPage >= 0 && q.length >= 2) {
        flip.turnToPage(firstHitPage);
      }
    });
  }
})();
`.trim();

  return `${pageFlipBrowserRaw}\n;\n${adapter}`;
}

/**
 * Generates the complete standalone HTML document for both the exported flipbook
 * (ZIP folder or single-file HTML) and the live preview inside pdfDoco.
 */
export function createFlipbookIndexHtml(config: FlipbookHtmlConfig): string {
  const safeTitle = escapeHtml(config.title || "Flipbook");
  const hostingBase = normalizeHostingBase(config.hostingUrl);
  const coverRef = config.ogCoverPath ?? "pages/page-001.webp";

  const ogTags = hostingBase
    ? [
        `<meta property="og:title" content="${safeTitle}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:url" content="${escapeHtml(hostingBase)}/">`,
        `<meta property="og:image" content="${escapeHtml(hostingBase)}/${escapeHtml(coverRef)}">`,
      ].join("\n  ")
    : `<meta property="og:title" content="${safeTitle}">`;

  const firstAspect = config.pages[0]?.aspectRatio || 0.75;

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

      const textHtml = config.includeSearchText && pg.textSpans.length > 0
        ? `<div class="pf-text-layer">${pg.textSpans
            .map(
              (s) =>
                `<span class="pf-text-span" style="left:${s.xPct.toFixed(2)}%;top:${s.yPct.toFixed(2)}%;width:${s.wPct.toFixed(2)}%;height:${s.hPct.toFixed(2)}%;font-size:${Math.max(8, Math.round(s.hPct * 7))}px">${escapeHtml(s.text)}</span>`
            )
            .join("")}</div>`
        : "";

      return `<div class="pf-page" data-page-idx="${idx}"><img src="${escapeHtml(pg.src)}" alt="Page ${pg.pageNumber}" loading="eager">${textHtml}${linksHtml}</div>`;
    })
    .join("\n        ");

  const thumbsHtml = config.pages
    .map(
      (pg, idx) =>
        `<button type="button" class="fb-thumb" data-thumb-idx="${idx}" aria-label="Page ${pg.pageNumber}"><img src="${escapeHtml(pg.src)}" alt=""><span>${pg.pageNumber}</span></button>`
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
      ? `<a class="fb-btn fb-hide-sm" href="${escapeHtml(config.pdfHref)}" download="${escapeHtml(config.pdfDownloadName ?? "document.pdf")}">Download PDF</a>`
      : "";

  const searchBox = config.includeSearchText
    ? `<input id="fb-search" class="fb-search-input" type="search" placeholder="Search..." aria-label="Search flipbook">`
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
        <button id="fb-zoom-out" type="button" class="fb-btn" title="Zoom out" aria-label="Zoom out">−</button>
        <button id="fb-zoom-reset" type="button" class="fb-btn fb-hide-sm" title="Reset zoom">100%</button>
        <button id="fb-zoom-in" type="button" class="fb-btn" title="Zoom in" aria-label="Zoom in">+</button>
        <span id="fb-page-ind" class="fb-page-ind">1 / ${config.pages.length}</span>
        <button id="fb-thumbs-btn" type="button" class="fb-btn" title="Thumbnails">Pages</button>
        <button id="fb-full-btn" type="button" class="fb-btn fb-hide-sm" title="Fullscreen">Full</button>
        ${downloadBtn}
      </div>
    </header>
    <main id="fb-stage" class="fb-stage">
      <button id="fb-prev" type="button" class="fb-nav-float fb-nav-prev" aria-label="Previous page">‹</button>
      <div id="fb-zoom-layer" class="fb-zoom-layer">
        <div id="fb-book" class="fb-book" data-aspect="${firstAspect.toFixed(4)}">
        ${pageNodes}
        </div>
      </div>
      <button id="fb-next" type="button" class="fb-nav-float fb-nav-next" aria-label="Next page">›</button>
      <div id="fb-thumbs" class="fb-thumbs" aria-label="Page thumbnails">${thumbsHtml}</div>
    </main>
  </div>
  ${jsBlock}
</body>
</html>`;
}
