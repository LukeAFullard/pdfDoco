import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
} from "@cantoo/pdf-lib";
import type { RevisionInfo, SignatureInfo } from "./types";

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
  // A linearized PDF's first-page section ends right before the main body xref/trailer.
  // Check the first 1 KB for /Linearized and ensure /L matches total file length (roughly).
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
 * Finds valid incremental save revisions inside `bytes` without LiteParse.
 * Skips first-page sections of 2-%%EOF linearized PDFs (Checkpoint #4).
 */
export async function findRevisions(bytes: Uint8Array): Promise<RevisionInfo[]> {
  const eofEnds = findAllEofEnds(bytes);
  if (eofEnds.length === 0) return [];

  const candidates: number[] = [];
  for (let i = 0; i < eofEnds.length; i++) {
    const end = eofEnds[i];
    const sx = readStartXrefBefore(bytes, end);
    if (sx === null || sx <= 0 || sx >= end) continue;
    // Skip first-page section of a linearized PDF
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
        ignoreEncryption: true,
        updateMetadata: false,
      });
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

/**
 * Inspects signature fields' `/ByteRange` entries to detect whether meaningful bytes
 * were appended after signing ("Changed after signing"). Does NOT validate certificates.
 */
export function findSignatures(doc: PDFDocument, bytes: Uint8Array): SignatureInfo[] {
  const out: SignatureInfo[] = [];
  const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!acro) return out;

  const seen = new Set<string>();
  const stack: PDFDict[] = [];
  const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return out;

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

    const signedByteLength = c + d;
    const changedAfterSigning =
      signedByteLength > 0 &&
      signedByteLength < bytes.byteLength &&
      isMeaningfulTrailingBytes(bytes.subarray(signedByteLength));

    out.push({
      fieldName: decodePdfText(field.get(PDFName.of("T"))),
      signerName: decodePdfText(v.get(PDFName.of("Name"))),
      signedAt: extractModDateFromRaw(decodePdfText(v.get(PDFName.of("M")))),
      signedByteLength,
      changedAfterSigning,
    });
  }

  return out;
}
