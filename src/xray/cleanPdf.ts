import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFHexString,
} from "@cantoo/pdf-lib";
import type { CleanKey, CleanOptions, DocGroup, SourceFile } from "../state/types";
import { stripJpegMetadata } from "./jpegSegments";

export interface ResolvedDocInfo {
  scrubAll?: boolean;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string[];
  creator?: string;
  producer?: string;
  creationDate?: Date;
  modDate?: Date;
  language?: string;
  displayDocTitle?: boolean;
}

export const ALL_CLEAN_KEYS: CleanKey[] = [
  "docInfo",
  "xmp",
  "imageMetadata",
  "comments",
  "attachments",
  "javascript",
  "pieceInfo",
  "thumbnails",
  "formValues",
];

function parseKeywords(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function getInfoDict(doc: PDFDocument): PDFDict | undefined {
  return doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
}

/**
 * Resolves final `/Info` + catalog `/Lang` + `/ViewerPreferences /DisplayDocTitle`
 * for an exported PDF according to the Phase 4 default metadata policy:
 * - Redact exports (`scrubAll: true`) leave everything blank.
 * - Ordinary exports keep Title/Author/Subject/Keywords/Creator/CreationDate/`/Lang`
 *   from the first PDF source unless edited on the group. Title falls back to group name.
 * - Producer is ALWAYS `"pdfDoco"` (never pdf-lib's URL).
 */
export function resolveDocInfo(
  group: DocGroup,
  sources: Record<string, SourceFile>,
  opts?: { scrubAll?: boolean }
): ResolvedDocInfo {
  if (opts?.scrubAll) {
    return { scrubAll: true };
  }

  let firstPdf: SourceFile | undefined;
  for (const p of group.pages) {
    const src = sources[p.sourceId];
    if (src?.kind === "pdf") {
      firstPdf = src;
      break;
    }
  }
  const srcInfo = firstPdf?.docInfo;
  const edits = group.docInfo;

  const title =
    edits?.title !== undefined
      ? edits.title
      : srcInfo?.title?.trim()
        ? srcInfo.title
        : group.name;

  const author = edits?.author !== undefined ? edits.author : srcInfo?.author;
  const subject = edits?.subject !== undefined ? edits.subject : srcInfo?.subject;
  const keywords =
    edits?.keywords !== undefined
      ? parseKeywords(edits.keywords)
      : parseKeywords(srcInfo?.keywords);
  const language = edits?.language !== undefined ? edits.language : srcInfo?.language;
  const displayDocTitle =
    edits?.displayDocTitle !== undefined
      ? edits.displayDocTitle
      : edits?.displayTitle !== undefined
        ? edits.displayTitle
        : srcInfo?.displayDocTitle;

  return {
    title,
    author,
    subject,
    keywords,
    creator: srcInfo?.creator,
    producer: "pdfDoco",
    creationDate: srcInfo?.creationDate,
    modDate: new Date(),
    language,
    displayDocTitle,
  };
}

/** Writes resolved metadata onto `outDoc`. Clears every `/Info` key and deletes trailer `/Info` when `scrubAll` is set. */
export function applyDocInfo(outDoc: PDFDocument, info: ResolvedDocInfo): void {
  const infoDict = getInfoDict(outDoc);
  if (info.scrubAll) {
    if (infoDict) {
      for (const k of [...infoDict.keys()]) {
        infoDict.delete(k);
      }
    }
    delete outDoc.context.trailerInfo.Info;
    return;
  }

  // Clear defaults written by PDFDocument.create() (such as pdf-lib Creator/Producer URL)
  if (infoDict) {
    for (const k of [...infoDict.keys()]) {
      infoDict.delete(k);
    }
  }

  if (info.title) outDoc.setTitle(info.title);
  if (info.author) outDoc.setAuthor(info.author);
  if (info.subject) outDoc.setSubject(info.subject);
  if (info.keywords && info.keywords.length > 0) outDoc.setKeywords(info.keywords);
  if (info.creator) outDoc.setCreator(info.creator);
  outDoc.setProducer(info.producer ?? "pdfDoco");
  if (info.creationDate) outDoc.setCreationDate(info.creationDate);
  outDoc.setModificationDate(info.modDate ?? new Date());

  if (info.language && info.language.trim()) {
    outDoc.catalog.set(PDFName.of("Lang"), PDFString.of(info.language.trim()));
  } else {
    outDoc.catalog.delete(PDFName.of("Lang"));
  }

  if (info.displayDocTitle) {
    let vp = outDoc.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict);
    if (!vp) {
      vp = outDoc.context.obj({});
      outDoc.catalog.set(PDFName.of("ViewerPreferences"), vp);
    }
    vp.set(PDFName.of("DisplayDocTitle"), outDoc.context.obj(true));
  }
}

