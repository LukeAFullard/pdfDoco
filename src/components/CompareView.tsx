import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Link2,
  Lock,
  Minus,
  Plus,
  Unlock,
} from "lucide-react";
import { srcToView, totalRotation, visiblePageSize } from "../pdf/coords";
import { renderWorkspacePageToCanvas } from "../pdf/renderPage";
import { extractDiffInputFromGroup, type WordDiffResult } from "../diff/textDiffMapper";
import { runDiffInWorker } from "../diff/diffClient";
import { computeVisualDiffCanvas } from "../diff/visualDiff";
import { mergeLineRects } from "../diff/mergeLineRects";
import type { DocGroup, PageRef, SourceFile, SrcRect } from "../state/types";

type DiffMode = "text" | "visual";

interface CompareViewProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  onAddFiles: () => void;
  onDropFiles: (files: FileList) => void;
  onEnsureSourcesParsed?: (sourceIds: string[]) => Promise<unknown>;
}

function ComparePageCanvas({
  page,
  source,
  pageNumber,
  targetWidth,
  highlights,
  highlightTone,
  visualDiffPartner,
}: {
  page: PageRef;
  source: SourceFile;
  pageNumber: number;
  targetWidth: number;
  highlights: SrcRect[];
  highlightTone: "removed" | "added";
  visualDiffPartner?: { page: PageRef; source: SourceFile } | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement>(null);
  const [inView, setInView] = useState(false);

  const geom = source.pages[page.sourcePageIndex];
  const effRot = totalRotation(geom.intrinsicRotation, page.rotation);
  const vis = visiblePageSize(geom.box, page.crop, effRot);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setInView(true);
      },
      { rootMargin: "350px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !canvasRef.current) return;
    let cancelled = false;
    const canvas = canvasRef.current;

    void (async () => {
      try {
        await renderWorkspacePageToCanvas(page, source, canvas, {
          targetWidth,
          background: "#ffffff",
          burnRedactions: false,
        });
        if (cancelled) return;

        if (visualDiffPartner && diffCanvasRef.current) {
          const partnerCanvas = document.createElement("canvas");
          await renderWorkspacePageToCanvas(
            visualDiffPartner.page,
            visualDiffPartner.source,
            partnerCanvas,
            { targetWidth, background: "#ffffff" }
          );
          if (cancelled) {
            partnerCanvas.width = 0;
            partnerCanvas.height = 0;
            return;
          }
          const { diffCanvas } = computeVisualDiffCanvas(canvas, partnerCanvas);
          partnerCanvas.width = 0;
          partnerCanvas.height = 0;
          const out = diffCanvasRef.current;
          out.width = diffCanvas.width;
          out.height = diffCanvas.height;
          out.getContext("2d")?.drawImage(diffCanvas, 0, 0);
          diffCanvas.width = 0;
          diffCanvas.height = 0;
        }
      } catch {
        // Ignore transient cancellation/render errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inView, page, source, targetWidth, visualDiffPartner]);

  const boxClass =
    highlightTone === "removed"
      ? "border-over bg-over/25"
      : "border-fits bg-fits/25";

  return (
    <div
      ref={containerRef}
      data-compare-page-idx={pageNumber - 1}
      className="relative mx-auto mb-5 rounded-panel border border-line bg-white p-1 shadow-sm"
      style={{
        width: `${targetWidth}px`,
        aspectRatio: `${vis.width} / ${vis.height}`,
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />

      {visualDiffPartner && (
        <canvas
          ref={diffCanvasRef}
          className="pointer-events-none absolute inset-1 h-[calc(100%-8px)] w-[calc(100%-8px)] opacity-75 mix-blend-multiply"
        />
      )}

      {!visualDiffPartner &&
        highlights.map((r, i) => {
          const vr = srcToView(r, geom.box, page.crop, effRot);
          return (
            <div
              key={i}
              className={`pointer-events-none absolute rounded-[2px] border ${boxClass}`}
              style={{
                left: `${vr.x * 100}%`,
                top: `${vr.y * 100}%`,
                width: `${vr.width * 100}%`,
                height: `${vr.height * 100}%`,
              }}
            />
          );
        })}

      <span className="tabular pointer-events-none absolute bottom-2 right-2 rounded-control bg-ink/75 px-1.5 py-0.5 font-mono text-[10px] text-white">
        p. {pageNumber}
      </span>
    </div>
  );
}

function unOcrdScanRatio(group: DocGroup | undefined, sources: Record<string, SourceFile>): number {
  if (!group || group.pages.length === 0) return 0;
  let unocrd = 0;
  for (const p of group.pages) {
    const sig = sources[p.sourceId]?.signals?.[p.sourcePageIndex];
    if (sig?.needsOcr && (!p.ocrOverlay || p.ocrOverlay.length === 0)) {
      unocrd++;
    }
  }
  return unocrd / group.pages.length;
}

export function CompareView({
  groups,
  sources,
  onAddFiles,
  onDropFiles,
  onEnsureSourcesParsed,
}: CompareViewProps) {
  const [groupAId, setGroupAId] = useState<string>(() => groups[0]?.id ?? "");
  const [groupBId, setGroupBId] = useState<string>(() => groups[1]?.id ?? "");
  const [diffMode, setDiffMode] = useState<DiffMode>("text");
  const [scrollLocked, setScrollLocked] = useState(true);
  const [zoomSynced, setZoomSynced] = useState(true);
  const [zoomA, setZoomA] = useState(1);
  const [zoomB, setZoomB] = useState(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [diffResult, setDiffResult] = useState<WordDiffResult | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [isDiffing, setIsDiffing] = useState(false);
  const [activeHunkIdx, setActiveHunkIdx] = useState(0);

  const paneARef = useRef<HTMLDivElement>(null);
  const paneBRef = useRef<HTMLDivElement>(null);
  const isSyncingRef = useRef(false);

  // Keep selections valid when groups are added/removed
  useEffect(() => {
    if (!groups.some((g) => g.id === groupAId)) {
      setGroupAId(groups[0]?.id ?? "");
    }
    if (!groups.some((g) => g.id === groupBId)) {
      setGroupBId(groups[1]?.id ?? "");
    }
  }, [groups, groupAId, groupBId]);

  const groupA = groups.find((g) => g.id === groupAId);
  const groupB = groups.find((g) => g.id === groupBId);

  const parseSummary = useMemo(() => {
    const usedIds = new Set<string>([
      ...(groupA?.pages.map((p) => p.sourceId) ?? []),
      ...(groupB?.pages.map((p) => p.sourceId) ?? []),
    ]);
    let hasPending = false;
    let failedName: string | null = null;
    for (const id of usedIds) {
      const s = sources[id];
      if (!s || s.kind !== "pdf") continue;
      if (s.parseStatus === "error") failedName = s.name;
      else if (s.parseStatus !== "done") hasPending = true;
    }
    return { hasPending, failedName };
  }, [groupA, groupB, sources]);

  useEffect(() => {
    if (diffMode !== "text" || !groupA || !groupB || !onEnsureSourcesParsed) return;
    const usedIds = new Set<string>([
      ...groupA.pages.map((p) => p.sourceId),
      ...groupB.pages.map((p) => p.sourceId),
    ]);
    const idleIds = [...usedIds].filter((id) => {
      const s = sources[id];
      return s && s.kind === "pdf" && (!s.parseStatus || s.parseStatus === "idle");
    });
    if (idleIds.length > 0) {
      void onEnsureSourcesParsed(idleIds);
    }
  }, [diffMode, groupA, groupB, sources, onEnsureSourcesParsed]);

  const showScanHint = useMemo(() => {
    return unOcrdScanRatio(groupA, sources) > 0.5 || unOcrdScanRatio(groupB, sources) > 0.5;
  }, [groupA, groupB, sources]);

  const hasExtractableText = useMemo(() => {
    if (!groupA || !groupB) return false;
    const countWords = (g: DocGroup) =>
      extractDiffInputFromGroup(g, sources).reduce((sum, p) => sum + p.words.length, 0);
    return countWords(groupA) > 0 || countWords(groupB) > 0;
  }, [groupA, groupB, sources]);

  // Run word-level diff in Web Worker when groups or parsed text change
  useEffect(() => {
    if (diffMode !== "text" || !groupA || !groupB) {
      setDiffResult(null);
      setDiffError(null);
      return;
    }
    if (parseSummary.hasPending || parseSummary.failedName) {
      setDiffResult(null);
      setIsDiffing(false);
      return;
    }
    let cancelled = false;
    setIsDiffing(true);
    setDiffError(null);
    const pagesA = extractDiffInputFromGroup(groupA, sources);
    const pagesB = extractDiffInputFromGroup(groupB, sources);
    runDiffInWorker(pagesA, pagesB)
      .then((res) => {
        if (cancelled) return;
        setDiffResult(res);
        setActiveHunkIdx(0);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDiffResult(null);
          setDiffError((err as Error)?.message || "Text comparison failed");
        }
      })
      .finally(() => {
        if (!cancelled) setIsDiffing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [diffMode, groupA, groupB, sources, parseSummary.hasPending, parseSummary.failedName]);

  // Group highlight rects by page index
  const { removedByPage, addedByPage } = useMemo(() => {
    const rem = new Map<number, SrcRect[]>();
    const add = new Map<number, SrcRect[]>();
    if (diffResult) {
      for (const tok of diffResult.removed) {
        for (const box of tok.boxes) {
          const list = rem.get(box.pageIndex) ?? [];
          list.push(box.rect);
          rem.set(box.pageIndex, list);
        }
      }
      for (const tok of diffResult.added) {
        for (const box of tok.boxes) {
          const list = add.get(box.pageIndex) ?? [];
          list.push(box.rect);
          add.set(box.pageIndex, list);
        }
      }
    }
    for (const map of [rem, add]) {
      for (const [k, list] of map) map.set(k, mergeLineRects(list));
    }
    return { removedByPage: rem, addedByPage: add };
  }, [diffResult]);

  // Smart anchor-based scroll sync (falls back to proportional ratio when no anchors exist)
  const syncScroll = (sourcePane: "a" | "b") => {
    if (!scrollLocked || isSyncingRef.current) return;
    const fromEl = sourcePane === "a" ? paneARef.current : paneBRef.current;
    const toEl = sourcePane === "a" ? paneBRef.current : paneARef.current;
    if (!fromEl || !toEl) return;

    isSyncingRef.current = true;
    const fromMax = Math.max(1, fromEl.scrollHeight - fromEl.clientHeight);
    const toMax = Math.max(1, toEl.scrollHeight - toEl.clientHeight);

    const anchors = diffResult?.anchors ?? [];
    if (anchors.length >= 2 && groupA && groupB) {
      const fromRatio = fromEl.scrollTop / fromMax;
      const fromCount = sourcePane === "a" ? groupA.pages.length : groupB.pages.length;
      const toCount = sourcePane === "a" ? groupB.pages.length : groupA.pages.length;

      const anchorPos = (pageIdx: number, rectY: number, count: number) =>
        (pageIdx + rectY) / Math.max(1, count);

      const pts = anchors.map((anc) => {
        const aBox = anc.a.boxes[0];
        const bBox = anc.b.boxes[0];
        return {
          from: sourcePane === "a"
            ? anchorPos(aBox.pageIndex, aBox.rect.y, fromCount)
            : anchorPos(bBox.pageIndex, bBox.rect.y, fromCount),
          to: sourcePane === "a"
            ? anchorPos(bBox.pageIndex, bBox.rect.y, toCount)
            : anchorPos(aBox.pageIndex, aBox.rect.y, toCount),
        };
      });
      pts.unshift({ from: 0, to: 0 });
      pts.push({ from: 1, to: 1 });

      let mapped = fromRatio;
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        if (fromRatio >= p0.from && fromRatio <= p1.from) {
          const span = Math.max(1e-6, p1.from - p0.from);
          const t = (fromRatio - p0.from) / span;
          mapped = p0.to + t * (p1.to - p0.to);
          break;
        }
      }
      toEl.scrollTop = Math.round(mapped * toMax);
    } else {
      toEl.scrollTop = Math.round((fromEl.scrollTop / fromMax) * toMax);
    }

    window.requestAnimationFrame(() => {
      isSyncingRef.current = false;
    });
  };

  const jumpToHunk = (nextIdx: number) => {
    if (!diffResult || diffResult.hunks.length === 0) return;
    const clamped = ((nextIdx % diffResult.hunks.length) + diffResult.hunks.length) % diffResult.hunks.length;
    setActiveHunkIdx(clamped);
    const hunk = diffResult.hunks[clamped];

    const scrollPaneTo = (el: HTMLDivElement | null, pageIdx?: number, rectY = 0) => {
      if (!el || pageIdx === undefined) return;
      const pageNode = el.querySelector<HTMLElement>(`[data-compare-page-idx="${pageIdx}"]`);
      if (!pageNode) return;
      const targetTop =
        pageNode.offsetTop + pageNode.offsetHeight * rectY - el.clientHeight * 0.35;
      el.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    };

    isSyncingRef.current = true;
    scrollPaneTo(paneARef.current, hunk.aPageIndex, hunk.aBoxes[0]?.rect.y ?? 0);
    scrollPaneTo(paneBRef.current, hunk.bPageIndex, hunk.bBoxes[0]?.rect.y ?? 0);
    window.setTimeout(() => {
      isSyncingRef.current = false;
    }, 350);
  };

  // Open at the first change, once per pair of documents. The page frames are laid out
  // before their canvases render, so the scroll targets are already in place.
  const autoJumpedRef = useRef<string>("");
  useEffect(() => {
    if (!diffResult || diffResult.hunks.length === 0) return;
    const pairKey = `${groupAId}|${groupBId}`;
    if (autoJumpedRef.current === pairKey) return;
    autoJumpedRef.current = pairKey;
    const id = window.requestAnimationFrame(() => jumpToHunk(0));
    return () => window.cancelAnimationFrame(id);
    // jumpToHunk reads the latest refs and result; it doesn't need to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diffResult, groupAId, groupBId]);

  const adjustZoom = (pane: "a" | "b" | "both", delta: number) => {
    setFitWidth(false);
    const clamp = (v: number) => Math.max(0.5, Math.min(2.25, Number((v + delta).toFixed(2))));
    if (pane === "both" || zoomSynced) {
      setZoomA((z) => clamp(z));
      setZoomB((z) => clamp(z));
    } else if (pane === "a") {
      setZoomA((z) => clamp(z));
    } else {
      setZoomB((z) => clamp(z));
    }
  };

  const targetWidthA = fitWidth ? 560 : Math.round(560 * zoomA);
  const targetWidthB = fitWidth ? 560 : Math.round(560 * zoomB);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col bg-page">
      {/* Compact Compare toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sheet px-4 py-2 text-xs">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-control border border-line bg-page p-0.5">
            <button
              type="button"
              onClick={() => setDiffMode("text")}
              className={`h-7 rounded-[3px] px-2.5 font-medium transition-colors ${
                diffMode === "text" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              Text Diff
            </button>
            <button
              type="button"
              onClick={() => setDiffMode("visual")}
              className={`h-7 rounded-[3px] px-2.5 font-medium transition-colors ${
                diffMode === "visual" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              Visual Diff
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const a = groupAId;
              setGroupAId(groupBId);
              setGroupBId(a);
            }}
            disabled={!groupA || !groupB}
            title="Swap Document A and B"
            className="inline-flex h-7 items-center gap-1 rounded-control border border-line px-2 font-medium text-ink-soft hover:border-cobalt hover:text-cobalt disabled:opacity-40"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Swap A↔B</span>
          </button>

          <button
            type="button"
            onClick={() => setScrollLocked((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded-control border px-2 font-medium transition-colors ${
              scrollLocked
                ? "border-cobalt bg-cobalt-subtle text-cobalt"
                : "border-line text-ink-soft hover:text-ink"
            }`}
          >
            {scrollLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{scrollLocked ? "Scroll locked" : "Free scroll"}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => adjustZoom("both", -0.15)}
            aria-label="Zoom out"
            className="inline-flex h-7 w-7 items-center justify-center rounded-control border border-line text-ink-soft hover:text-ink"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="tabular w-11 text-center font-mono text-[11px] text-ink">
            {fitWidth ? "Fit" : `${Math.round(zoomA * 100)}%`}
          </span>
          <button
            type="button"
            onClick={() => adjustZoom("both", 0.15)}
            aria-label="Zoom in"
            className="inline-flex h-7 w-7 items-center justify-center rounded-control border border-line text-ink-soft hover:text-ink"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFitWidth(true);
              setZoomA(1);
              setZoomB(1);
            }}
            className={`h-7 rounded-control border px-2 font-medium ${
              fitWidth
                ? "border-cobalt bg-cobalt-subtle text-cobalt"
                : "border-line text-ink-soft hover:text-ink"
            }`}
          >
            Fit width
          </button>
          <button
            type="button"
            onClick={() => setZoomSynced((v) => !v)}
            title={zoomSynced ? "Zoom synced (click to unlink)" : "Independent zoom (click to sync)"}
            aria-label={zoomSynced ? "Unlock zoom sync" : "Lock zoom sync"}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-control border ${
              zoomSynced
                ? "border-cobalt bg-cobalt-subtle text-cobalt"
                : "border-line text-ink-soft hover:text-ink"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Honest scan notice */}
      {diffMode === "text" && showScanHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-near/30 bg-near-bg px-4 py-1.5 text-xs text-near">
          <span>
            Over half the pages in one document are un-OCR&apos;d scans, so Text Diff may miss changes.
          </span>
          <button
            type="button"
            onClick={() => setDiffMode("visual")}
            className="rounded-control border border-near/50 px-2 py-0.5 font-medium hover:bg-near/10"
          >
            Switch to Visual Diff
          </button>
        </div>
      )}

      {/* Dual side-by-side panes */}
      <div className="relative grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-2">
        {/* Pane A */}
        <div className="flex flex-col overflow-hidden border-r border-line">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-sheet/80 px-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-control bg-over-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-over">
                A
              </span>
              <select
                value={groupAId}
                onChange={(e) => setGroupAId(e.target.value)}
                aria-label="Select Document A"
                className="h-7 max-w-[220px] rounded-control border border-line bg-sheet px-2 text-xs text-ink outline-none focus:border-cobalt"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.pages.length}p)
                  </option>
                ))}
              </select>
            </div>
            {!zoomSynced && (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => adjustZoom("a", -0.15)} className="px-1 text-ink-soft hover:text-ink">−</button>
                <span className="tabular font-mono text-[10px] text-ink-soft">{Math.round(zoomA * 100)}%</span>
                <button type="button" onClick={() => adjustZoom("a", 0.15)} className="px-1 text-ink-soft hover:text-ink">+</button>
              </div>
            )}
          </div>
          <div
            ref={paneARef}
            onScroll={() => syncScroll("a")}
            className="flex-1 overflow-auto p-4"
          >
            {groupA?.pages.map((page, idx) => {
              const src = sources[page.sourceId];
              if (!src) return null;
              return (
                <ComparePageCanvas
                  key={page.id}
                  page={page}
                  source={src}
                  pageNumber={idx + 1}
                  targetWidth={targetWidthA}
                  highlights={removedByPage.get(idx) ?? []}
                  highlightTone="removed"
                />
              );
            })}
          </div>
        </div>

        {/* Pane B */}
        <div className="flex flex-col overflow-hidden">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-sheet/80 px-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-control bg-fits-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fits">
                B
              </span>
              {groups.length >= 2 ? (
                <select
                  value={groupBId}
                  onChange={(e) => setGroupBId(e.target.value)}
                  aria-label="Select Document B"
                  className="h-7 max-w-[220px] rounded-control border border-line bg-sheet px-2 text-xs text-ink outline-none focus:border-cobalt"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.pages.length}p)
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-ink-soft">No second document loaded</span>
              )}
            </div>
            {!zoomSynced && groupB && (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => adjustZoom("b", -0.15)} className="px-1 text-ink-soft hover:text-ink">−</button>
                <span className="tabular font-mono text-[10px] text-ink-soft">{Math.round(zoomB * 100)}%</span>
                <button type="button" onClick={() => adjustZoom("b", 0.15)} className="px-1 text-ink-soft hover:text-ink">+</button>
              </div>
            )}
          </div>
          <div
            ref={paneBRef}
            onScroll={() => syncScroll("b")}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (e.dataTransfer.files?.length) {
                e.preventDefault();
                e.stopPropagation();
                onDropFiles(e.dataTransfer.files);
              }
            }}
            className="flex-1 overflow-auto p-4"
          >
            {groupB ? (
              groupB.pages.map((page, idx) => {
                const src = sources[page.sourceId];
                if (!src) return null;
                const partnerPage = diffMode === "visual" ? groupA?.pages[idx] : undefined;
                const partnerSrc = partnerPage ? sources[partnerPage.sourceId] : undefined;
                return (
                  <ComparePageCanvas
                    key={page.id}
                    page={page}
                    source={src}
                    pageNumber={idx + 1}
                    targetWidth={targetWidthB}
                    highlights={addedByPage.get(idx) ?? []}
                    highlightTone="added"
                    visualDiffPartner={
                      partnerPage && partnerSrc ? { page: partnerPage, source: partnerSrc } : null
                    }
                  />
                );
              })
            ) : (
              <div className="flex h-full items-center justify-center p-6">
                <button
                  type="button"
                  onClick={onAddFiles}
                  className="flex max-w-sm flex-col items-center gap-2 rounded-panel border border-dashed border-line bg-sheet px-8 py-10 text-center transition-colors hover:border-cobalt"
                >
                  <FileUp className="h-6 w-6 text-cobalt" />
                  <span className="text-sm font-semibold text-ink">Load a second PDF to compare</span>
                  <span className="text-xs text-ink-soft">Drop a file here or click to browse</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Floating change stepper pill (z-40) */}
        {diffMode === "text" && groupA && groupB && (
          <div className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-panel border border-line bg-sheet/95 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-sm">
            {parseSummary.hasPending ? (
              <span className="px-2 text-ink-soft">Extracting text...</span>
            ) : parseSummary.failedName ? (
              <span className="px-2 text-over">
                Text extraction failed for {parseSummary.failedName} — switch to Visual Diff
              </span>
            ) : diffError ? (
              <span className="px-2 text-over">
                Text comparison failed — switch to Visual Diff
              </span>
            ) : isDiffing ? (
              <span className="px-2 text-ink-soft">Comparing text...</span>
            ) : !hasExtractableText ? (
              <span className="px-2 text-near">
                No extractable text to compare — run OCR or switch to Visual Diff
              </span>
            ) : diffResult && diffResult.hunks.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => jumpToHunk(activeHunkIdx - 1)}
                  aria-label="Previous change"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="tabular px-1.5 font-mono text-xs text-ink">
                  {activeHunkIdx + 1} of {diffResult.hunks.length} changes
                </span>
                <button
                  type="button"
                  onClick={() => jumpToHunk(activeHunkIdx + 1)}
                  aria-label="Next change"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            ) : diffResult ? (
              <span className="px-2 text-fits">No text differences found</span>
            ) : (
              <span className="px-2 text-ink-soft">Waiting for comparison...</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
