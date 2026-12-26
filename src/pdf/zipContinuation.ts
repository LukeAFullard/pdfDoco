import type { DocGroup } from "../state/types";

export interface BatesIndexRow {
  file: string;
  first: string;
  last: string;
  pages: number;
}

export interface ZipContinuationState {
  files: Record<string, Uint8Array>;
  warnings: string[];
  batesIndex?: BatesIndexRow[];
  remainingGroups: DocGroup[];
  totalGroupCount: number;
}

export interface ZipStepResult {
  paused?: {
    filename: string;
    bytes: Uint8Array;
    group: DocGroup;
    matches: Array<{ text: string; pages: number[] }>;
    batesEntry?: BatesIndexRow;
    continuation: ZipContinuationState;
  };
  files?: Record<string, Uint8Array>;
  batesIndex?: BatesIndexRow[];
  warnings: string[];
}

export function uniqueZipFilename(
  existing: Record<string, Uint8Array>,
  base: string,
  suffix: string
): string {
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "document";
  let candidate = `${safe}${suffix}`;
  let idx = 2;
  while (Object.prototype.hasOwnProperty.call(existing, candidate)) {
    candidate = `${safe} (${idx++})${suffix}`;
  }
  return candidate;
}

/**
 * Processes remaining groups sequentially for ZIP export. If any group returns
 * `status: "elsewhere"`, pauses with a continuation containing all already-built
 * files, Bates index rows, and remaining groups so "Download anyway" finishes the full ZIP.
 */
export async function runZipExportBatches(
  initial: ZipContinuationState,
  exportOne: (group: DocGroup) => Promise<{
    bytes: Uint8Array;
    warnings: string[];
    elsewhereMatches?: Array<{ text: string; pages: number[] }>;
    isRedacted: boolean;
    batesRange?: { first: string; last: string };
    pages?: number;
  }>
): Promise<ZipStepResult> {
  const files: Record<string, Uint8Array> = { ...initial.files };
  const warnings: string[] = [...initial.warnings];
  const batesIndex: BatesIndexRow[] = [...(initial.batesIndex ?? [])];

  for (let i = 0; i < initial.remainingGroups.length; i++) {
    const g = initial.remainingGroups[i];
    if (g.pages.length === 0) continue;

    const result = await exportOne(g);
    warnings.push(...result.warnings);
    const filename = uniqueZipFilename(
      files,
      g.name,
      result.isRedacted ? "-redacted.pdf" : ".pdf"
    );
    const batesEntry: BatesIndexRow | undefined = result.batesRange
      ? {
          file: filename,
          first: result.batesRange.first,
          last: result.batesRange.last,
          pages: result.pages ?? g.pages.length,
        }
      : undefined;

    if (result.elsewhereMatches && result.elsewhereMatches.length > 0) {
      return {
        paused: {
          filename,
          bytes: result.bytes,
          group: g,
          matches: result.elsewhereMatches,
          batesEntry,
          continuation: {
            files,
            warnings,
            batesIndex,
            remainingGroups: initial.remainingGroups.slice(i + 1),
            totalGroupCount: initial.totalGroupCount,
          },
        },
        warnings,
      };
    }

    files[filename] = result.bytes;
    if (batesEntry) batesIndex.push(batesEntry);
  }

  return { files, batesIndex, warnings };
}