export function hasAnyClean(clean?: CleanOptions): boolean {
  if (!clean) return false;
  return ALL_CLEAN_KEYS.some((k) => Boolean(clean[k]));
}

export const MARKUP_META_KEYS = [
  "T",
  "Contents",
  "RC",
  "Popup",
  "CreationDate",
  "M",
  "NM",
] as const;

export function isBadActionDict(dict: PDFDict | undefined): boolean {
  if (!dict) return false;
  const s = dict.get(PDFName.of("S"));
  if (
    s === PDFName.of("JavaScript") ||
    s === PDFName.of("Launch") ||
    s === PDFName.of("SubmitForm") ||
    s === PDFName.of("ImportData")
  ) {
    return true;
  }
  if (s === PDFName.of("URI")) {
    const uriObj = dict.get(PDFName.of("URI"));
    if (uriObj instanceof PDFString || uriObj instanceof PDFHexString) {
      const normalized = uriObj
        .decodeText()
        .replace(/[\s\u0000-\u001f]+/g, "")
        .toLowerCase();
      if (normalized.startsWith("javascript:")) return true;
    }
  }
  return false;
}

/**
 * Walks an action dict and any `/Next` action chain (dict or array), returning the
 * first dangerous action label found (JavaScript, Launch, SubmitForm, ImportData,
 * or `javascript:` URI), or `null` if clean.
 */
export function hasBadActionInChain(
  doc: PDFDocument,
  raw: unknown,
  seen = new Set<string>()
): string | null {
  if (!raw) return null;
  if (raw instanceof PDFRef) {
    const key = raw.toString();
    if (seen.has(key)) return null;
    seen.add(key);
  }
  const dict =
    raw instanceof PDFDict
      ? raw
      : raw instanceof PDFRef
        ? doc.context.lookupMaybe(raw, PDFDict)
        : undefined;
  if (!dict) return null;

  if (isBadActionDict(dict)) {
    const s = dict.get(PDFName.of("S"));
    return s instanceof PDFName ? s.decodeText() : "JavaScript";
  }

  const next = dict.get(PDFName.of("Next"));
  if (!next) return null;
  const resolvedNext = next instanceof PDFRef ? doc.context.lookup(next) : next;
  if (resolvedNext instanceof PDFArray) {
    for (let i = 0; i < resolvedNext.size(); i++) {
      const hit = hasBadActionInChain(doc, resolvedNext.get(i), seen);
      if (hit) return hit;
    }
    return null;
  }
  return hasBadActionInChain(doc, next, seen);
}

function clearInfoDict(outDoc: PDFDocument): boolean {
  const infoDict = getInfoDict(outDoc);
  const hadRef = outDoc.context.trailerInfo.Info !== undefined;
  const keys = infoDict ? [...infoDict.keys()] : [];
  if (keys.length === 0 && !hadRef) return false;
  if (infoDict) {
    for (const k of keys) infoDict.delete(k);
  }
  delete outDoc.context.trailerInfo.Info;
  return true;
}

function stripXmpMetadata(outDoc: PDFDocument): boolean {
  let changed = false;
  if (outDoc.catalog.has(PDFName.of("Metadata"))) {
    outDoc.catalog.delete(PDFName.of("Metadata"));
    changed = true;
  }
  for (const page of outDoc.getPages()) {
    if (page.node.has(PDFName.of("Metadata"))) {
      page.node.delete(PDFName.of("Metadata"));
      changed = true;
    }
  }
  for (const [, obj] of outDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.has(PDFName.of("Metadata"))) {
      obj.delete(PDFName.of("Metadata"));
      changed = true;
    } else if (obj instanceof PDFRawStream && obj.dict.has(PDFName.of("Metadata"))) {
      obj.dict.delete(PDFName.of("Metadata"));
      changed = true;
    }
  }
  return changed;
}

