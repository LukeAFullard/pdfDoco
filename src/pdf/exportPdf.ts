import { zipSync } from "fflate";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  degrees,
  type PDFImage,
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import { insetsToCropBox, srcToPdf, totalRotation } from "./coords";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";
import { rotateRectAroundCenter } from "./cleanScan";
import { preserveOcProperties, tagSourceOcgs } from "./ocProperties";
import { finalizeAndSavePdf, type FinalizeReport } from "./finalizeExport";
import {
  applyFormValuesToPdfDoc,
  drawPageFillSignItems,
  groupHasFillSignEdits,
  type FillSignPdfCaches,
} from "./fillSignPdf";
import { resolveDocInfo } from "../xray/cleanPdf";
import { toExactArrayBuffer } from "../util/bytes";
import type {
  CleanOptions,
  DocGroup,
  OutlineNode,
  PageRef,
  SourceDocInfo,
  SourceFile,
  StampSpec,
} from "../state/types";

export interface ExportResult {
  bytes: Uint8Array;
  warnings: string[];
  formsFlattened: boolean;
  hasEncryptedInput: boolean;
  finalizeReport?: FinalizeReport;
}

export interface CleanScanExportRaster {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
  angleDeg: number;
}

export interface ExportOptions {
  /** Skip rebuilding bookmarks/outlines (used when scrubbing metadata on redaction). */
  skipOutline?: boolean;
  /** Optional phrase list: skip any bookmark whose title matches a redacted string. */
  blockedBookmarkPhrases?: string[];
  /** Optional callback to render a Clean Scan page's unrotated source raster at export time. */
  renderCleanScan?: (page: PageRef, source: SourceFile) => Promise<CleanScanExportRaster>;
  /** Optional Unicode TTF font bytes for keeping scanner-made text layers on cleaned scans / stamps. */
  unicodeFontBytes?: Uint8Array;
  /** Optional override to flatten or preserve interactive AcroForm fields. */
  flattenForms?: boolean;
  /** 4.3: optional page numbers / Bates stamps. */
  stamps?: StampSpec;
  /** 0-based count of pages already stamped in this export run (for ZIP Bates continuity). */
  stampStartIndex?: number;
  /** Total page count across this export run. */
  stampTotalPages?: number;
  /** 4.5: hidden-data removal options. */
  clean?: CleanOptions;
  /** 4.1: enable Smaller file compression. */
  smallerFile?: boolean;
  onProgress?: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
}

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return cleaned || "document";
}

export function collectOutlineItems(
  nodes: OutlineNode[],
  pageMap: Map<string, number>,
  sourceId: string,
  blockedLower: string[]
): Array<{ title: string; targetPageIndex: number; children: ReturnType<typeof collectOutlineItems> }> {
  const out: Array<{
    title: string;
    targetPageIndex: number;
    children: ReturnType<typeof collectOutlineItems>;
  }> = [];
  for (const node of nodes) {
    if (blockedLower.some((b) => node.title.toLowerCase().includes(b))) continue;
    const target =
      node.sourcePageIndex !== null
        ? pageMap.get(`${sourceId}:${node.sourcePageIndex}`)
        : undefined;
    const children = collectOutlineItems(node.children, pageMap, sourceId, blockedLower);
    if (target !== undefined) {
      out.push({ title: node.title, targetPageIndex: target, children });
    } else if (children.length > 0) {
      out.push({ title: node.title, targetPageIndex: children[0].targetPageIndex, children });
    }
  }
  return out;
}

export function writeOutlineBranch(
  doc: PDFDocument,
  items: ReturnType<typeof collectOutlineItems>,
  parentRef: PDFRef
): { first: PDFRef; last: PDFRef; count: number } | null {
  if (items.length === 0) return null;
  const pageRefs = doc.getPages().map((p) => p.ref);
  const refs: PDFRef[] = [];
  let totalCount = 0;

  for (const item of items) {
    const targetRef = pageRefs[item.targetPageIndex];
    if (!targetRef) continue;
    const dict = doc.context.obj({
      Title: PDFString.of(item.title),
      Parent: parentRef,
      Dest: [targetRef, PDFName.of("Fit")],
    });
    const ref = doc.context.register(dict);
    const childResult = writeOutlineBranch(doc, item.children, ref);
    if (childResult) {
      dict.set(PDFName.of("First"), childResult.first);
      dict.set(PDFName.of("Last"), childResult.last);
      dict.set(PDFName.of("Count"), PDFNumber.of(childResult.count));
      totalCount += childResult.count;
    }
    refs.push(ref);
    totalCount += 1;
  }

  if (refs.length === 0) return null;
  for (let i = 0; i < refs.length; i++) {
    const dict = doc.context.lookup(refs[i], PDFDict);
    if (i > 0) dict.set(PDFName.of("Prev"), refs[i - 1]);
    if (i < refs.length - 1) dict.set(PDFName.of("Next"), refs[i + 1]);
  }
  return { first: refs[0], last: refs[refs.length - 1], count: totalCount };
}

