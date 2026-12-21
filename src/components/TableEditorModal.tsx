import { useEffect, useMemo, useRef, useState } from "react";
import { Columns2, Copy, Download, Plus, Rows2, Sparkles, Trash2, X } from "lucide-react";
import {
  formatTable,
  mergeSlanetCellsWithWords,
  rebucketWordsIntoGrid,
  type EditableTable,
  type RegionWord,
  type TableFormat,
} from "../table/tableExtractor";
import { isModelPackCached } from "../ml/modelStore";
import { recognizeTableInWorker } from "../ml/mlClient";
import { runRegionOcrOnCanvas } from "../pdf/ocrRunner";
import { copyTextToClipboard, downloadRawBytes } from "../pdf/magicCopy";
import { ModelConsentModal } from "./ModelConsentModal";
import type { ModelPackId } from "../ml/modelRegistry";
import type { ToastTone } from "../state/types";

interface TableEditorModalProps {
  initialTable: EditableTable;
  cropImageUrl: string;
  cropCanvasFactory: () => Promise<HTMLCanvasElement>;
  initialWords: RegionWord[];
  onClose: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}

const FORMAT_LABELS: Record<TableFormat, { label: string; ext: string; mime: string }> = {
  csv: { label: "CSV", ext: "csv", mime: "text/csv" },
  markdown: { label: "Markdown", ext: "md", mime: "text/markdown" },
  latex: { label: "LaTeX", ext: "tex", mime: "application/x-tex" },
  html: { label: "HTML", ext: "html", mime: "text/html" },
};