function stripAllImageMetadata(outDoc: PDFDocument): boolean {
  let changed = false;
  for (const [ref, obj] of outDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.get(PDFName.of("Subtype"));
    if (subtype !== PDFName.of("Image")) continue;

    let streamChanged = false;
    const newDict = obj.dict.clone(outDoc.context);
    if (newDict.has(PDFName.of("Metadata"))) {
      newDict.delete(PDFName.of("Metadata"));
      streamChanged = true;
    }

    const filter = newDict.get(PDFName.of("Filter"));
    let contents = obj.contents;
    if (filter === PDFName.of("DCTDecode")) {
      const stripped = stripJpegMetadata(contents);
      if (stripped !== contents && stripped.length < contents.length) {
        contents = stripped;
        streamChanged = true;
      }
    }

    if (streamChanged) {
      newDict.delete(PDFName.of("Length"));
      outDoc.context.assign(ref, PDFRawStream.of(newDict, contents));
      changed = true;
    }
  }
  return changed;
}

function removeComments(outDoc: PDFDocument): boolean {
  let changed = false;
  for (const page of outDoc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = outDoc.context.lookupMaybe(annots.get(i), PDFDict);
      if (!dict) continue;
      const subtype = dict.get(PDFName.of("Subtype"));
      if (
        subtype === PDFName.of("Link") ||
        subtype === PDFName.of("Widget") ||
        subtype === PDFName.of("FileAttachment")
      ) {
        continue;
      }
      if (
        subtype === PDFName.of("Text") ||
        subtype === PDFName.of("Popup") ||
        dict.has(PDFName.of("IRT"))
      ) {
        annots.remove(i);
        changed = true;
      } else {
        for (const key of MARKUP_META_KEYS) {
          const pdfKey = PDFName.of(key);
          if (dict.has(pdfKey)) {
            dict.delete(pdfKey);
            changed = true;
          }
        }
      }
    }
    if (annots.size() === 0) {
      page.node.delete(PDFName.of("Annots"));
    }
  }
  return changed;
}

function removeAttachments(outDoc: PDFDocument): boolean {
  let changed = false;
  const names = outDoc.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
  if (names?.has(PDFName.of("EmbeddedFiles"))) {
    names.delete(PDFName.of("EmbeddedFiles"));
    changed = true;
    if (names.keys().length === 0) {
      outDoc.catalog.delete(PDFName.of("Names"));
    }
  }
  for (const page of outDoc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = outDoc.context.lookupMaybe(annots.get(i), PDFDict);
      if (dict?.get(PDFName.of("Subtype")) === PDFName.of("FileAttachment")) {
        annots.remove(i);
        changed = true;
      }
    }
    if (annots.size() === 0) {
      page.node.delete(PDFName.of("Annots"));
    }
  }
  return changed;
}

function sanitizeActionChain(
  outDoc: PDFDocument,
  raw: unknown,
  seen = new Set<string>()
): { remove: boolean; changed: boolean } {
  if (!raw) return { remove: false, changed: false };
  if (raw instanceof PDFRef) {
    const key = raw.toString();
    if (seen.has(key)) return { remove: false, changed: false };
    seen.add(key);
  }
  const dict =
    raw instanceof PDFDict
      ? raw
      : raw instanceof PDFRef
        ? outDoc.context.lookupMaybe(raw, PDFDict)
        : undefined;
  if (!dict) return { remove: false, changed: false };

  if (isBadActionDict(dict)) {
    return { remove: true, changed: true };
  }

  let changed = false;
  const next = dict.get(PDFName.of("Next"));
  if (next) {
    const resolvedNext = next instanceof PDFRef ? outDoc.context.lookup(next) : next;
    if (resolvedNext instanceof PDFArray) {
      for (let i = resolvedNext.size() - 1; i >= 0; i--) {
        const res = sanitizeActionChain(outDoc, resolvedNext.get(i), seen);
        if (res.changed) changed = true;
        if (res.remove) {
          resolvedNext.remove(i);
          changed = true;
        }
      }
      if (resolvedNext.size() === 0) {
        dict.delete(PDFName.of("Next"));
        changed = true;
      }
    } else {
      const res = sanitizeActionChain(outDoc, next, seen);
      if (res.changed) changed = true;
      if (res.remove) {
        dict.delete(PDFName.of("Next"));
        changed = true;
      }
    }
  }

  return { remove: false, changed };
}

