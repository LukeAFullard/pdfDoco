import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
} from "@cantoo/pdf-lib";
import type { PostSignEvent, RevisionInfo, SignatureInfo } from "./types";

const ALLOWED_CATALOG_KEYS = new Set(["DSS", "Perms", "AcroForm", "Extensions"]);

function decodeLatin1(bytes: Uint8Array): string {
  // Read in chunks to avoid stack overflow on huge PDFs
  const chunk = 0x8000;
  let out = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return out;
}

function findAllEofEnds(bytes: Uint8Array): number[] {
  const needle = [0x25, 0x25, 0x45, 0x4f, 0x46]; // "%%EOF"
  const ends: number[] = [];
  for (let i = 0; i <= bytes.length - needle.length; i++) {
    let ok = true;
    for (let k = 0; k < needle.length; k++) {
      if (bytes[i + k] !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let end = i + needle.length;
    if (bytes[end] === 0x0d && bytes[end + 1] === 0x0a) end += 2;
    else if (bytes[end] === 0x0a || bytes[end] === 0x0d) end += 1;
    ends.push(end);
    i = end - 1;
  }
  return ends;
}

function readStartXrefBefore(bytes: Uint8Array, endOffset: number): number | null {
  const lookbackStart = Math.max(0, endOffset - 256);
  const tail = decodeLatin1(bytes.subarray(lookbackStart, endOffset));
  const m = tail.match(/startxref\s+(\d+)\s*%%EOF\s*$/);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) ? val : null;
}

function isLinearizedHeaderPrefix(bytes: Uint8Array, endOffset: number, eofCount: number): boolean {
  if (eofCount < 2) return false;
  const head = decodeLatin1(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (!/\/Linearized\b/.test(head)) return false;
  const lMatch = head.match(/\/L\s+(\d+)/);
  if (!lMatch) return false;
  const linLen = Number(lMatch[1]);
  return endOffset < linLen;
}

function extractModDateFromRaw(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const m = val.match(/^D:(\d{4})(\d{2})?(\d{2})?/);
  if (!m) return val.trim() || undefined;
  return `${m[1]}-${m[2] ?? "01"}-${m[3] ?? "01"}`;
}

function countPagesQuick(doc: PDFDocument): number {
  try {
    return doc.getPageCount();
  } catch {
    return 0;
  }
}

/**
 * Recovers missing trailer `/Info` and `/ID` refs after `@cantoo/pdf-lib` decrypts
 * an AES-256 PDF whose XRef stream is unencrypted (a second parser pass mistakenly
 * tries to decrypt the XRef stream, leaving `trailerInfo.Info` / `ID` undefined
 * even though the `/Info` object itself was decrypted cleanly).
 */
export function recoverMissingTrailerRefs(doc: PDFDocument, bytes: Uint8Array): void {
  if (doc.context.trailerInfo.Info && doc.context.trailerInfo.ID) return;

  const tailStart = Math.max(0, bytes.byteLength - 1024);
  const tail = decodeLatin1(bytes.subarray(tailStart));
  const sxMatches = [...tail.matchAll(/startxref\s+(\d+)/g)];
  if (sxMatches.length === 0) return;

  let offset = Number(sxMatches[sxMatches.length - 1][1]);
  const visited = new Set<number>();

  for (let hop = 0; hop < 20; hop++) {
    if (
      !Number.isFinite(offset) ||
      offset < 0 ||
      offset >= bytes.byteLength ||
      visited.has(offset)
    ) {
      break;
    }
    visited.add(offset);

    const head = decodeLatin1(bytes.subarray(offset, Math.min(bytes.byteLength, offset + 16)));
    let dictText: string | undefined;

    if (head.startsWith("xref")) {
      const windowEnd = Math.min(bytes.byteLength, offset + 65536);
      const chunk = decodeLatin1(bytes.subarray(offset, windowEnd));
      const m = chunk.match(/trailer\s*<<([\s\S]*?)>>/);
      dictText = m?.[1];
    } else {
      const windowEnd = Math.min(bytes.byteLength, offset + 4096);
      const chunk = decodeLatin1(bytes.subarray(offset, windowEnd));
      const streamIdx = chunk.indexOf("stream");
      dictText = streamIdx !== -1 ? chunk.slice(0, streamIdx) : chunk;
    }

    if (!dictText) break;

    if (!doc.context.trailerInfo.Info) {
      const infoMatch = dictText.match(/\/Info\s+(\d+)\s+(\d+)\s+R/);
      if (infoMatch) {
        doc.context.trailerInfo.Info = PDFRef.of(Number(infoMatch[1]), Number(infoMatch[2]));
      }
    }

    if (!doc.context.trailerInfo.ID) {
      const idMatch = dictText.match(/\/ID\s*\[\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\]/);
      if (idMatch) {
        doc.context.trailerInfo.ID = doc.context.obj([
          PDFHexString.of(idMatch[1]),
          PDFHexString.of(idMatch[2]),
        ]);
      }
    }

    if (doc.context.trailerInfo.Info && doc.context.trailerInfo.ID) break;

    const prevMatch = dictText.match(/\/Prev\s+(\d+)/);
    if (!prevMatch) break;
    offset = Number(prevMatch[1]);
  }
}

/**
 * Finds valid incremental save revisions inside `bytes` without LiteParse.
 * Skips first-page sections of 2-%%EOF linearized PDFs (Checkpoint #4).
 */
export async function findRevisions(
  bytes: Uint8Array,
  password?: string
): Promise<RevisionInfo[]> {
  const eofEnds = findAllEofEnds(bytes);
  if (eofEnds.length === 0) return [];

  const candidates: number[] = [];
  for (let i = 0; i < eofEnds.length; i++) {
    const end = eofEnds[i];
    const sx = readStartXrefBefore(bytes, end);
    if (sx === null || sx <= 0 || sx >= end) continue;
    if (i === 0 && isLinearizedHeaderPrefix(bytes, end, eofEnds.length)) continue;
    candidates.push(end);
  }

  if (candidates.length === 0) {
    return [{ index: 1, byteLength: bytes.byteLength, pageCount: 0 }];
  }

  const revisions: RevisionInfo[] = [];
  for (const byteLength of candidates) {
    const slice = bytes.subarray(0, byteLength);
    try {
      const doc = await PDFDocument.load(slice, {
        password: password ?? "",
        ignoreEncryption: false,
        updateMetadata: false,
      });
      recoverMissingTrailerRefs(doc, slice);
      const infoDict = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
      const rawMod = infoDict?.get(PDFName.of("ModDate"));
      const modDate = extractModDateFromRaw(
        rawMod instanceof PDFString || rawMod instanceof PDFHexString
          ? rawMod.decodeText()
          : undefined
      );
      revisions.push({
        index: revisions.length + 1,
        byteLength,
        pageCount: countPagesQuick(doc),
        modDate,
      });
    } catch {
      // Skip unparseable prefix candidate
    }
  }

  return revisions;
}

function decodePdfText(obj: unknown): string | undefined {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    const t = obj.decodeText().trim();
    return t || undefined;
  }
  return undefined;
}

function isMeaningfulTrailingBytes(tail: Uint8Array): boolean {
  for (let i = 0; i < tail.length; i++) {
    const b = tail[i];
    if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x00) {
      return true;
    }
  }
  return false;
}

