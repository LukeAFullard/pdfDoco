import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from "@cantoo/pdf-lib";

/**
 * Visits every object reachable from the trailer (/Root, /Info).
 * Iterative so deep page or structure trees never overflow the call stack.
 */
export function collectReachableRefs(doc: PDFDocument): Set<string> {
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const t = doc.context.trailerInfo;
  for (const r of [t.Root, t.Info]) {
    if (r) stack.push(r);
  }
  while (stack.length > 0) {
    const obj = stack.pop()!;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (seen.has(key)) continue;
      seen.add(key);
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
  return seen;
}

/** Deletes all indirect objects no longer reachable from /Root or /Info. */
export function sweepUnreachableObjects(doc: PDFDocument): number {
  const reachable = collectReachableRefs(doc);
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) {
      doc.context.delete(ref);
      removed++;
    }
  }
  return removed;
}

/**
 * Writes a fresh random 16-byte trailer `/ID` pair `[id, id]`.
 * Never copies a source PDF's `/ID`, because matching IDs link copies of the same document.
 */
export function writeFreshTrailerId(doc: PDFDocument): void {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
  const idObj = PDFHexString.of(hex);
  doc.context.trailerInfo.ID = doc.context.obj([idObj, idObj]);
}
