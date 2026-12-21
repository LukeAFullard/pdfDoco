import MiniSearch from "minisearch";
import type { DocGroup, SourceFile, SrcRect } from "../state/types";

export interface PageSearchHit {
  pageId: string;
  groupId: string;
  groupName: string;
  pageNumberInGroup: number;
  matchCount: number;
  matchType: "exact" | "fuzzy";
  snippet: string;
  highlightRects: SrcRect[];
}

export interface SearchOutput {
  query: string;
  isPhrase: boolean;
  hitsByPageId: Map<string, PageSearchHit>;
  orderedHits: PageSearchHit[];
  totalMatches: number;
  unsearchedScanCount: number;
}

interface IndexedDoc {
  id: string; // `${sourceId}:${sourcePageIndex}`
  sourceId: string;
  sourcePageIndex: number;
  text: string;
}

const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/**
 * Word tokenizer using Intl.Segmenter so Chinese, Japanese, Thai, and other
 * non-spaced scripts are indexed and searchable alongside Latin text.
 */
export function segmentWords(text: string): string[] {
  if (!text) return [];
  if (segmenter) {
    const out: string[] = [];
    for (const seg of segmenter.segment(text)) {
      if (seg.isWordLike) out.push(seg.segment);
    }
    return out;
  }
  return text.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function buildSnippet(text: string, needleLower: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const idx = needleLower ? clean.toLowerCase().indexOf(needleLower) : -1;
  if (idx === -1) {
    return clean.length > 130 ? `${clean.slice(0, 127)}...` : clean;
  }
  const start = Math.max(0, idx - 45);
  const end = Math.min(clean.length, idx + needleLower.length + 75);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < clean.length ? "..." : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

function isEditDistanceAtMost(a: string, b: string, maxDist: number): boolean {
  if (Math.abs(a.length - b.length) > maxDist) return false;
  if (a === b) return true;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return false;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length] <= maxDist;
}

function getPageSearchText(source: SourceFile, sourcePageIndex: number, ocrText?: string): string {
  const parsed = source.liteParsePages.get(sourcePageIndex);
  const native = parsed?.text ?? "";
  if (ocrText) return native ? `${native}\n${ocrText}` : ocrText;
  return native;
}

export class CrossDocSearchIndex {
  private mini: MiniSearch<IndexedDoc>;
  private indexedKeys = new Set<string>();
  private textByKey = new Map<string, string>();

  constructor() {
    this.mini = new MiniSearch<IndexedDoc>({
      fields: ["text"],
      storeFields: ["sourceId", "sourcePageIndex"],
      tokenize: segmentWords,
      processTerm: (term) => term.toLowerCase(),
    });
  }

  upsertSource(source: SourceFile): void {
    for (const [pageIndex, parsed] of source.liteParsePages.entries()) {
      const key = `${source.id}:${pageIndex}`;
      const text = parsed.text;
      if (this.textByKey.get(key) === text && this.indexedKeys.has(key)) continue;
      if (this.indexedKeys.has(key)) {
        this.mini.discard(key);
        this.indexedKeys.delete(key);
      }
      if (text.trim()) {
        this.mini.add({ id: key, sourceId: source.id, sourcePageIndex: pageIndex, text });
        this.indexedKeys.add(key);
      }
      this.textByKey.set(key, text);
    }
  }

  private ocrSigByPageId = new Map<string, string>();

  upsertPageOcr(pageId: string, sourceId: string, sourcePageIndex: number, text: string): void {
    const key = `ocr:${pageId}`;
    if (this.ocrSigByPageId.get(pageId) === text && this.indexedKeys.has(key)) return;
    if (this.indexedKeys.has(key)) {
      this.mini.discard(key);
      this.indexedKeys.delete(key);
    }
    if (text.trim()) {
      this.mini.add({ id: key, sourceId, sourcePageIndex, text });
      this.indexedKeys.add(key);
    }
    this.ocrSigByPageId.set(pageId, text);
  }

  search(rawQuery: string, groups: DocGroup[], sources: Record<string, SourceFile>): SearchOutput {
    const trimmed = rawQuery.trim();
    const hitsByPageId = new Map<string, PageSearchHit>();
    const orderedHits: PageSearchHit[] = [];

    // Count active pages that have no searchable text and are flagged as scans (or stale OCR)
    let unsearchedScanCount = 0;
    for (const g of groups) {
      for (const p of g.pages) {
        const src = sources[p.sourceId];
        if (!src) continue;
        const isScan =
          src.kind === "image" || Boolean(src.signals?.[p.sourcePageIndex]?.needsOcr);
        if (isScan && (!p.ocrOverlay?.length || p.ocrStale)) {
          unsearchedScanCount++;
        }
      }
    }

    if (!trimmed) {
      return {
        query: "",
        isPhrase: false,
        hitsByPageId,
        orderedHits,
        totalMatches: 0,
        unsearchedScanCount,
      };
    }

    const phraseMatch = trimmed.match(/^"([\s\S]+)"$/);
    const isPhrase = Boolean(phraseMatch);
    const inner = (phraseMatch ? phraseMatch[1] : trimmed).trim();
    if (!inner) {
      return {
        query: trimmed,
        isPhrase,
        hitsByPageId,
        orderedHits,
        totalMatches: 0,
        unsearchedScanCount,
      };
    }

    const innerLower = inner.toLowerCase();
    const queryTokens = segmentWords(innerLower).map((t) => t.toLowerCase());

    // Keep index in sync with any newly parsed sources and newly completed OCR overlays
    for (const src of Object.values(sources)) {
      if (src.kind === "pdf") this.upsertSource(src);
    }
    for (const g of groups) {
      for (const p of g.pages) {
        if (p.ocrOverlay && p.ocrOverlay.length > 0) {
          this.upsertPageOcr(
            p.id,
            p.sourceId,
            p.sourcePageIndex,
            p.ocrOverlay.map((l) => l.text).join(" ")
          );
        }
      }
    }

    // Gather MiniSearch fuzzy candidates for non-phrase queries
    const fuzzyKeys = new Set<string>();
    if (!isPhrase && queryTokens.length > 0) {
      const results = this.mini.search(inner, {
        prefix: true,
        fuzzy: (term) => (term.length >= 4 ? 0.25 : false),
        combineWith: "AND",
      });
      for (const r of results) fuzzyKeys.add(String(r.id));
    }

    const exactHits: PageSearchHit[] = [];
    const fuzzyHits: PageSearchHit[] = [];

    for (const group of groups) {
      group.pages.forEach((pageRef, idxInGroup) => {
        const source = sources[pageRef.sourceId];
        if (!source) return;

        const key = `${source.id}:${pageRef.sourcePageIndex}`;
        const ocrKey = `ocr:${pageRef.id}`;
        const ocrText = pageRef.ocrOverlay?.map((l) => l.text).join(" ");
        const fullText = getPageSearchText(source, pageRef.sourcePageIndex, ocrText);
        if (!fullText) return;

        const parsed = source.liteParsePages.get(pageRef.sourcePageIndex);
        const fullLower = fullText.toLowerCase();
        const isExact = fullLower.includes(innerLower);
        const allTokensExact =
          !isPhrase &&
          queryTokens.length > 0 &&
          queryTokens.every((qt) => fullLower.includes(qt));

        if (!isExact && !allTokensExact && !fuzzyKeys.has(key) && !fuzzyKeys.has(ocrKey)) {
          return;
        }

        const matchType: "exact" | "fuzzy" = isExact || allTokensExact ? "exact" : "fuzzy";
        const highlightRects: SrcRect[] = [];
        let matchCount = 0;

        // Build word list from native words, falling back to OCR overlay line boxes
        const wordEntries: Array<{ text: string; rect: SrcRect }> =
          parsed && parsed.words.length > 0
            ? parsed.words
            : (pageRef.ocrOverlay ?? []).flatMap((line) => {
                const parts = line.text.split(/\s+/).filter(Boolean);
                const w = line.bbox.width / Math.max(1, parts.length);
                return parts.map((text, wi) => ({
                  text,
                  rect: {
                    x: line.bbox.x + wi * w,
                    y: line.bbox.y,
                    width: w,
                    height: line.bbox.height,
                  },
                }));
              });

        if (wordEntries.length > 0) {
          if (isPhrase && queryTokens.length > 0) {
            const wordNorms = wordEntries.map((w) =>
              w.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
            );
            for (let i = 0; i <= wordNorms.length - queryTokens.length; i++) {
              let ok = true;
              for (let j = 0; j < queryTokens.length; j++) {
                if (wordNorms[i + j] !== queryTokens[j]) {
                  ok = false;
                  break;
                }
              }
              if (ok) {
                matchCount++;
                for (let j = 0; j < queryTokens.length; j++) {
                  highlightRects.push(wordEntries[i + j].rect);
                }
              }
            }
          } else {
            for (const w of wordEntries) {
              const wl = w.text.toLowerCase();
              const wordSubTokens = segmentWords(wl).map((t) => t.toLowerCase());
              const exactWord = queryTokens.some(
                (qt) => wl.includes(qt) || wordSubTokens.includes(qt)
              );
              const fuzzyWord =
                !exactWord &&
                matchType === "fuzzy" &&
                queryTokens.some(
                  (qt) =>
                    qt.length >= 4 &&
                    wordSubTokens.some((st) => isEditDistanceAtMost(st, qt, qt.length >= 7 ? 2 : 1))
                );
              if (exactWord || fuzzyWord) {
                highlightRects.push(w.rect);
                matchCount++;
              }
            }
          }
        }

        if (matchCount === 0) {
          // Fallback count if word boxes were coarse or text came from ocrOverlay
          if (isExact) {
            let pos = 0;
            while ((pos = fullLower.indexOf(innerLower, pos)) !== -1) {
              matchCount++;
              pos += Math.max(1, innerLower.length);
            }
          } else {
            matchCount = 1;
          }
        }

        const hit: PageSearchHit = {
          pageId: pageRef.id,
          groupId: group.id,
          groupName: group.name,
          pageNumberInGroup: idxInGroup + 1,
          matchCount,
          matchType,
          snippet: buildSnippet(fullText, isExact ? innerLower : queryTokens[0] ?? ""),
          highlightRects,
        };

        hitsByPageId.set(pageRef.id, hit);
        if (matchType === "exact") exactHits.push(hit);
        else fuzzyHits.push(hit);
      });
    }

    exactHits.sort((a, b) => b.matchCount - a.matchCount);
    fuzzyHits.sort((a, b) => b.matchCount - a.matchCount);
    orderedHits.push(...exactHits, ...fuzzyHits);

    const totalMatches = orderedHits.reduce((sum, h) => sum + h.matchCount, 0);

    return {
      query: trimmed,
      isPhrase,
      hitsByPageId,
      orderedHits,
      totalMatches,
      unsearchedScanCount,
    };
  }
}
