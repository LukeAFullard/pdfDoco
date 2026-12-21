import type { PDFDocument } from "@cantoo/pdf-lib";
import type { CleanKey, CleanOptions, StampSpec } from "../state/types";
import { applyDocInfo, cleanHiddenData, hasAnyClean, type ResolvedDocInfo } from "../xray/cleanPdf";
import { sweepUnreachableObjects, writeFreshTrailerId } from "./pdfObjectWalk";

export interface FinalizeOptions {
  /** 4.3: page numbers / Bates. Numbering continues from `stampStartIndex`. */
  stamps?: StampSpec;
  /** 0-based count of pages already stamped in this export run (ZIP continues Bates). */
  stampStartIndex?: number;
  /** Total pages across this export run (used for "Page 1 of N" / "1 / N"). */
  stampTotalPages?: number;
  /** 4.5: document info to write (already resolved from sources + user edits). */
  docInfo: ResolvedDocInfo;
  /** 4.5: hidden-data removal choices. */
  clean: CleanOptions;
  /** 4.1: image downsampling + lossless stream recompression & dedupe. */
  smallerFile: boolean;
  /** Optional Liberation Sans TTF bytes for non-WinAnsi stamp text. */
  unicodeFontBytes?: Uint8Array;
  onProgress?: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface CompressionReport {
  imagesReencoded: number;
  bytesSavedEstimate: number;
  beforeBytes: number;
  afterBytes: number;
  keptOriginal: boolean;
}

export interface FinalizeReport {
  stampedPages: number;
  batesRange?: { first: string; last: string };
  compression?: CompressionReport;
  cleaned: CleanKey[];
  warnings: string[];
}

export interface FinalizeSaveResult {
  bytes: Uint8Array;
  report: FinalizeReport;
}

/**
 * Fixed finalizer order run on the assembled in-memory PDFDocument before saving once:
 *   1. Stamps (4.3) — drawn on final visible pages (including redacted pages)
 *   2. Document info (4.5)
 *   3. Clean hidden data (4.5)
 *   4. Fresh random trailer /ID (4.0)
 *   5. Smaller file (4.1) — lazy-loaded; keeps original bytes if savings < 5%
 *   6. Sweep unreachable indirect objects (ALWAYS last)
 */
export async function finalizeDocument(
  outDoc: PDFDocument,
  opts: FinalizeOptions
): Promise<FinalizeReport> {
  const report: FinalizeReport = { stampedPages: 0, cleaned: [], warnings: [] };

  if (opts.stamps?.enabled) {
    const { applyStamps } = await import("./stamps");
    report.stampedPages = await applyStamps(outDoc, opts, report);
  }

  applyDocInfo(outDoc, opts.docInfo);

  if (hasAnyClean(opts.clean)) {
    report.cleaned = cleanHiddenData(outDoc, opts.clean);
  }

  writeFreshTrailerId(outDoc);

  if (opts.smallerFile) {
    const { compressDocument } = await import("./compress");
    const cRes = await compressDocument(outDoc, {
      onProgress: opts.onProgress,
      signal: opts.signal,
    });
    report.warnings.push(...cRes.warnings);
    report.compression = {
      imagesReencoded: cRes.imagesReencoded,
      bytesSavedEstimate: cRes.bytesSavedEstimate,
      beforeBytes: 0,
      afterBytes: 0,
      keptOriginal: false,
    };
  }

  sweepUnreachableObjects(outDoc);
  return report;
}

/**
 * The ONLY place in pdfDoco that calls `outDoc.save()` for user PDF exports.
 * When `smallerFile` is on, compares final compressed bytes against the uncompressed
 * baseline and returns the baseline bytes if compression saved less than 5%.
 */
export async function finalizeAndSavePdf(
  outDoc: PDFDocument,
  opts: FinalizeOptions
): Promise<FinalizeSaveResult> {
  const report: FinalizeReport = { stampedPages: 0, cleaned: [], warnings: [] };

  if (opts.stamps?.enabled) {
    const { applyStamps } = await import("./stamps");
    report.stampedPages = await applyStamps(outDoc, opts, report);
  }

  applyDocInfo(outDoc, opts.docInfo);

  if (hasAnyClean(opts.clean)) {
    report.cleaned = cleanHiddenData(outDoc, opts.clean);
  }

  writeFreshTrailerId(outDoc);
  sweepUnreachableObjects(outDoc);

  if (!opts.smallerFile) {
    const bytes = await outDoc.save({ useObjectStreams: true });
    return { bytes, report };
  }

  const baselineBytes = await outDoc.save({ useObjectStreams: true });
  const { compressDocument } = await import("./compress");
  const cRes = await compressDocument(outDoc, {
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
  report.warnings.push(...cRes.warnings);

  sweepUnreachableObjects(outDoc);
  const compressedBytes = await outDoc.save({ useObjectStreams: true });

  const savedBytes = baselineBytes.byteLength - compressedBytes.byteLength;
  const savedEnough =
    baselineBytes.byteLength > 0 && savedBytes >= baselineBytes.byteLength * 0.05;

  if (savedEnough) {
    report.compression = {
      imagesReencoded: cRes.imagesReencoded,
      bytesSavedEstimate: savedBytes,
      beforeBytes: baselineBytes.byteLength,
      afterBytes: compressedBytes.byteLength,
      keptOriginal: false,
    };
    return { bytes: compressedBytes, report };
  }

  report.compression = {
    imagesReencoded: cRes.imagesReencoded,
    bytesSavedEstimate: Math.max(0, savedBytes),
    beforeBytes: baselineBytes.byteLength,
    afterBytes: baselineBytes.byteLength,
    keptOriginal: true,
  };
  return { bytes: baselineBytes, report };
}
