import type { ParseResult } from "@llamaindex/liteparse-wasm";

export interface RedactionVerificationExtract {
  pageTexts: string[];
  /** Document-level real metadata text values ONLY (no dates, field names, or file stats). */
  metaText: string;
  /** Per-page annotation text/URIs and form field VALUES (omits field names). */
  pageExtraTexts: string[];
}

/**
 * Extracts only real text values for post-export redaction leak verification:
 * - Never includes JSON.stringify(docMeta), timestamps, fileVersion, isEncrypted, or file sizes.
 * - Never includes form field names (e.g. "Date", "Signature"), only values and selected options.
 * - Keeps per-page annotation text/URIs and form values scoped to their own page so untouched
 *   pages report as "elsewhere" instead of falsely refusing the export.
 */
export function extractVerificationTextFromParseResult(
  parsed: ParseResult
): RedactionVerificationExtract {
  const pageTexts = parsed.pages.map((pg) => pg.text ?? "");
  const metaText = [
    parsed.creator ?? "",
    parsed.producer ?? "",
    parsed.docMeta?.xmp ?? "",
  ]
    .filter(Boolean)
    .join("\n");

  const pageExtraTexts = parsed.pages.map((pg) => {
    const parts: string[] = [];
    for (const a of pg.annotations ?? []) {
      if (a.contents) parts.push(a.contents);
      if (a.title) parts.push(a.title);
      if (a.uri) parts.push(a.uri);
    }
    for (const f of pg.formFields ?? []) {
      if (f.value) parts.push(f.value);
      for (const opt of f.selectedOptions ?? []) {
        if (opt) parts.push(opt);
      }
    }
    return parts.join("\n");
  });

  return { pageTexts, metaText, pageExtraTexts };
}