/**
 * Rebuilds the document's /AcroForm dictionary from surviving Widget annotations copied by
 * copyPages(), walking multi-level /Parent chains to the root field, renaming clashing root
 * field names across merged sources (`name` -> `name_2`), and preserving /DA, /DR, and /CO.
 *
 * Returns true if rebuilt cleanly, or false if the caller should flatten widgets instead.
 */
/**
 * Rewrites renamed field references inside Acrobat calculation JavaScript actions
 * strictly inside field-accessor contexts (`getField("name")`, `AFSimple_Calculate` /
 * `AFRange_Calculate` field arrays) without touching unrelated string labels or operators.
 */
export function rewriteCalcJsFieldNames(
  js: string,
  sourceId: string,
  sourceRenameMap: Map<string, string>
): string {
  const mapName = (quote: string, name: string, full: string) => {
    const mapped = sourceRenameMap.get(`${sourceId}::${name}`);
    return mapped && mapped !== name ? `${quote}${mapped}${quote}` : full;
  };

  // 1. getField("name") / this.getField('name')
  let out = js.replace(
    /(\bgetField\s*\(\s*)(["'])([^"'\\]+)\2(\s*\))/g,
    (full, pre: string, quote: string, name: string, post: string) => {
      const mapped = sourceRenameMap.get(`${sourceId}::${name}`);
      return mapped && mapped !== name ? `${pre}${quote}${mapped}${quote}${post}` : full;
    }
  );

  // 2. AFSimple_Calculate("OP", new Array("a", "b")) or AFSimple_Calculate("OP", ["a", "b"])
  out = out.replace(
    /(\bAF(?:Simple|Range)_Calculate\s*\([^,]+,\s*(?:new\s+Array\s*\(|\[))([\s\S]*?)(\)|])/g,
    (_full, pre: string, body: string, post: string) => {
      const updatedBody = body.replace(/(["'])([^"'\\]+)\1/g, (f, q: string, name: string) =>
        mapName(q, name, f)
      );
      return `${pre}${updatedBody}${post}`;
    }
  );

  return out;
}

export function rebuildAcroFormFromWidgets(
  outDoc: PDFDocument,
  widgetMeta: Array<{ ref: PDFRef; sourceId: string; isMerged: boolean }>,
  loadedPdfs?: Map<string, PDFDocument>
): boolean {
  if (widgetMeta.length === 0) return true;
  try {
    const usedNames = new Map<string, string>(); // finalName -> sourceId
    const sourceRenameMap = new Map<string, string>(); // `${sourceId}::${origName}` -> finalName
    const topLevelFieldRefs: PDFRef[] = [];
    const seenFieldRefs = new Set<string>();
    const activeSourceIds = new Set<string>();

    const getUniqueFieldName = (sourceId: string, origName: string): string => {
      const cacheKey = `${sourceId}::${origName}`;
      const cached = sourceRenameMap.get(cacheKey);
      if (cached) return cached;

      let candidate = origName;
      let suffix = 2;
      while (usedNames.has(candidate) && usedNames.get(candidate) !== sourceId) {
        candidate = `${origName}_${suffix++}`;
      }
      usedNames.set(candidate, sourceId);
      sourceRenameMap.set(cacheKey, candidate);
      return candidate;
    };

    const sourceFieldRefs = new Map<string, Map<string, PDFRef>>(); // sourceId -> origName -> surviving PDFRef
    const fieldSourceAndRefs: Array<{ sourceId: string; ref: PDFRef }> = [];
    const seenFieldSourceRefs = new Set<string>();

    const recordFieldRef = (sourceId: string, origName: string | undefined, fRef: PDFRef) => {
      const fKey = `${sourceId}::${fRef.toString()}`;
      if (!seenFieldSourceRefs.has(fKey)) {
        seenFieldSourceRefs.add(fKey);
        fieldSourceAndRefs.push({ sourceId, ref: fRef });
      }
      if (origName) {
        let map = sourceFieldRefs.get(sourceId);
        if (!map) {
          map = new Map<string, PDFRef>();
          sourceFieldRefs.set(sourceId, map);
        }
        map.set(origName, fRef);
      }
    };

    for (const { ref, sourceId } of widgetMeta) {
      activeSourceIds.add(sourceId);
      const widgetDict = outDoc.context.lookupMaybe(ref, PDFDict);
      if (!widgetDict) continue;

      const widgetNameObj = widgetDict.get(PDFName.of("T"));
      const widgetOrigName =
        widgetNameObj instanceof PDFString || widgetNameObj instanceof PDFHexString
          ? widgetNameObj.decodeText()
          : undefined;
      recordFieldRef(sourceId, widgetOrigName, ref);

      // Walk multi-level /Parent chain all the way to the root field dictionary
      let rootRef = ref;
      let rootDict = widgetDict;
      const visited = new Set<string>([ref.toString()]);
      while (true) {
        const parentRef = rootDict.get(PDFName.of("Parent"));
        if (!(parentRef instanceof PDFRef)) break;
        const pKey = parentRef.toString();
        if (visited.has(pKey)) break; // guard against malformed cyclic /Parent
        const parentDict = outDoc.context.lookupMaybe(parentRef, PDFDict);
        if (!parentDict) break;
        visited.add(pKey);
        rootRef = parentRef;
        rootDict = parentDict;
        const pNameObj = rootDict.get(PDFName.of("T"));
        const pOrigName =
          pNameObj instanceof PDFString || pNameObj instanceof PDFHexString
            ? pNameObj.decodeText()
            : undefined;
        recordFieldRef(sourceId, pOrigName, rootRef);
      }

      const origNameObj = rootDict.get(PDFName.of("T"));
      if (origNameObj instanceof PDFString || origNameObj instanceof PDFHexString) {
        const origName = origNameObj.decodeText();
        const finalName = getUniqueFieldName(sourceId, origName);
        if (finalName !== origName) {
          rootDict.set(PDFName.of("T"), PDFString.of(finalName));
        }
      }

      const rootKey = rootRef.toString();
      if (!seenFieldRefs.has(rootKey)) {
        seenFieldRefs.add(rootKey);
        topLevelFieldRefs.push(rootRef);
      }
    }

    // If any fields for a source were renamed during merge, rewrite field references in /AA /C /JS actions.
    for (const { sourceId, ref: fRef } of fieldSourceAndRefs) {
      const fDict = outDoc.context.lookupMaybe(fRef, PDFDict);
      const aa = fDict?.lookupMaybe(PDFName.of("AA"), PDFDict);
      const calc = aa?.lookupMaybe(PDFName.of("C"), PDFDict);
      const jsObj = calc?.get(PDFName.of("JS"));
      if (!(jsObj instanceof PDFString || jsObj instanceof PDFHexString)) continue;
      const js = jsObj.decodeText();
      const rewritten = rewriteCalcJsFieldNames(js, sourceId, sourceRenameMap);
      if (rewritten !== js) {
        calc!.set(PDFName.of("JS"), PDFString.of(rewritten));
      }
    }

    if (topLevelFieldRefs.length > 0) {
      // Collect /DA, /DR (merging /Font entries), and per-source /CO from source /AcroForm dicts
      let defaultAppearance: PDFString | PDFHexString | undefined;
      let mergedDr: PDFDict | undefined;
      let mergedDrFonts: PDFDict | undefined;
      const calcOrderRefs: PDFRef[] = [];
      const seenCalcRefKeys = new Set<string>();

      if (loadedPdfs) {
        for (const sourceId of activeSourceIds) {
          const srcDoc = loadedPdfs.get(sourceId);
          const srcAcro = srcDoc?.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
          if (!srcDoc || !srcAcro) continue;

          if (!defaultAppearance) {
            const da = srcAcro.get(PDFName.of("DA"));
            if (da instanceof PDFString || da instanceof PDFHexString) {
              defaultAppearance = PDFString.of(da.decodeText());
            }
          }

          const srcDr = srcAcro.lookupMaybe(PDFName.of("DR"), PDFDict);
          if (srcDr) {
            const srcFonts = srcDr.lookupMaybe(PDFName.of("Font"), PDFDict);
            if (!mergedDr) {
              mergedDr = outDoc.context.obj({});
              mergedDrFonts = outDoc.context.obj({});
              mergedDr.set(PDFName.of("Font"), mergedDrFonts);
            }
            if (srcFonts && mergedDrFonts) {
              for (const [k, v] of srcFonts.entries()) {
                if (!mergedDrFonts.has(k)) {
                  try {
                    const cloned = v instanceof PDFRef ? srcDoc.context.lookup(v) : v;
                    if (cloned) {
                      mergedDrFonts.set(k, cloned.clone(outDoc.context));
                    }
                  } catch {
                    // ignore uncloneable font resource
                  }
                }
              }
            }
          }

          // Preserve /CO in original source order, supporting both top-level and nested fields
          const srcCo = srcAcro.lookupMaybe(PDFName.of("CO"), PDFArray);
          const mapForSource = sourceFieldRefs.get(sourceId);
          if (srcCo && mapForSource) {
            for (let i = 0; i < srcCo.size(); i++) {
              const coDict = srcDoc.context.lookupMaybe(srcCo.get(i), PDFDict);
              const tObj = coDict?.get(PDFName.of("T"));
              if (!(tObj instanceof PDFString || tObj instanceof PDFHexString)) continue;
              const origName = tObj.decodeText();
              const matchedRef = mapForSource.get(origName);
              if (matchedRef) {
                const refKey = matchedRef.toString();
                if (!seenCalcRefKeys.has(refKey)) {
                  seenCalcRefKeys.add(refKey);
                  calcOrderRefs.push(matchedRef);
                }
              }
            }
          }
        }
      }

      // Guarantee usable /DR and /DA fallback even if source AcroForm omitted them
      if (!mergedDr || !mergedDrFonts || mergedDrFonts.keys().length === 0) {
        const helvRef = outDoc.context.register(
          outDoc.context.obj({
            Type: "Font",
            Subtype: "Type1",
            BaseFont: "Helvetica",
            Encoding: "WinAnsiEncoding",
          })
        );
        mergedDr = outDoc.context.obj({
          Font: outDoc.context.obj({ Helv: helvRef }),
        });
      }
      if (!defaultAppearance) {
        defaultAppearance = PDFString.of("/Helv 0 Tf 0 g");
      }

      const acroForm = outDoc.context.obj({
        Fields: topLevelFieldRefs,
        NeedAppearances: true,
        DA: defaultAppearance,
        DR: mergedDr,
      });
      if (calcOrderRefs.length > 0) {
        acroForm.set(PDFName.of("CO"), outDoc.context.obj(calcOrderRefs));
      }
      outDoc.catalog.set(PDFName.of("AcroForm"), outDoc.context.register(acroForm));
    }
    return true;
  } catch {
    return false;
  }
}

/** Fallback: strip interactive widget annotations when AcroForm rebuild fails. */
export function flattenWidgetAnnotations(outDoc: PDFDocument): void {
  for (const page of outDoc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = outDoc.context.lookupMaybe(annots.get(i), PDFDict);
      if (dict?.get(PDFName.of("Subtype")) === PDFName.of("Widget")) {
        annots.remove(i);
      }
    }
  }
  outDoc.catalog.delete(PDFName.of("AcroForm"));
}

/** Rebuilds surviving internal GoTo link annotations against the remapped output page indices. */
export function rebuildInternalLinks(
  outDoc: PDFDocument,
  allPages: PageRef[],
  sources: Record<string, SourceFile>,
  sourcePageMap: Map<string, number>,
  skipPageIndices?: Set<number>
): void {
  const outPages = outDoc.getPages();
  for (let i = 0; i < allPages.length; i++) {
    if (skipPageIndices?.has(i)) continue;
    const pageRef = allPages[i];
    const source = sources[pageRef.sourceId];
    if (!source || source.kind !== "pdf") continue;
    const outPage = outPages[i];
    const annots = outPage.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;

    // Remove stale internal Link annotations referencing old source pages
    for (let j = annots.size() - 1; j >= 0; j--) {
      const dict = outDoc.context.lookupMaybe(annots.get(j), PDFDict);
      if (dict?.get(PDFName.of("Subtype")) !== PDFName.of("Link")) continue;
      const hasDest = dict.has(PDFName.of("Dest"));
      const action = dict.lookupMaybe(PDFName.of("A"), PDFDict);
      const isGoTo = action?.get(PDFName.of("S")) === PDFName.of("GoTo");
      if (hasDest || isGoTo) {
        annots.remove(j);
      }
    }

    // Re-add valid surviving internal links from pdf.js metadata
    const pageLinks = source.links?.[pageRef.sourcePageIndex] ?? [];
    const geom = source.pages[pageRef.sourcePageIndex];
    for (const link of pageLinks) {
      if (link.destPageIndex === undefined) continue;
      const newTargetIdx = sourcePageMap.get(`${source.id}:${link.destPageIndex}`);
      if (newTargetIdx === undefined) continue;
      const targetPage = outPages[newTargetIdx];
      if (!targetPage) continue;
      const pdfRect = srcToPdf(link.rect, geom.box);
      const linkDict = outDoc.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [pdfRect.x, pdfRect.y, pdfRect.x + pdfRect.width, pdfRect.y + pdfRect.height],
        Border: [0, 0, 0],
        Dest: [targetPage.ref, PDFName.of("Fit")],
      });
      annots.push(outDoc.context.register(linkDict));
    }
  }
}

/**
 * Exports one or more DocGroups combined into a single PDF document.
 * Batches copyPages() per source so shared fonts/resources are copied once per source.
 */
export async function exportGroupsToPdfBytes(
  groups: DocGroup[],
  sources: Record<string, SourceFile>,
  options: ExportOptions = {}
): Promise<ExportResult> {
  const outDoc = await PDFDocument.create();
  const warnings: string[] = [];
  let formsFlattened = false;
  let hasEncryptedInput = false;
  let cleanScanFont: Awaited<ReturnType<PDFDocument["embedFont"]>> | null = null;

  const loadedPdfs = new Map<string, PDFDocument>();
  const sourcePageMap = new Map<string, number>(); // `${sourceId}:${sourcePageIndex}` -> newPageIndex
  const widgetMeta: Array<{ ref: PDFRef; sourceId: string; isMerged: boolean }> = [];
  const usedSourceIds = new Set<string>();
  const sourceOrder: string[] = [];

  const allPages = groups.flatMap((g) => g.pages);
  const pageEntries = groups.flatMap((g, gi) =>
    g.pages.map((page) => ({ page, group: g, groupIdx: gi }))
  );
  const distinctPdfSources = new Set(
    allPages.map((p) => p.sourceId).filter((id) => sources[id]?.kind === "pdf")
  );
  const isMultiPdfMerge = distinctPdfSources.size > 1;
  const anyFillSign = groups.some(groupHasFillSignEdits);
  const fillSignCaches: FillSignPdfCaches = { images: new Map<Uint8Array, PDFImage>() };

  // Pre-batch copyPages() per PDF source (and per group when Fill & Sign edits exist)
  // so shared fonts/XObjects are NOT duplicated per page and group form edits stay isolated.
  const batchByKey = new Map<
    string,
    {
      sourceId: string;
      indices: number[];
      formValues: Record<string, string | boolean>;
      shouldFlatten: boolean;
    }
  >();
  for (const { page: pageRef, group, groupIdx } of pageEntries) {
    const source = sources[pageRef.sourceId];
    if (!source || source.kind !== "pdf") continue;
    if (pageRef.cleanScan && options.renderCleanScan) continue;
    const key = anyFillSign ? `${groupIdx}:${source.id}` : source.id;
    let entry = batchByKey.get(key);
    if (!entry) {
      const groupHasEdits = groupHasFillSignEdits(group);
      const shouldFlatten =
        options.flattenForms ?? (groupHasEdits && !group.keepFormFieldsEditable);
      entry = { sourceId: source.id, indices: [], formValues: {}, shouldFlatten };
      batchByKey.set(key, entry);
    }
    entry.indices.push(pageRef.sourcePageIndex);
    if (pageRef.formValues) {
      Object.assign(entry.formValues, pageRef.formValues);
    }
  }

  const copiedQueues = new Map<string, ReturnType<PDFDocument["getPages"]>>();
  for (const [batchKey, entry] of batchByKey.entries()) {
    const source = sources[entry.sourceId];
    if (!source) continue;
    const srcDoc = await PDFDocument.load(source.bytes.slice(), {
      password: source.password ?? (source.wasEncrypted ? "" : undefined),
      ignoreEncryption: false,
      updateMetadata: false,
    });
    if (Object.keys(entry.formValues).length > 0 || entry.shouldFlatten) {
      const didFlatten = await applyFormValuesToPdfDoc(
        srcDoc,
        entry.formValues,
        entry.shouldFlatten,
        options.unicodeFontBytes
      );
      if (didFlatten) formsFlattened = true;
    }
    loadedPdfs.set(batchKey, srcDoc);
    tagSourceOcgs(srcDoc, source.id);
    copiedQueues.set(batchKey, await outDoc.copyPages(srcDoc, entry.indices));
  }

  for (const { page: pageRef, groupIdx } of pageEntries) {
    const source = sources[pageRef.sourceId];
    if (!source) continue;
    if (source.wasEncrypted) hasEncryptedInput = true;
    if (!usedSourceIds.has(source.id)) {
      usedSourceIds.add(source.id);
      sourceOrder.push(source.id);
    }

    const geom = source.pages[pageRef.sourcePageIndex];
    const newPageIndex = outDoc.getPageCount();
    sourcePageMap.set(`${source.id}:${pageRef.sourcePageIndex}`, newPageIndex);

    if (pageRef.cleanScan && options.renderCleanScan) {
      const cleaned = await options.renderCleanScan(pageRef, source);
      const embedded =
        cleaned.mime === "image/png"
          ? await outDoc.embedPng(cleaned.bytes)
          : await outDoc.embedJpg(cleaned.bytes);
      const outPage = outDoc.addPage([geom.box.width, geom.box.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: geom.box.width,
        height: geom.box.height,
      });

      const parsed = source.liteParsePages.get(pageRef.sourcePageIndex);
      if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale && options.unicodeFontBytes) {
        if (!cleanScanFont) {
          outDoc.registerFontkit(fontkit);
          cleanScanFont = await outDoc.embedFont(options.unicodeFontBytes, { subset: true });
        }
        embedInvisibleTextLayer(outPage, pageRef.ocrOverlay, cleanScanFont, {
          x: 0,
          y: 0,
          width: geom.box.width,
          height: geom.box.height,
        });
      } else if (parsed && parsed.words.length > 0 && options.unicodeFontBytes) {
        if (!cleanScanFont) {
          outDoc.registerFontkit(fontkit);
          cleanScanFont = await outDoc.embedFont(options.unicodeFontBytes, { subset: true });
        }
        const angle = pageRef.cleanScan.deskew ? cleaned.angleDeg : 0;
        const lines = parsed.words.map((w) => ({
          text: w.text,
          bbox: angle ? rotateRectAroundCenter(w.rect, angle) : w.rect,
        }));
        embedInvisibleTextLayer(outPage, lines, cleanScanFont, {
          x: 0,
          y: 0,
          width: geom.box.width,
          height: geom.box.height,
        });
      }

      if (pageRef.crop) {
        const cropBox = insetsToCropBox(
          { x: 0, y: 0, width: geom.box.width, height: geom.box.height },
          pageRef.crop
        );
        outPage.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
      }
      const finalRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
      if (finalRot !== 0) {
        outPage.setRotation(degrees(finalRot));
      }
      await drawPageFillSignItems(
        outDoc,
        outPage,
        pageRef,
        { ...geom, box: { x: 0, y: 0, width: geom.box.width, height: geom.box.height } },
        fillSignCaches,
        options.unicodeFontBytes
      );
      continue;
    }

    if (source.kind === "image") {
      const embedded =
        source.imageMime === "image/png"
          ? await outDoc.embedPng(source.bytes)
          : await outDoc.embedJpg(source.bytes);
      const outPage = outDoc.addPage([geom.box.width, geom.box.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: geom.box.width,
        height: geom.box.height,
      });
      if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale && options.unicodeFontBytes) {
        if (!cleanScanFont) {
          outDoc.registerFontkit(fontkit);
          cleanScanFont = await outDoc.embedFont(options.unicodeFontBytes, { subset: true });
        }
        embedInvisibleTextLayer(outPage, pageRef.ocrOverlay, cleanScanFont, {
          x: 0,
          y: 0,
          width: geom.box.width,
          height: geom.box.height,
        });
      }
      if (pageRef.crop) {
        const cropBox = insetsToCropBox(geom.box, pageRef.crop);
        outPage.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
      }
      if (pageRef.rotation !== 0) {
        outPage.setRotation(degrees(pageRef.rotation));
      }
      await drawPageFillSignItems(
        outDoc,
        outPage,
        pageRef,
        geom,
        fillSignCaches,
        options.unicodeFontBytes
      );
      continue;
    }

    const batchKey = anyFillSign ? `${groupIdx}:${source.id}` : source.id;
    const copied = copiedQueues.get(batchKey)?.shift();
    if (!copied) continue;
    outDoc.addPage(copied);

    // Embed invisible OCR overlay in source space (viewers apply CropBox and /Rotate on top)
    if (pageRef.ocrOverlay && pageRef.ocrOverlay.length > 0 && !pageRef.ocrStale && options.unicodeFontBytes) {
      if (!cleanScanFont) {
        outDoc.registerFontkit(fontkit);
        cleanScanFont = await outDoc.embedFont(options.unicodeFontBytes, { subset: true });
      }
      embedInvisibleTextLayer(copied, pageRef.ocrOverlay, cleanScanFont, geom.box);
    }

    // Collect copied Widget annotations for AcroForm rebuild
    const annots = copied.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (annots) {
      for (let i = 0; i < annots.size(); i++) {
        const raw = annots.get(i);
        if (raw instanceof PDFRef) {
          const dict = outDoc.context.lookupMaybe(raw, PDFDict);
          if (dict?.get(PDFName.of("Subtype")) === PDFName.of("Widget")) {
            widgetMeta.push({ ref: raw, sourceId: batchKey, isMerged: isMultiPdfMerge || batchByKey.size > 1 });
          }
        }
      }
    }

    // Apply lossless page-dictionary crop & rotation
    if (pageRef.crop) {
      const cropBox = insetsToCropBox(geom.box, pageRef.crop);
      copied.setCropBox(cropBox.x, cropBox.y, cropBox.width, cropBox.height);
    }
    const finalRot = totalRotation(geom.intrinsicRotation, pageRef.rotation);
    copied.setRotation(degrees(finalRot));

    await drawPageFillSignItems(
      outDoc,
      copied,
      pageRef,
      geom,
      fillSignCaches,
      options.unicodeFontBytes
    );
  }

  // Rebuild /AcroForm when forms are present
  if (widgetMeta.length > 0) {
    const ok = rebuildAcroFormFromWidgets(outDoc, widgetMeta, loadedPdfs);
    if (!ok) {
      flattenWidgetAnnotations(outDoc);
      formsFlattened = true;
      warnings.push("Form fields were flattened in the export.");
    }
  }

  // Rebuild internal GoTo link annotations cleanly against the new page map
  rebuildInternalLinks(outDoc, allPages, sources, sourcePageMap);

  // Rebuild surviving bookmarks/outlines unless suppressed
  if (!options.skipOutline) {
    const blockedLower = (options.blockedBookmarkPhrases ?? []).map((p) => p.toLowerCase());
    const combinedOutlines = sourceOrder.flatMap((sourceId) => {
      const source = sources[sourceId];
      if (!source || source.outline.length === 0) return [];
      return collectOutlineItems(source.outline, sourcePageMap, sourceId, blockedLower);
    });
    if (combinedOutlines.length > 0) {
      const outlineDict = outDoc.context.obj({ Type: "Outlines" });
      const outlineRef = outDoc.context.register(outlineDict);
      const built = writeOutlineBranch(outDoc, combinedOutlines, outlineRef);
      if (built) {
        outlineDict.set(PDFName.of("First"), built.first);
        outlineDict.set(PDFName.of("Last"), built.last);
        outlineDict.set(PDFName.of("Count"), PDFNumber.of(built.count));
        outDoc.catalog.set(PDFName.of("Outlines"), outlineRef);
      }
    }
  }

  // Preserve off-by-default OCG layers dropped by copyPages() (Checkpoint #4)
  preserveOcProperties(outDoc);

  // Use source /Info & /Lang fallback from first loaded PDF if source.docInfo was not populated
  const firstPdfId = sourceOrder.find((id) => sources[id]?.kind === "pdf");
  const patchedSources: Record<string, SourceFile> = { ...sources };
  if (firstPdfId && !sources[firstPdfId].docInfo) {
    const srcDoc =
      loadedPdfs.get(firstPdfId) ??
      [...loadedPdfs.entries()].find(([k]) => k.endsWith(`:${firstPdfId}`))?.[1];
    if (srcDoc) {
      const langObj = srcDoc.catalog.get(PDFName.of("Lang"));
      const vp = srcDoc.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict);
      const displayDocTitle = vp?.get(PDFName.of("DisplayDocTitle"))?.toString() === "true";
      const fallbackInfo: SourceDocInfo = {
        title: srcDoc.getTitle(),
        author: srcDoc.getAuthor(),
        subject: srcDoc.getSubject(),
        keywords: srcDoc.getKeywords(),
        creator: srcDoc.getCreator(),
        producer: srcDoc.getProducer(),
        creationDate: srcDoc.getCreationDate(),
        modDate: srcDoc.getModificationDate(),
        language:
          langObj instanceof PDFString || langObj instanceof PDFHexString
            ? langObj.decodeText()
            : undefined,
        displayDocTitle,
      };
      patchedSources[firstPdfId] = { ...sources[firstPdfId], docInfo: fallbackInfo };
    }
  }

  const primaryGroup: DocGroup =
    groups.length === 1
      ? groups[0]
      : {
          ...groups[0],
          pages: allPages,
        };
  const resolvedDocInfo = resolveDocInfo(primaryGroup, patchedSources);

  const finalized = await finalizeAndSavePdf(outDoc, {
    stamps: options.stamps,
    stampStartIndex: options.stampStartIndex ?? 0,
    stampTotalPages: options.stampTotalPages ?? outDoc.getPageCount(),
    docInfo: resolvedDocInfo,
    clean: options.clean ?? {},
    smallerFile: Boolean(options.smallerFile),
    unicodeFontBytes: options.unicodeFontBytes,
    onProgress: options.onProgress,
    signal: options.signal,
  });
  warnings.push(...finalized.report.warnings);

  return {
    bytes: finalized.bytes,
    warnings: [...new Set(warnings)],
    formsFlattened,
    hasEncryptedInput,
    finalizeReport: finalized.report,
  };
}