export function TableEditorModal({
  initialTable,
  cropImageUrl,
  cropCanvasFactory,
  initialWords,
  onClose,
  onToast,
}: TableEditorModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const [table, setTable] = useState<EditableTable>(initialTable);
  const [words, setWords] = useState<RegionWord[]>(initialWords);
  const [format, setFormat] = useState<TableFormat>("csv");
  const [normalizeBreaks, setNormalizeBreaks] = useState(true);
  const [dragLine, setDragLine] = useState<{ axis: "col" | "row"; index: number } | null>(null);
  const [isRunningAi, setIsRunningAi] = useState(false);
  const [pendingConsentPack, setPendingConsentPack] = useState<ModelPackId | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
    const onCloseEv = () => onClose();
    dialog.addEventListener("close", onCloseEv);
    return () => {
      dialog.removeEventListener("close", onCloseEv);
      if (dialog.open) dialog.close();
    };
  }, [onClose]);

  const applySplits = (nextCols: number[], nextRows: number[], wordList = words, norm = normalizeBreaks) => {
    if (wordList.length > 0) {
      const nextGrid = rebucketWordsIntoGrid(wordList, nextCols, nextRows, norm);
      setTable((prev) => ({
        ...prev,
        rows: nextGrid,
        colSplits: nextCols,
        rowSplits: nextRows,
      }));
    } else {
      setTable((prev) => ({ ...prev, colSplits: nextCols, rowSplits: nextRows }));
    }
  };

  const handleLineMove = (e: React.PointerEvent) => {
    if (!dragLine || !overlayRef.current) return;
    const r = overlayRef.current.getBoundingClientRect();
    if (dragLine.axis === "col") {
      const x = Math.max(0.03, Math.min(0.97, (e.clientX - r.left) / Math.max(1, r.width)));
      const nextCols = table.colSplits.map((v, i) => (i === dragLine.index ? x : v));
      applySplits(nextCols, table.rowSplits);
    } else {
      const y = Math.max(0.03, Math.min(0.97, (e.clientY - r.top) / Math.max(1, r.height)));
      const nextRows = table.rowSplits.map((v, i) => (i === dragLine.index ? y : v));
      applySplits(table.colSplits, nextRows);
    }
  };

  const runDeeperSlanet = async () => {
    setIsRunningAi(true);
    try {
      const slanetCached = await isModelPackCached("slanet-plus");
      if (!slanetCached) {
        setPendingConsentPack("slanet-plus");
        setIsRunningAi(false);
        return;
      }

      const canvas = await cropCanvasFactory();
      try {
        let activeWords = words;
        // On scanned tables without native words, lazily run PP-OCRv6_tiny for cell text
        if (activeWords.length === 0) {
          const ocrCached = await isModelPackCached("pp-ocrv6-tiny");
          if (!ocrCached) {
            setPendingConsentPack("pp-ocrv6-tiny");
            setIsRunningAi(false);
            return;
          }
          const ocr = await runRegionOcrOnCanvas(canvas, "pp-ocrv6-tiny");
          activeWords = ocr.lines.flatMap((l) => {
            const parts = l.text.split(/\s+/).filter(Boolean);
            const w = l.bbox.width / Math.max(1, parts.length);
            return parts.map((text, i) => ({
              text,
              rect: { x: l.bbox.x + i * w, y: l.bbox.y, width: w, height: l.bbox.height },
            }));
          });
          setWords(activeWords);
        }

        const pngBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))), "image/png")
        );
        const res = await recognizeTableInWorker(new Uint8Array(await pngBlob.arrayBuffer()));
        const rebuilt = mergeSlanetCellsWithWords(res.cells, activeWords);
        setTable(rebuilt);
        onToast(`Rebuilt table with SLANet_plus (${rebuilt.rows.length}×${rebuilt.rows[0]?.length ?? 1})`, "success");
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } catch (err: unknown) {
      onToast(`Deeper detection failed: ${(err as Error)?.message ?? "Unknown error"}`, "error");
    } finally {
      setIsRunningAi(false);
    }
  };

  const formattedOutput = useMemo(() => formatTable(table, format), [table, format]);
  const numCols = Math.max(1, ...table.rows.map((r) => r.length));

  const updateCell = (r: number, c: number, val: string) => {
    setTable((prev) => ({
      ...prev,
      rows: prev.rows.map((row, ri) =>
        ri === r ? row.map((cell, ci) => (ci === c ? val : cell)) : row
      ),
    }));
  };

  const addRow = () =>
    setTable((prev) => ({ ...prev, rows: [...prev.rows, Array(numCols).fill("")] }));
  const removeLastRow = () =>
    setTable((prev) => ({ ...prev, rows: prev.rows.length > 1 ? prev.rows.slice(0, -1) : prev.rows }));
  const addCol = () =>
    setTable((prev) => ({ ...prev, rows: prev.rows.map((r) => [...r, ""]) }));
  const removeLastCol = () =>
    setTable((prev) => ({
      ...prev,
      rows: prev.rows.map((r) => (r.length > 1 ? r.slice(0, -1) : r)),
    }));

  return (
    <>
      <dialog
        ref={dialogRef}
        aria-labelledby="table-editor-title"
        className="m-0 h-screen max-h-none w-screen max-w-none bg-transparent p-0 sm:m-auto sm:h-[90vh] sm:w-[95vw] sm:max-w-[1260px] sm:rounded-panel"
      >
        <div className="flex h-full flex-col overflow-hidden border border-line bg-sheet text-ink shadow-2xl sm:rounded-panel">
          {/* Header */}
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2">
              <h1 id="table-editor-title" className="text-sm font-semibold text-ink">
                Table Fix-Up Editor
              </h1>
              <span className="tabular rounded-control bg-page px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                {table.rows.length}×{numCols} · {table.source}
              </span>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close table editor"
              className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Split body */}
          <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
            {/* Image + draggable column/row split lines */}
            <div className="flex flex-col overflow-hidden border-b border-line lg:border-b-0 lg:border-r">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-page px-3 py-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applySplits([...table.colSplits, 0.5], table.rowSplits)}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 font-medium hover:border-cobalt hover:text-cobalt"
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    + Col line
                  </button>
                  <button
                    type="button"
                    onClick={() => applySplits(table.colSplits, [...table.rowSplits, 0.5])}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 font-medium hover:border-cobalt hover:text-cobalt"
                  >
                    <Rows2 className="h-3.5 w-3.5" />
                    + Row line
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isRunningAi}
                  onClick={() => void runDeeperSlanet()}
                  className="inline-flex h-7 items-center gap-1 rounded-control border border-cobalt bg-cobalt-subtle px-2.5 font-medium text-cobalt hover:bg-cobalt/20 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {isRunningAi ? "Analyzing..." : "Try deeper detection"}
                </button>
              </div>

              <div className="flex flex-1 items-center justify-center overflow-auto bg-page p-4">
                <div
                  ref={overlayRef}
                  onPointerMove={handleLineMove}
                  onPointerUp={() => setDragLine(null)}
                  className="relative inline-block max-w-full select-none rounded-control border border-line bg-white shadow"
                >
                  <img
                    src={cropImageUrl}
                    alt="Cropped table source"
                    draggable={false}
                    className="block max-h-[55vh] w-auto object-contain"
                  />

                  {table.colSplits.map((x, idx) => (
                    <div
                      key={`col-${idx}`}
                      role="separator"
                      aria-orientation="vertical"
                      title="Drag to move column split (double-click to remove)"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDragLine({ axis: "col", index: idx });
                        overlayRef.current?.setPointerCapture(e.pointerId);
                      }}
                      onDoubleClick={() =>
                        applySplits(
                          table.colSplits.filter((_, i) => i !== idx),
                          table.rowSplits
                        )
                      }
                      style={{ left: `${x * 100}%` }}
                      className="absolute bottom-0 top-0 w-1.5 -translate-x-1/2 cursor-col-resize bg-cobalt/75 hover:bg-cobalt"
                    />
                  ))}

                  {table.rowSplits.map((y, idx) => (
                    <div
                      key={`row-${idx}`}
                      role="separator"
                      aria-orientation="horizontal"
                      title="Drag to move row split (double-click to remove)"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDragLine({ axis: "row", index: idx });
                        overlayRef.current?.setPointerCapture(e.pointerId);
                      }}
                      onDoubleClick={() =>
                        applySplits(
                          table.colSplits,
                          table.rowSplits.filter((_, i) => i !== idx)
                        )
                      }
                      style={{ top: `${y * 100}%` }}
                      className="absolute left-0 right-0 h-1.5 -translate-y-1/2 cursor-row-resize bg-accent/80 hover:bg-accent"
                    />
                  ))}
                </div>
              </div>
              <p className="border-t border-line bg-sheet px-3 py-1.5 text-[11px] text-ink-soft">
                Drag lines to re-bucket cells live · Double-click a line to remove it.
              </p>
            </div>

            {/* Editable grid */}
            <div className="flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-page px-3 py-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={addRow}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 hover:border-cobalt"
                  >
                    <Plus className="h-3 w-3" /> Row
                  </button>
                  <button
                    type="button"
                    onClick={removeLastRow}
                    aria-label="Remove last row"
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 hover:border-over hover:text-over"
                  >
                    <Trash2 className="h-3 w-3" /> Row
                  </button>
                  <button
                    type="button"
                    onClick={addCol}
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 hover:border-cobalt"
                  >
                    <Plus className="h-3 w-3" /> Col
                  </button>
                  <button
                    type="button"
                    onClick={removeLastCol}
                    aria-label="Remove last column"
                    className="inline-flex h-7 items-center gap-1 rounded-control border border-line bg-sheet px-2 hover:border-over hover:text-over"
                  >
                    <Trash2 className="h-3 w-3" /> Col
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={table.hasHeader}
                      onChange={(e) => setTable((prev) => ({ ...prev, hasHeader: e.target.checked }))}
                    />
                    First row is header
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={normalizeBreaks}
                      onChange={(e) => {
                        setNormalizeBreaks(e.target.checked);
                        if (words.length > 0) {
                          applySplits(table.colSplits, table.rowSplits, words, e.target.checked);
                        }
                      }}
                    />
                    Single-line cells
                  </label>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-3">
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {table.rows.map((row, ri) => {
                      const isHead = table.hasHeader && ri === 0;
                      return (
                        <tr key={ri} className={isHead ? "bg-cobalt-subtle/60" : ""}>
                          {Array.from({ length: numCols }, (_, ci) => (
                            <td key={ci} className="border border-line p-0">
                              <input
                                type="text"
                                value={row[ci] ?? ""}
                                onChange={(e) => updateCell(ri, ci, e.target.value)}
                                aria-label={`Row ${ri + 1} column ${ci + 1}`}
                                className={`w-full min-w-[90px] bg-transparent px-2 py-1.5 outline-none focus:bg-cobalt-subtle/40 ${
                                  isHead ? "font-semibold" : ""
                                }`}
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Export footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-sheet px-4 py-2.5 text-xs">
            <div className="flex rounded-control border border-line bg-page p-0.5">
              {(Object.keys(FORMAT_LABELS) as TableFormat[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFormat(f)}
                  className={`h-7 rounded-[3px] px-2.5 font-medium transition-colors ${
                    format === f ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                  }`}
                >
                  {FORMAT_LABELS[f].label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await copyTextToClipboard(formattedOutput);
                    onToast(`Copied table as ${FORMAT_LABELS[format].label}`, "success");
                  } catch {
                    onToast("Clipboard write blocked by browser", "error");
                  }
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy {FORMAT_LABELS[format].label}
              </button>
              <button
                type="button"
                onClick={() => {
                  const meta = FORMAT_LABELS[format];
                  const bytes = new TextEncoder().encode(formattedOutput);
                  downloadRawBytes(bytes, `table.${meta.ext}`, meta.mime);
                  onToast(`Downloaded table.${meta.ext}`, "success");
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line px-3 font-medium text-ink hover:border-cobalt hover:text-cobalt"
              >
                <Download className="h-3.5 w-3.5" />
                Download .{FORMAT_LABELS[format].ext}
              </button>
            </div>
          </div>
        </div>
      </dialog>

      {pendingConsentPack && (
        <ModelConsentModal
          packId={pendingConsentPack}
          onReady={() => {
            setPendingConsentPack(null);
            void runDeeperSlanet();
          }}
          onCancel={() => setPendingConsentPack(null)}
        />
      )}
    </>
  );
}