function removeJavaScript(outDoc: PDFDocument): boolean {
  let changed = false;
  const names = outDoc.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
  if (names?.has(PDFName.of("JavaScript"))) {
    names.delete(PDFName.of("JavaScript"));
    changed = true;
    if (names.keys().length === 0) {
      outDoc.catalog.delete(PDFName.of("Names"));
    }
  }

  const openAction = outDoc.catalog.get(PDFName.of("OpenAction"));
  if (openAction) {
    const res = sanitizeActionChain(outDoc, openAction);
    if (res.changed) changed = true;
    if (res.remove) {
      outDoc.catalog.delete(PDFName.of("OpenAction"));
      changed = true;
    }
  }

  if (outDoc.catalog.has(PDFName.of("AA"))) {
    outDoc.catalog.delete(PDFName.of("AA"));
    changed = true;
  }

  for (const [, obj] of outDoc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream ? obj.dict : undefined;
    if (!dict) continue;
    if (dict.has(PDFName.of("AA"))) {
      dict.delete(PDFName.of("AA"));
      changed = true;
    }
    const action = dict.get(PDFName.of("A"));
    if (action) {
      const res = sanitizeActionChain(outDoc, action);
      if (res.changed) changed = true;
      if (res.remove) {
        dict.delete(PDFName.of("A"));
        changed = true;
      }
    }
  }
  return changed;
}

function removePieceInfo(outDoc: PDFDocument): boolean {
  let changed = false;
  if (outDoc.catalog.has(PDFName.of("PieceInfo"))) {
    outDoc.catalog.delete(PDFName.of("PieceInfo"));
    changed = true;
  }
  for (const page of outDoc.getPages()) {
    if (page.node.has(PDFName.of("PieceInfo"))) {
      page.node.delete(PDFName.of("PieceInfo"));
      changed = true;
    }
  }
  return changed;
}

function removeThumbnails(outDoc: PDFDocument): boolean {
  let changed = false;
  for (const page of outDoc.getPages()) {
    if (page.node.has(PDFName.of("Thumb"))) {
      page.node.delete(PDFName.of("Thumb"));
      changed = true;
    }
  }
  return changed;
}

function clearFormValues(outDoc: PDFDocument): boolean {
  const acro = outDoc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!acro) return false;
  let changed = false;
  const visited = new Set<string>();
  const stack: PDFDict[] = [];

  const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return false;
  for (let i = 0; i < fields.size(); i++) {
    const raw = fields.get(i);
    if (raw instanceof PDFRef) {
      const key = raw.toString();
      if (visited.has(key)) continue;
      visited.add(key);
    }
    const d = outDoc.context.lookupMaybe(raw, PDFDict);
    if (d) stack.push(d);
  }

  while (stack.length > 0) {
    const field = stack.pop()!;
    const v = field.get(PDFName.of("V"));
    if (v !== undefined) {
      const strVal =
        v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : undefined;
      if (strVal !== "" || !(v instanceof PDFString || v instanceof PDFHexString)) {
        field.delete(PDFName.of("V"));
        field.delete(PDFName.of("DV"));
        field.delete(PDFName.of("AP"));
        changed = true;
      }
    }
    const as = field.get(PDFName.of("AS"));
    if (as !== undefined && as !== PDFName.of("Off")) {
      field.set(PDFName.of("AS"), PDFName.of("Off"));
      changed = true;
    }
    const kids = field.lookupMaybe(PDFName.of("Kids"), PDFArray);
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const raw = kids.get(i);
        if (raw instanceof PDFRef) {
          const key = raw.toString();
          if (visited.has(key)) continue;
          visited.add(key);
        }
        const child = outDoc.context.lookupMaybe(raw, PDFDict);
        if (child) stack.push(child);
      }
    }
  }

  if (changed) {
    try {
      outDoc.getForm().updateFieldAppearances();
    } catch {
      // Non-fatal: NeedAppearances remains set on rebuilt AcroForm
    }
  }
  return changed;
}

/**
 * Applies every enabled hidden-data removal option on `outDoc`.
 * Caller must run `sweepUnreachableObjects(outDoc)` afterwards so deleted refs vanish.
 */
export function cleanHiddenData(outDoc: PDFDocument, clean: CleanOptions): CleanKey[] {
  const cleaned: CleanKey[] = [];
  if (clean.docInfo && clearInfoDict(outDoc)) cleaned.push("docInfo");
  if (clean.xmp && stripXmpMetadata(outDoc)) cleaned.push("xmp");
  if (clean.imageMetadata && stripAllImageMetadata(outDoc)) cleaned.push("imageMetadata");
  if (clean.comments && removeComments(outDoc)) cleaned.push("comments");
  if (clean.attachments && removeAttachments(outDoc)) cleaned.push("attachments");
  if (clean.javascript && removeJavaScript(outDoc)) cleaned.push("javascript");
  if (clean.pieceInfo && removePieceInfo(outDoc)) cleaned.push("pieceInfo");
  if (clean.thumbnails && removeThumbnails(outDoc)) cleaned.push("thumbnails");
  if (clean.formValues && clearFormValues(outDoc)) cleaned.push("formValues");
  return cleaned;
}