/** Exports each DocGroup as its own PDF inside one ZIP archive. */
export async function exportGroupsAsZip(
  groups: DocGroup[],
  sources: Record<string, SourceFile>,
  options: ExportOptions = {}
): Promise<{
  bytes: Uint8Array;
  warnings: string[];
  batesIndex?: Array<{ file: string; first: string; last: string; pages: number }>;
  totalBeforeBytes: number;
  totalAfterBytes: number;
  keptOriginalAll: boolean;
}> {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  const warnings: string[] = [];
  const batesIndex: Array<{ file: string; first: string; last: string; pages: number }> = [];
  let runningBatesIndex = options.stampStartIndex ?? 0;
  let totalBeforeBytes = 0;
  let totalAfterBytes = 0;
  let keptOriginalAll = true;

  const isBates = Boolean(options.stamps?.enabled && options.stamps.mode === "bates");

  for (const group of groups) {
    if (group.pages.length === 0) continue;
    const base = sanitizeFilename(group.name);
    let filename = `${base}.pdf`;
    let n = 2;
    while (usedNames.has(filename.toLowerCase())) {
      filename = `${base}-${n++}.pdf`;
    }
    usedNames.add(filename.toLowerCase());
    const res = await exportGroupsToPdfBytes([group], sources, {
      ...options,
      stampStartIndex: isBates ? runningBatesIndex : 0,
      stampTotalPages: group.pages.length,
    });
    files[filename] = res.bytes;
    warnings.push(...res.warnings);

    if (res.finalizeReport?.compression) {
      totalBeforeBytes += res.finalizeReport.compression.beforeBytes;
      totalAfterBytes += res.finalizeReport.compression.afterBytes;
      if (!res.finalizeReport.compression.keptOriginal) keptOriginalAll = false;
    }

    if (isBates && res.finalizeReport?.batesRange) {
      batesIndex.push({
        file: filename,
        first: res.finalizeReport.batesRange.first,
        last: res.finalizeReport.batesRange.last,
        pages: group.pages.length,
      });
    }
    if (isBates) {
      runningBatesIndex += group.pages.length;
    }
  }

  if (isBates && batesIndex.length > 0) {
    const { buildBatesIndexCsv } = await import("./stamps");
    files["bates-index.csv"] = new TextEncoder().encode(buildBatesIndexCsv(batesIndex));
  }

  return {
    bytes: zipSync(files, { level: 0 }),
    warnings: [...new Set(warnings)],
    batesIndex: batesIndex.length > 0 ? batesIndex : undefined,
    totalBeforeBytes,
    totalAfterBytes,
    keptOriginalAll,
  };
}

export function triggerDownload(bytes: Uint8Array, filename: string, mime: string): void {
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