function collectReachableFrom(
  doc: PDFDocument,
  root: PDFObject | undefined,
  out: Set<string>
): void {
  if (!root) return;
  const stack: PDFObject[] = [root];
  while (stack.length > 0) {
    const obj = stack.pop()!;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (out.has(key)) continue;
      out.add(key);
      const target = doc.context.lookup(obj);
      if (target) stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, v] of obj.entries()) stack.push(v);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
}

function collectSigRelatedRefs(doc: PDFDocument): Set<string> {
  const allowed = new Set<string>();
  const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!acro) return allowed;

  const acroRaw = doc.catalog.get(PDFName.of("AcroForm"));
  if (acroRaw instanceof PDFRef) allowed.add(acroRaw.toString());

  const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return allowed;

  const visited = new Set<string>();
  const stack: Array<{ ref?: PDFRef; dict: PDFDict; parentIsSig: boolean }> = [];
  for (let i = 0; i < fields.size(); i++) {
    const raw = fields.get(i);
    if (raw instanceof PDFRef) {
      if (visited.has(raw.toString())) continue;
      visited.add(raw.toString());
    }
    const d = doc.context.lookupMaybe(raw, PDFDict);
    if (d) stack.push({ ref: raw instanceof PDFRef ? raw : undefined, dict: d, parentIsSig: false });
  }

  while (stack.length > 0) {
    const { ref, dict, parentIsSig } = stack.pop()!;
    const isSigField = parentIsSig || dict.get(PDFName.of("FT")) === PDFName.of("Sig");
    if (isSigField) {
      if (ref) allowed.add(ref.toString());
      collectReachableFrom(doc, dict.get(PDFName.of("V")), allowed);
      collectReachableFrom(doc, dict.get(PDFName.of("AP")), allowed);
    }
    const kids = dict.lookupMaybe(PDFName.of("Kids"), PDFArray);
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const raw = kids.get(i);
        if (raw instanceof PDFRef) {
          if (visited.has(raw.toString())) continue;
          visited.add(raw.toString());
        }
        const child = doc.context.lookupMaybe(raw, PDFDict);
        if (child) {
          stack.push({
            ref: raw instanceof PDFRef ? raw : undefined,
            dict: child,
            parentIsSig: isSigField,
          });
        }
      }
    }
  }
  return allowed;
}

