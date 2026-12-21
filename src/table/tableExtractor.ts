import type { OcrLine, ParsedBlock, ParsedLitePage, SrcRect } from "../state/types";
import type { SlanetCellOut } from "../workers/ml.worker";

export type TableFormat = "csv" | "markdown" | "latex" | "html";

export interface RegionWord {
  text: string;
  /** Coordinates normalized [0..1] INSIDE the cropped table region. */
  rect: SrcRect;
}

export interface EditableTable {
  rows: string[][];
  hasHeader: boolean;
  /** Internal vertical split positions in (0..1) relative to the cropped table image. */
  colSplits: number[];
  /** Internal horizontal split positions in (0..1) relative to the cropped table image. */
  rowSplits: number[];
  source: "liteparse" | "words-grid" | "slanet" | "ocr-grid";
}

function overlapRatio(inner: SrcRect, region: SrcRect): number {
  const x0 = Math.max(inner.x, region.x);
  const y0 = Math.max(inner.y, region.y);
  const x1 = Math.min(inner.x + inner.width, region.x + region.width);
  const y1 = Math.min(inner.y + inner.height, region.y + region.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  const area = Math.max(1e-6, inner.width * inner.height);
  return inter / area;
}

function toRegionRel(r: SrcRect, region: SrcRect): SrcRect {
  return {
    x: (r.x - region.x) / Math.max(1e-6, region.width),
    y: (r.y - region.y) / Math.max(1e-6, region.height),
    width: r.width / Math.max(1e-6, region.width),
    height: r.height / Math.max(1e-6, region.height),
  };
}

export function collectRegionWords(
  parsedPage: ParsedLitePage | undefined,
  ocrOverlay: OcrLine[] | undefined,
  region: SrcRect
): { words: RegionWord[]; fromOcr: boolean } {
  if (parsedPage && parsedPage.words.length > 0) {
    const words = parsedPage.words
      .filter((w) => overlapRatio(w.rect, region) >= 0.35)
      .map((w) => ({ text: w.text, rect: toRegionRel(w.rect, region) }));
    if (words.length > 0) return { words, fromOcr: false };
  }

  if (ocrOverlay && ocrOverlay.length > 0) {
    const words: RegionWord[] = [];
    for (const line of ocrOverlay) {
      if (overlapRatio(line.bbox, region) < 0.25) continue;
      const parts = line.text.split(/\s+/).filter(Boolean);
      const rel = toRegionRel(line.bbox, region);
      const w = rel.width / Math.max(1, parts.length);
      parts.forEach((text, idx) => {
        words.push({
          text,
          rect: { x: rel.x + idx * w, y: rel.y, width: w, height: rel.height },
        });
      });
    }
    if (words.length > 0) return { words, fromOcr: true };
  }

  return { words: [], fromOcr: false };
}

function evenSplits(count: number): number[] {
  if (count <= 1) return [];
  const out: number[] = [];
  for (let i = 1; i < count; i++) out.push(Number((i / count).toFixed(4)));
  return out;
}

function normalizeSplits(splits: number[]): number[] {
  return [...splits]
    .filter((v) => v > 0.02 && v < 0.98)
    .sort((a, b) => a - b)
    .filter((v, i, arr) => i === 0 || v - arr[i - 1] > 0.015);
}

/** Finds a LiteParse table / merged_table block overlapping the drawn region. */
export function findOverlappingTableBlock(
  parsedPage: ParsedLitePage | undefined,
  region: SrcRect
): ParsedBlock | undefined {
  if (!parsedPage) return undefined;
  return parsedPage.blocks.find(
    (b) =>
      (b.kind === "table" || b.kind === "merged_table") &&
      b.rect &&
      (overlapRatio(b.rect, region) >= 0.25 || overlapRatio(region, b.rect) >= 0.25)
  );
}

function normalizeText(s: string, normalizeBreaks: boolean): string {
  if (!normalizeBreaks) return s.trim();
  return s.replace(/\s*\r?\n\s*/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Re-buckets words into a rectangular grid defined by vertical colSplits and horizontal rowSplits.
 * Powers live drag/add/remove split lines inside the Table Fix-Up Editor.
 */
export function rebucketWordsIntoGrid(
  words: RegionWord[],
  colSplits: number[],
  rowSplits: number[],
  normalizeBreaks = true
): string[][] {
  const cSplits = normalizeSplits(colSplits);
  const rSplits = normalizeSplits(rowSplits);
  const numCols = cSplits.length + 1;
  const numRows = rSplits.length + 1;

  const buckets: RegionWord[][][] = Array.from({ length: numRows }, () =>
    Array.from({ length: numCols }, () => [])
  );

  for (const w of words) {
    const cx = w.rect.x + w.rect.width / 2;
    const cy = w.rect.y + w.rect.height / 2;
    let r = 0;
    while (r < rSplits.length && cy >= rSplits[r]) r++;
    let c = 0;
    while (c < cSplits.length && cx >= cSplits[c]) c++;
    buckets[r][c].push(w);
  }

  return buckets.map((row) =>
    row.map((cellWords) => {
      cellWords.sort((a, b) => {
        const yDiff = a.rect.y - b.rect.y;
        if (Math.abs(yDiff) > Math.max(a.rect.height, b.rect.height) * 0.45) return yDiff;
        return a.rect.x - b.rect.x;
      });
      return normalizeText(cellWords.map((w) => w.text).join(" "), normalizeBreaks);
    })
  );
}

/** Clusters unruled words into inferred row and column split positions via Y-overlap & X-gaps. */
export function inferSplitsFromWords(words: RegionWord[]): { colSplits: number[]; rowSplits: number[] } {
  if (words.length === 0) return { colSplits: [], rowSplits: [] };

  // Row splits by grouping vertical centers
  const byY = [...words].sort((a, b) => a.rect.y - b.rect.y);
  const rowBands: Array<{ top: number; bot: number }> = [];
  for (const w of byY) {
    const top = w.rect.y;
    const bot = w.rect.y + w.rect.height;
    const last = rowBands[rowBands.length - 1];
    if (last && top <= last.bot - Math.min(w.rect.height, last.bot - last.top) * 0.25) {
      last.bot = Math.max(last.bot, bot);
    } else {
      rowBands.push({ top, bot });
    }
  }
  const rowSplits: number[] = [];
  for (let i = 0; i < rowBands.length - 1; i++) {
    rowSplits.push(Number(((rowBands[i].bot + rowBands[i + 1].top) / 2).toFixed(4)));
  }

  // Column splits via horizontal coverage valleys
  const BINS = 100;
  const occ = new Uint16Array(BINS);
  for (const w of words) {
    const s = Math.max(0, Math.floor(w.rect.x * BINS));
    const e = Math.min(BINS - 1, Math.ceil((w.rect.x + w.rect.width) * BINS));
    for (let x = s; x <= e; x++) occ[x]++;
  }
  const colSplits: number[] = [];
  let inGap = false;
  let gapStart = 0;
  let seenInk = false;
  for (let x = 0; x < BINS; x++) {
    if (occ[x] > 0) {
      if (inGap && seenInk && x - gapStart >= 2) {
        colSplits.push(Number((((gapStart + x) / 2) / BINS).toFixed(4)));
      }
      inGap = false;
      seenInk = true;
    } else if (!inGap) {
      inGap = true;
      gapStart = x;
    }
  }

  return {
    colSplits: normalizeSplits(colSplits),
    rowSplits: normalizeSplits(rowSplits),
  };
}

/**
 * Tier 1 table extractor: prefers LiteParse structural `table`/`merged_table` blocks,
 * falling back cleanly to word-grid clustering (or OCR line clustering on scans).
 */
export function extractTableFromRegion(
  parsedPage: ParsedLitePage | undefined,
  ocrOverlay: OcrLine[] | undefined,
  region: SrcRect
): EditableTable {
  const block = findOverlappingTableBlock(parsedPage, region);
  if (block) {
    const hasHeader = Boolean(block.header && block.header.length > 0) || (block.headerRows ?? 0) > 0;
    const rawRows = [
      ...(block.header ? [block.header] : []),
      ...(block.rows ?? []),
    ];
    const maxCols = Math.max(1, ...rawRows.map((r) => r.length));
    const rows = rawRows.map((r) =>
      Array.from({ length: maxCols }, (_, ci) => normalizeText(r[ci]?.text ?? "", true))
    );

    // Derive split positions from cell bboxes when available
    const rowTops: number[] = [];
    const colRights: number[] = [];
    for (const r of rawRows) {
      const firstBox = r.find((c) => c.bbox)?.bbox;
      if (firstBox) rowTops.push(toRegionRel(firstBox, region).y);
      for (let ci = 0; ci < r.length - 1; ci++) {
        const b = r[ci]?.bbox;
        if (b) {
          const rel = toRegionRel(b, region);
          colRights.push(rel.x + rel.width);
        }
      }
    }

    const rowSplits =
      rowTops.length >= rawRows.length && rawRows.length > 1
        ? normalizeSplits(rowTops.slice(1))
        : evenSplits(rawRows.length);
    const colSplits =
      colRights.length >= maxCols - 1 && maxCols > 1
        ? normalizeSplits(
            Array.from({ length: maxCols - 1 }, (_, i) => {
              const sorted = [...colRights].sort((a, b) => a - b);
              const idx = Math.min(sorted.length - 1, Math.floor(((i + 0.5) / (maxCols - 1)) * sorted.length));
              return sorted[idx];
            })
          )
        : evenSplits(maxCols);

    return { rows, hasHeader, colSplits, rowSplits, source: "liteparse" };
  }

  const { words, fromOcr } = collectRegionWords(parsedPage, ocrOverlay, region);
  if (words.length === 0) {
    return {
      rows: [
        ["", ""],
        ["", ""],
      ],
      hasHeader: true,
      colSplits: [0.5],
      rowSplits: [0.5],
      source: fromOcr ? "ocr-grid" : "words-grid",
    };
  }
  const { colSplits, rowSplits } = inferSplitsFromWords(words);
  const rows = rebucketWordsIntoGrid(words, colSplits, rowSplits, true);
  return {
    rows,
    hasHeader: rows.length > 1,
    colSplits,
    rowSplits,
    source: fromOcr ? "ocr-grid" : "words-grid",
  };
}

/**
 * Tier 2 helper: combines SLANet_plus cell bboxes with native or OCR words inside the region.
 */
export function mergeSlanetCellsWithWords(
  cells: SlanetCellOut[],
  words: RegionWord[]
): EditableTable {
  if (cells.length === 0) {
    const { colSplits, rowSplits } = inferSplitsFromWords(words);
    return {
      rows: rebucketWordsIntoGrid(words, colSplits, rowSplits, true),
      hasHeader: true,
      colSplits,
      rowSplits,
      source: "slanet",
    };
  }
  const numRows = Math.max(1, ...cells.map((c) => c.row + c.rowSpan));
  const numCols = Math.max(1, ...cells.map((c) => c.column + c.columnSpan));
  const hasHeader = cells.some((c) => c.header);
  const rows: string[][] = Array.from({ length: numRows }, () => Array(numCols).fill(""));

  for (const cell of cells) {
    const inside = words
      .filter((w) => overlapRatio(w.rect, cell.bbox) >= 0.35)
      .sort((a, b) => (Math.abs(a.rect.y - b.rect.y) > 0.02 ? a.rect.y - b.rect.y : a.rect.x - b.rect.x));
    rows[cell.row][cell.column] = normalizeText(inside.map((w) => w.text).join(" "), true);
  }

  return {
    rows,
    hasHeader,
    colSplits: evenSplits(numCols),
    rowSplits: evenSplits(numRows),
    source: "slanet",
  };
}

// ---------------------------------------------------------------------------
// Strict formatters: CSV (RFC 4180), Markdown, LaTeX (booktabs), HTML
// ---------------------------------------------------------------------------

function csvEscape(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

export function formatTableCsv(table: EditableTable): string {
  return table.rows.map((row) => row.map(csvEscape).join(",")).join("\n");
}

function mdEscape(cell: string): string {
  return cell.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatTableMarkdown(table: EditableTable): string {
  if (table.rows.length === 0) return "";
  const cols = Math.max(1, ...table.rows.map((r) => r.length));
  const escaped = table.rows.map((row) =>
    Array.from({ length: cols }, (_, i) => mdEscape(row[i] ?? ""))
  );
  const widths = Array.from({ length: cols }, (_, ci) =>
    Math.max(3, ...escaped.map((r) => r[ci].length))
  );
  const fmtRow = (r: string[]) =>
    `| ${r.map((cell, ci) => cell.padEnd(widths[ci])).join(" | ")} |`;
  const sep = `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`;

  const head = table.hasHeader ? escaped[0] : Array(cols).fill("");
  const body = table.hasHeader ? escaped.slice(1) : escaped;
  return [fmtRow(head), sep, ...body.map(fmtRow)].join("\n");
}

const LATEX_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "%": "\\%",
  "&": "\\&",
  "$": "\\$",
  "_": "\\_",
  "#": "\\#",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

/** Escapes all 10 LaTeX special characters cleanly in a single pass. */
export function latexEscape(text: string): string {
  return text.replace(/[\\{}%&$#_~^]/g, (ch) => LATEX_ESCAPES[ch] ?? ch);
}

export function formatTableLatex(table: EditableTable): string {
  if (table.rows.length === 0) return "";
  const cols = Math.max(1, ...table.rows.map((r) => r.length));
  const align = "l".repeat(cols);
  const fmtRow = (row: string[]) =>
    `  ${Array.from({ length: cols }, (_, i) => latexEscape(row[i] ?? "").replace(/\r?\n/g, " ")).join(" & ")} \\\\`;

  const lines = [`\\begin{tabular}{${align}}`, "  \\toprule"];
  if (table.hasHeader) {
    lines.push(fmtRow(table.rows[0]));
    lines.push("  \\midrule");
    for (const r of table.rows.slice(1)) lines.push(fmtRow(r));
  } else {
    for (const r of table.rows) lines.push(fmtRow(r));
  }
  lines.push("  \\bottomrule", "\\end{tabular}");
  return lines.join("\n");
}

function htmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatTableHtml(table: EditableTable): string {
  if (table.rows.length === 0) return "<table></table>";
  const cols = Math.max(1, ...table.rows.map((r) => r.length));
  const rowHtml = (row: string[], tag: "th" | "td") =>
    `    <tr>${Array.from({ length: cols }, (_, i) => `<${tag}>${htmlEscape(row[i] ?? "")}</${tag}>`).join("")}</tr>`;

  const parts = ["<table>"];
  if (table.hasHeader) {
    parts.push("  <thead>", rowHtml(table.rows[0], "th"), "  </thead>");
    parts.push("  <tbody>");
    for (const r of table.rows.slice(1)) parts.push(rowHtml(r, "td"));
    parts.push("  </tbody>");
  } else {
    parts.push("  <tbody>");
    for (const r of table.rows) parts.push(rowHtml(r, "td"));
    parts.push("  </tbody>");
  }
  parts.push("</table>");
  return parts.join("\n");
}

export function formatTable(table: EditableTable, format: TableFormat): string {
  switch (format) {
    case "csv":
      return formatTableCsv(table);
    case "markdown":
      return formatTableMarkdown(table);
    case "latex":
      return formatTableLatex(table);
    case "html":
      return formatTableHtml(table);
  }
}
