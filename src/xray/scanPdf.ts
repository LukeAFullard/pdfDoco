import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
} from "@cantoo/pdf-lib";
import { findRevisions, findSignatures, recoverMissingTrailerRefs } from "./revisions";
import { runDetectors } from "./detectors";
import type { XRayReport } from "./types";

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return "";
  }
}

/**
 * Pure PDF Privacy X-Ray scanner. Runs with `{ updateMetadata: false }` so source
 * Creator/Producer/ModDate are NEVER mutated during inspection.
 */
export async function scanPdf(
  sourceId: string,
  bytes: Uint8Array,
  opts?: { password?: string }
): Promise<XRayReport> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      password: opts?.password ?? "",
      updateMetadata: false,
    });
  } catch {
    return {
      sourceId,
      pageCount: 0,
      info: {},
      isTagged: false,
      revisions: [],
      signatures: [],
      findings: [],
      imageStats: { gpsImages: 0, cameraImages: 0, metaImages: 0 },
      commentsCount: 0,
      markAuthorsCount: 0,
      attachmentsCount: 0,
      hasJavascript: false,
      unreadable: true,
      unreadableReason: "Can't inspect this file: it's encrypted.",
    };
  }
  recoverMissingTrailerRefs(doc, bytes);

  const info: Record<string, string> = {};
  const infoDict = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
  if (infoDict) {
    for (const [k, v] of infoDict.entries()) {
      const key = k.decodeText();
      const resolved = doc.context.lookup(v);
      if (resolved instanceof PDFString || resolved instanceof PDFHexString) {
        const val = resolved.decodeText().trim();
        if (val) info[key] = val;
      }
    }
  }

  let xmp: string | undefined;
  const metaStream = doc.catalog.lookup(PDFName.of("Metadata"));
  if (metaStream instanceof PDFRawStream) {
    xmp = decodeUtf8(metaStream.contents);
  }

  const langObj = doc.catalog.get(PDFName.of("Lang"));
  const lang =
    langObj instanceof PDFString || langObj instanceof PDFHexString
      ? langObj.decodeText().trim() || undefined
      : undefined;

  const vp = doc.catalog.lookupMaybe(PDFName.of("ViewerPreferences"), PDFDict);
  const displayDocTitle = vp?.get(PDFName.of("DisplayDocTitle"))?.toString() === "true";

  const markInfo = doc.catalog.lookupMaybe(PDFName.of("MarkInfo"), PDFDict);
  const isTagged = markInfo?.get(PDFName.of("Marked"))?.toString() === "true";

  const revisions = await findRevisions(bytes, opts?.password);
  const signatures = await findSignatures(doc, bytes, revisions, opts?.password);
  const detected = runDetectors({
    sourceId,
    doc,
    info,
    xmp,
    lang,
    displayDocTitle,
    isTagged,
    revisions,
    signatures,
  });

  const severityOrder = { high: 0, medium: 1, info: 2 };
  const sorted = [...detected.findings].sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );

  return {
    sourceId,
    pageCount: doc.getPageCount(),
    info,
    lang,
    displayDocTitle,
    isTagged,
    xmp,
    revisions,
    signatures,
    findings: sorted,
    imageStats: detected.imageStats,
    commentsCount: detected.commentsCount,
    markAuthorsCount: detected.markAuthorsCount,
    attachmentsCount: detected.attachmentsCount,
    hasJavascript: detected.hasJavascript,
  };
}
