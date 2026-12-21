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
} from "@cantoo/pdf-lib";
import fontkit from "@cantoo/fontkit";
import { insetsToCropBox, srcToPdf, totalRotation } from "./coords";
import { embedInvisibleTextLayer } from "./invisibleTextLayer";
import { rotateRectAroundCenter } from "./cleanScan";
import type { DocGroup, OutlineNode, PageRef, SourceFile } from "../state/types";

export interface ExportResult {
  bytes: Uint8Array;
  warnings: string[];
  formsFlattened: boolean;
  hasEncryptedInput: boolean;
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
  /** Optional Unicode TTF font bytes for keeping scanner-made text layers on cleaned scans. */
  unicodeFontBytes?: Uint8Array;
}

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return cleaned || "document";
}

function collectOutlineItems(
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

function writeOutlineBranch(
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
 * copyPages(), renaming clashing top-level field names across merged sources (`name` -> `name_2`).
 *
 * Returns true if rebuilt cleanly, or false if the caller should flatten widgets instead.
 */
function rebuildAcroFormFromWidgets(
  outDoc: PDFDocument,
  widgetMeta: Array<{ ref: PDFRef; sourceId: string; isMerged: boolean }>
): boolean {
  if (widgetMeta.length === 0) return true;
  try {
    const usedNames = new Map<string, string>(); // finalName -> sourceId
    const sourceRenameMap = new Map<string, string>(); // `${sourceId}::${origName}` -> finalName
    const topLevelFieldRefs: PDFRef[] = [];
    const seenFieldRefs = new Set<string>();

    // Track radio/grouped parent fields cloned per source to keep radio groups intact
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

    for (const { ref, sourceId } of widgetMeta) {
      const widgetDict = outDoc.context.lookupMaybe(ref, PDFDict);
      if (!widgetDict) continue;

      const parentRef = widgetDict.get(PDFName.of("Parent"));
      if (parentRef instanceof PDFRef) {
        // Grouped field (e.g., RadioGroup or split multi-widget field)
        const parentDict = outDoc.context.lookupMaybe(parentRef, PDFDict);
        if (parentDict) {
          const origNameObj = parentDict.get(PDFName.of("T"));
          if (origNameObj instanceof PDFString || origNameObj instanceof PDFHexString) {
            const origName = origNameObj.decodeText();
            const finalName = getUniqueFieldName(sourceId, origName);
            if (finalName !== origName) {
              parentDict.set(PDFName.of("T"), PDFString.of(finalName));
            }
          }
          const refKey = parentRef.toString();
          if (!seenFieldRefs.has(refKey)) {
            seenFieldRefs.add(refKey);
            topLevelFieldRefs.push(parentRef);
          }
          continue;
        }
      }

      // Standalone widget field (e.g., Text field, CheckBox)
      const origNameObj = widgetDict.get(PDFName.of("T"));
      if (origNameObj instanceof PDFString || origNameObj instanceof PDFHexString) {
        const origName = origNameObj.decodeText();
        const finalName = getUniqueFieldName(sourceId, origName);
        if (finalName !== origName) {
          widgetDict.set(PDFName.of("T"), PDFString.of(finalName));
        }
      }
      const refKey = ref.toString();
      if (!seenFieldRefs.has(refKey)) {
        seenFieldRefs.add(refKey);
        topLevelFieldRefs.push(ref);
      }
    }

    if (topLevelFieldRefs.length > 0) {
      const acroForm = outDoc.context.obj({
        Fields: topLevelFieldRefs,
        NeedAppearances: true,
      });
      outDoc.catalog.set(PDFName.of("AcroForm"), outDoc.context.register(acroForm));
    }
    return true;
  } catch {
    return false;
  }
}

/** Fallback: strip interactive widget annotations when AcroForm rebuild fails. */
function flattenWidgetAnnotations(outDoc: PDFDocument): void {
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

/**
 * Exports one or more DocGroups combined into a single PDF document.
 * Handles PDF merging, image embedding, rotation, CropBox, outline/internal link rebuilding,
 * decryption (user and owner-only passwords), and AcroForm field name de-duplication.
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
  const distinctPdfSources = new Set(
    allPages.map((p) => p.sourceId).filter((id) => sources[id]?.kind === "pdf")
  );
  const isMultiPdfMerge = distinctPdfSources.size > 1;

  for (const pageRef of allPages) {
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

      // Keep OCR overlay (preferred when fresh) or existing scanner-made text layer aligned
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
      continue;
    }

    let srcDoc = loadedPdfs.get(source.id);
    if (!srcDoc) {
      srcDoc = await PDFDocument.load(source.bytes.slice(), {
        password: source.password ?? (source.wasEncrypted ? "" : undefined),
        ignoreEncryption: false,
      });
      loadedPdfs.set(source.id, srcDoc);
    }

    const [copied] = await outDoc.copyPages(srcDoc, [pageRef.sourcePageIndex]);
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
            widgetMeta.push({ ref: raw, sourceId: source.id, isMerged: isMultiPdfMerge });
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
  }

  // Rebuild /AcroForm when forms are present
  if (widgetMeta.length > 0) {
    const ok = rebuildAcroFormFromWidgets(outDoc, widgetMeta);
    if (!ok) {
      flattenWidgetAnnotations(outDoc);
      formsFlattened = true;
      warnings.push("Form fields were flattened in the export.");
    }
  }

  // Rebuild internal GoTo link annotations cleanly against the new page map
  const outPages = outDoc.getPages();
  for (let i = 0; i < allPages.length; i++) {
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

  const bytes = await outDoc.save({ useObjectStreams: true });
  return { bytes, warnings, formsFlattened, hasEncryptedInput };
}

/** Exports each DocGroup as its own PDF inside one ZIP archive. */
export async function exportGroupsAsZip(
  groups: DocGroup[],
  sources: Record<string, SourceFile>,
  options: ExportOptions = {}
): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  const warnings: string[] = [];

  for (const group of groups) {
    if (group.pages.length === 0) continue;
    const base = sanitizeFilename(group.name);
    let filename = `${base}.pdf`;
    let n = 2;
    while (usedNames.has(filename.toLowerCase())) {
      filename = `${base}-${n++}.pdf`;
    }
    usedNames.add(filename.toLowerCase());
    const res = await exportGroupsToPdfBytes([group], sources, options);
    files[filename] = res.bytes;
    warnings.push(...res.warnings);
  }

  return { bytes: zipSync(files, { level: 0 }), warnings: [...new Set(warnings)] };
}

export function triggerDownload(bytes: Uint8Array, filename: string, mime: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