/**
 * Extracts indirect object refs `(objNum, gen)` defined at top level inside an
 * incremental PDF slice, skipping `stream ... endstream` bodies.
 */
function extractUpdatedObjectRefs(slice: Uint8Array): PDFRef[] {
  const text = decodeLatin1(slice);
  const refs: PDFRef[] = [];
  const objRe = /(?:^|[\r\n])(\d+)\s+(\d+)\s+obj(?:\s|<<|\[|\(|\/|$)/g;
  let pos = 0;

  while (pos < text.length) {
    objRe.lastIndex = pos;
    const match = objRe.exec(text);
    if (!match) break;

    const objNum = Number(match[1]);
    const gen = Number(match[2]);
    if (Number.isFinite(objNum) && Number.isFinite(gen)) {
      refs.push(PDFRef.of(objNum, gen));
    }

    const afterObj = match.index + match[0].length;
    const endObjIdx = text.indexOf("endobj", afterObj);
    const streamIdx = text.indexOf("stream", afterObj);

    if (streamIdx !== -1 && (endObjIdx === -1 || streamIdx < endObjIdx)) {
      const endStreamIdx = text.indexOf("endstream", streamIdx + 6);
      if (endStreamIdx !== -1) {
        const nextEndObj = text.indexOf("endobj", endStreamIdx + 9);
        pos = nextEndObj !== -1 ? nextEndObj + 6 : endStreamIdx + 9;
        continue;
      }
    }
    pos = endObjIdx !== -1 ? endObjIdx + 6 : afterObj;
  }

  return refs;
}

function serializeInfoMap(doc: PDFDocument): string {
  const info = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
  if (!info) return "";
  const pairs: string[] = [];
  for (const [k, v] of info.entries()) {
    const resolved = doc.context.lookup(v);
    pairs.push(`${k.decodeText()}=${resolved?.toString() ?? ""}`);
  }
  pairs.sort();
  return pairs.join("\n");
}

function compareNonAllowedCatalogKeys(prevDoc: PDFDocument, currDoc: PDFDocument): boolean {
  const prevCat = prevDoc.catalog;
  const currCat = currDoc.catalog;
  const keys = new Set<string>();
  for (const [k] of prevCat.entries()) keys.add(k.decodeText());
  for (const [k] of currCat.entries()) keys.add(k.decodeText());
  for (const key of keys) {
    if (ALLOWED_CATALOG_KEYS.has(key)) continue;
    const p = prevCat.get(PDFName.of(key));
    const c = currCat.get(PDFName.of(key));
    if ((p?.toString() ?? "") !== (c?.toString() ?? "")) {
      return false;
    }
  }
  return true;
}

function isSigAnnot(annot: PDFDict): boolean {
  if (annot.get(PDFName.of("Subtype")) !== PDFName.of("Widget")) return false;
  if (annot.get(PDFName.of("FT")) === PDFName.of("Sig")) return true;
  const parent = annot.lookupMaybe(PDFName.of("Parent"), PDFDict);
  return parent?.get(PDFName.of("FT")) === PDFName.of("Sig");
}

function pagesContentUnchanged(prevDoc: PDFDocument, currDoc: PDFDocument): boolean {
  const prevPages = prevDoc.getPages();
  const currPages = currDoc.getPages();
  if (prevPages.length !== currPages.length) return false;

  for (let i = 0; i < prevPages.length; i++) {
    const pNode = prevPages[i].node;
    const cNode = currPages[i].node;
    for (const k of ["Contents", "MediaBox", "CropBox", "Rotate", "Resources"]) {
      const pv = pNode.get(PDFName.of(k));
      const cv = cNode.get(PDFName.of(k));
      if ((pv?.toString() ?? "") !== (cv?.toString() ?? "")) {
        return false;
      }
    }
    const pAnnots = pNode.lookupMaybe(PDFName.of("Annots"), PDFArray);
    const cAnnots = cNode.lookupMaybe(PDFName.of("Annots"), PDFArray);
    const pSet = new Set<string>();
    if (pAnnots) {
      for (let j = 0; j < pAnnots.size(); j++) pSet.add(pAnnots.get(j).toString());
    }
    if (cAnnots) {
      for (let j = 0; j < cAnnots.size(); j++) {
        const raw = cAnnots.get(j);
        if (pSet.has(raw.toString())) continue;
        const d = currDoc.context.lookupMaybe(raw, PDFDict);
        if (!d || !isSigAnnot(d)) return false;
      }
    }
  }
  return true;
}

/**
 * Returns true when an incremental save revision between `prevEnd` and `currEnd`
 * only adds/updates validation data (`/DSS`, `/VRI`, `/Perms`), `/Extensions`,
 * or new signature fields/widgets without altering document content or `/Info`.
 */
async function isValidationDataOnlyRevision(
  bytes: Uint8Array,
  prevEnd: number,
  currEnd: number,
  password?: string
): Promise<boolean> {
  if (prevEnd <= 0 || currEnd <= prevEnd) return false;
  let prevDoc: PDFDocument;
  let currDoc: PDFDocument;
  try {
    prevDoc = await PDFDocument.load(bytes.subarray(0, prevEnd), {
      password: password ?? "",
      ignoreEncryption: false,
      updateMetadata: false,
    });
    currDoc = await PDFDocument.load(bytes.subarray(0, currEnd), {
      password: password ?? "",
      ignoreEncryption: false,
      updateMetadata: false,
    });
  } catch {
    return false;
  }

  if (!compareNonAllowedCatalogKeys(prevDoc, currDoc)) return false;
  if (serializeInfoMap(prevDoc) !== serializeInfoMap(currDoc)) return false;
  if (!pagesContentUnchanged(prevDoc, currDoc)) return false;

  const updatedRefs = extractUpdatedObjectRefs(bytes.subarray(prevEnd, currEnd));
  if (updatedRefs.length === 0) return false;

  const allowedRefs = new Set<string>();
  const rootRef = currDoc.context.trailerInfo.Root;
  if (rootRef) allowedRefs.add(rootRef.toString());

  for (const key of ALLOWED_CATALOG_KEYS) {
    if (key === "AcroForm") continue;
    collectReachableFrom(currDoc, currDoc.catalog.get(PDFName.of(key)), allowedRefs);
  }
  for (const refKey of collectSigRelatedRefs(currDoc)) {
    allowedRefs.add(refKey);
  }

  for (const ref of updatedRefs) {
    const key = ref.toString();
    if (allowedRefs.has(key)) continue;
    const obj = currDoc.context.lookup(ref);
    if (obj instanceof PDFRawStream) {
      const t = obj.dict.get(PDFName.of("Type"));
      if (t === PDFName.of("XRef") || t === PDFName.of("ObjStm")) continue;
    }
    if (obj instanceof PDFDict) {
      const t = obj.get(PDFName.of("Type"));
      if (t === PDFName.of("DSS") || t === PDFName.of("Sig")) continue;
      if (obj.get(PDFName.of("FT")) === PDFName.of("Sig")) continue;
    }
    return false;
  }

  return true;
}

/**
 * Inspects signature fields' `/ByteRange` entries and classifies any later incremental
 * revisions as countersignatures, validation-data updates (`/DSS`/`/VRI`/`/Perms`),
 * or actual post-signing content changes. Does NOT validate certificates.
 */
export async function findSignatures(
  doc: PDFDocument,
  bytes: Uint8Array,
  revisions: RevisionInfo[] = [],
  password?: string
): Promise<SignatureInfo[]> {
  const rawSigs: Array<{
    fieldName?: string;
    signerName?: string;
    signedAt?: string;
    signedByteLength: number;
  }> = [];

  const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!acro) return [];

  const seen = new Set<string>();
  const stack: PDFDict[] = [];
  const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return [];

  for (let i = 0; i < fields.size(); i++) {
    const raw = fields.get(i);
    const key = raw.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    const d = doc.context.lookupMaybe(raw, PDFDict);
    if (d) stack.push(d);
  }

  while (stack.length > 0) {
    const field = stack.pop()!;
    const kids = field.lookupMaybe(PDFName.of("Kids"), PDFArray);
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const raw = kids.get(i);
        const key = raw.toString();
        if (seen.has(key)) continue;
        seen.add(key);
        const child = doc.context.lookupMaybe(raw, PDFDict);
        if (child) stack.push(child);
      }
    }

    const ft = field.get(PDFName.of("FT"));
    if (ft !== PDFName.of("Sig")) continue;
    const v = field.lookupMaybe(PDFName.of("V"), PDFDict);
    if (!v) continue;

    const br = v.lookupMaybe(PDFName.of("ByteRange"), PDFArray);
    if (!br || br.size() < 4) continue;
    const cObj = br.get(2);
    const dObj = br.get(3);
    const c = cObj instanceof PDFNumber ? cObj.asNumber() : NaN;
    const d = dObj instanceof PDFNumber ? dObj.asNumber() : NaN;
    if (!Number.isFinite(c) || !Number.isFinite(d)) continue;

    rawSigs.push({
      fieldName: decodePdfText(field.get(PDFName.of("T"))),
      signerName: decodePdfText(v.get(PDFName.of("Name"))),
      signedAt: extractModDateFromRaw(decodePdfText(v.get(PDFName.of("M")))),
      signedByteLength: c + d,
    });
  }

  const out: SignatureInfo[] = [];
  for (const sig of rawSigs) {
    const postSignEvents: PostSignEvent[] = [];
    const hasTrailing =
      sig.signedByteLength > 0 &&
      sig.signedByteLength < bytes.byteLength &&
      isMeaningfulTrailingBytes(bytes.subarray(sig.signedByteLength));

    if (hasTrailing) {
      const laterRevs = revisions.filter((r) => r.byteLength > sig.signedByteLength + 2);
      if (laterRevs.length === 0) {
        postSignEvents.push({ kind: "content-changed", byteLength: bytes.byteLength });
      } else {
        let prevEnd = sig.signedByteLength;
        for (const rev of laterRevs) {
          const matchingSig = rawSigs.find(
            (other) =>
              other !== sig &&
              other.signedByteLength > sig.signedByteLength &&
              Math.abs(other.signedByteLength - rev.byteLength) <= 2
          );
          if (matchingSig) {
            postSignEvents.push({
              kind: "countersigned",
              signerName: matchingSig.signerName,
              byteLength: rev.byteLength,
            });
          } else if (
            await isValidationDataOnlyRevision(bytes, prevEnd, rev.byteLength, password)
          ) {
            postSignEvents.push({
              kind: "validation-data",
              byteLength: rev.byteLength,
            });
          } else {
            postSignEvents.push({
              kind: "content-changed",
              byteLength: rev.byteLength,
            });
          }
          prevEnd = rev.byteLength;
        }
      }
    }

    const changedAfterSigning = postSignEvents.some((e) => e.kind === "content-changed");
    out.push({
      ...sig,
      changedAfterSigning,
      postSignEvents: postSignEvents.length > 0 ? postSignEvents : undefined,
    });
  }

  return out;
}
