import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
} from "@cantoo/pdf-lib";
import { parseJpegMetadata } from "./jpegSegments";
import { parseXmpPacket } from "./xmpParser";
import { formatPdfDate } from "../pdf/pdfDate";
import { MARKUP_META_KEYS, hasBadActionInChain } from "./cleanPdf";
import type { RevisionInfo, SignatureInfo, XRayFinding, XRayImageStats } from "./types";

const MAX_EVIDENCE = 200;
const PATH_LEAK_RE =
  /([A-Z]:\\Users\\[^\\/:*?"<>|\s]+|\/Users\/[^/\s]+|\/home\/[^/\s]+|Microsoft Word - .+\.docx?)/i;
const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "mc_eid",
  "msclkid",
]);

function trunc(s: string): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > MAX_EVIDENCE ? `${clean.slice(0, MAX_EVIDENCE - 1)}…` : clean;
}

function decodePdfStr(obj: unknown): string | undefined {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    const t = obj.decodeText().trim();
    return t || undefined;
  }
  return undefined;
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function estimateDictByteSize(doc: PDFDocument, obj: unknown, seen = new Set<string>()): number {
  if (obj instanceof PDFRef) {
    const key = obj.toString();
    if (seen.has(key)) return 0;
    seen.add(key);
    return estimateDictByteSize(doc, doc.context.lookup(obj), seen);
  }
  if (obj instanceof PDFRawStream) {
    return obj.contents.byteLength + estimateDictByteSize(doc, obj.dict, seen);
  }
  if (obj instanceof PDFDict) {
    let total = 0;
    for (const [, v] of obj.entries()) total += estimateDictByteSize(doc, v, seen);
    return total;
  }
  if (obj instanceof PDFArray) {
    let total = 0;
    for (let i = 0; i < obj.size(); i++) total += estimateDictByteSize(doc, obj.get(i), seen);
    return total;
  }
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return obj.decodeText().length;
  }
  return 0;
}

export interface DetectorResult {
  findings: XRayFinding[];
  imageStats: XRayImageStats;
  commentsCount: number;
  markAuthorsCount: number;
  attachmentsCount: number;
  hasJavascript: boolean;
}

export function runDetectors(params: {
  sourceId: string;
  doc: PDFDocument;
  info: Record<string, string>;
  xmp?: string;
  lang?: string;
  displayDocTitle?: boolean;
  isTagged: boolean;
  revisions: RevisionInfo[];
  signatures: SignatureInfo[];
}): DetectorResult {
  const { sourceId, doc, info, xmp, lang, displayDocTitle, isTagged, revisions, signatures } =
    params;
  const findings: XRayFinding[] = [];
  const parsedXmp = parseXmpPacket(xmp);

  // 1. Author / company / software names
  const identityEvidence: string[] = [];
  for (const key of ["Author", "Creator", "Producer"]) {
    if (info[key]) identityEvidence.push(`${key}: "${trunc(info[key])}"`);
  }
  if (parsedXmp) {
    for (const c of parsedXmp.creators) identityEvidence.push(`XMP dc:creator: "${c}"`);
    if (parsedXmp.producer) identityEvidence.push(`XMP pdf:Producer: "${parsedXmp.producer}"`);
    if (parsedXmp.creatorTool) {
      identityEvidence.push(`XMP xmp:CreatorTool: "${parsedXmp.creatorTool}"`);
    }
    if (parsedXmp.authorsPosition) {
      identityEvidence.push(`XMP AuthorsPosition: "${parsedXmp.authorsPosition}"`);
    }
    if (parsedXmp.rightsOwner) {
      identityEvidence.push(`XMP RightsOwner: "${parsedXmp.rightsOwner}"`);
    }
  }
  if (identityEvidence.length > 0) {
    findings.push({
      id: "info.identity",
      category: "identity",
      severity: "medium",
      title: "Author or software names are stored in the file",
      evidence: [...new Set(identityEvidence)].slice(0, 8),
      cleanKey: "docInfo",
      fix: "edit",
    });
  }

  // 2. File path or username leaked in Title / Subject / XMP
  const pathEvidence: string[] = [];
  for (const [k, v] of Object.entries(info)) {
    if (PATH_LEAK_RE.test(v)) pathEvidence.push(`${k}: "${trunc(v)}"`);
  }
  if (parsedXmp?.title && PATH_LEAK_RE.test(parsedXmp.title)) {
    pathEvidence.push(`XMP Title: "${parsedXmp.title}"`);
  }
  if (parsedXmp?.description && PATH_LEAK_RE.test(parsedXmp.description)) {
    pathEvidence.push(`XMP Description: "${parsedXmp.description}"`);
  }
  if (pathEvidence.length > 0) {
    findings.push({
      id: "info.pathLeak",
      category: "identity",
      severity: "high",
      title: "A local file path or username is visible in metadata",
      evidence: pathEvidence.slice(0, 5),
      cleanKey: "docInfo",
      fix: "edit",
    });
  }

  // 3. Dates & timezone
  const dateEvidence: string[] = [];
  if (info.CreationDate) dateEvidence.push(`Created: ${trunc(formatPdfDate(info.CreationDate))}`);
  if (info.ModDate) dateEvidence.push(`Modified: ${trunc(formatPdfDate(info.ModDate))}`);
  if (parsedXmp?.createDate) dateEvidence.push(`XMP Created: ${parsedXmp.createDate}`);
  if (parsedXmp?.modifyDate) dateEvidence.push(`XMP Modified: ${parsedXmp.modifyDate}`);
  if (dateEvidence.length > 0) {
    findings.push({
      id: "info.dates",
      category: "time",
      severity: "info",
      title: "Creation and modification timestamps are recorded",
      evidence: dateEvidence,
      cleanKey: "docInfo",
    });
  }

  // 4. XMP edit history / DerivedFrom / IDs
  if (
    parsedXmp &&
    (parsedXmp.history.length > 0 ||
      parsedXmp.derivedFrom ||
      parsedXmp.documentId ||
      parsedXmp.instanceId)
  ) {
    const ev: string[] = [];
    if (parsedXmp.history.length > 0) {
      ev.push(...parsedXmp.history.slice(0, 5));
    }
    if (parsedXmp.derivedFrom) ev.push(`DerivedFrom: ${trunc(parsedXmp.derivedFrom)}`);
    if (parsedXmp.documentId) ev.push(`DocumentID: ${trunc(parsedXmp.documentId)}`);
    if (parsedXmp.instanceId) ev.push(`InstanceID: ${trunc(parsedXmp.instanceId)}`);
    findings.push({
      id: "xmp.history",
      category: "history",
      severity: "medium",
      title: "XMP metadata contains editing history or document IDs",
      evidence: ev,
      cleanKey: "xmp",
    });
  } else if (xmp) {
    findings.push({
      id: "xmp.present",
      category: "hidden",
      severity: "info",
      title: "XMP metadata packet is embedded",
      evidence: ["XMP metadata is not kept in exports."],
      cleanKey: "xmp",
    });
  }

  // 5–7. Images: GPS, camera/serial, image XMP/IPTC
  const imageStats: XRayImageStats = { gpsImages: 0, cameraImages: 0, metaImages: 0 };
  const gpsEvidence: string[] = [];
  const gpsPages: Array<{ sourceId: string; sourcePageIndex: number }> = [];
  const camEvidence: string[] = [];
  const imgMetaEvidence: string[] = [];

  const pages = doc.getPages();
  const seenImgRefs = new Set<string>();
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const res = pages[pIdx].node.lookupMaybe(PDFName.of("Resources"), PDFDict);
    const xobjs = res?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (!xobjs) continue;
    let photoNum = 0;
    for (const [, rawRef] of xobjs.entries()) {
      if (!(rawRef instanceof PDFRef)) continue;
      const obj = doc.context.lookup(rawRef);
      if (!(obj instanceof PDFRawStream)) continue;
      if (obj.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
      photoNum++;
      const refKey = rawRef.toString();
      if (seenImgRefs.has(refKey)) continue;
      seenImgRefs.add(refKey);

      const hasImgXmpStream = obj.dict.has(PDFName.of("Metadata"));
      if (hasImgXmpStream) {
        imageStats.metaImages++;
        imgMetaEvidence.push(`Page ${pIdx + 1}, image ${photoNum}: embedded /Metadata stream`);
      }

      if (obj.dict.get(PDFName.of("Filter")) === PDFName.of("DCTDecode")) {
        const meta = parseJpegMetadata(obj.contents);
        if (meta.gps) {
          imageStats.gpsImages++;
          gpsEvidence.push(
            `Page ${pIdx + 1}, photo ${photoNum}: ${meta.gps.lat.toFixed(3)}, ${meta.gps.lon.toFixed(3)}`
          );
          gpsPages.push({ sourceId, sourcePageIndex: pIdx });
        }
        const camParts = [meta.make, meta.model].filter(Boolean).join(" ");
        const serialParts = [
          meta.bodySerial ? `serial ${meta.bodySerial}` : "",
          meta.lensSerial ? `lens ${meta.lensSerial}` : "",
        ].filter(Boolean);
        if (camParts || serialParts.length > 0) {
          imageStats.cameraImages++;
          camEvidence.push(
            `Page ${pIdx + 1}, photo ${photoNum}: ${[camParts, ...serialParts].filter(Boolean).join(" · ")}`
          );
        }
        if (meta.hasIptc || meta.hasXmp || meta.hasComment) {
          if (!hasImgXmpStream) imageStats.metaImages++;
          const flags = [
            meta.hasIptc ? "IPTC/Photoshop" : "",
            meta.hasXmp ? "XMP" : "",
            meta.hasComment ? "JPEG comment" : "",
          ].filter(Boolean);
          imgMetaEvidence.push(`Page ${pIdx + 1}, photo ${photoNum}: ${flags.join(", ")}`);
        }
      }
    }
  }

  if (gpsEvidence.length > 0) {
    findings.push({
      id: "image.gps",
      category: "location",
      severity: "high",
      title: `GPS location found in ${gpsEvidence.length} ${gpsEvidence.length === 1 ? "photo" : "photos"}`,
      evidence: gpsEvidence.slice(0, 6),
      sourcePages: gpsPages,
      cleanKey: "imageMetadata",
    });
  }
  if (camEvidence.length > 0) {
    findings.push({
      id: "image.camera",
      category: "identity",
      severity: "medium",
      title: "Camera model or serial number found in photos",
      evidence: camEvidence.slice(0, 6),
      cleanKey: "imageMetadata",
    });
  }
  if (imgMetaEvidence.length > 0) {
    findings.push({
      id: "image.metadata",
      category: "hidden",
      severity: "medium",
      title: "Embedded photo XMP, IPTC, or comment data found",
      evidence: imgMetaEvidence.slice(0, 6),
      cleanKey: "imageMetadata",
    });
  }

  // 8–9. Comments, reviewer names, attachments & tracking links
  let commentsCount = 0;
  let markAuthorsCount = 0;
  const commentEvidence: string[] = [];
  const commentPages: Array<{ sourceId: string; sourcePageIndex: number }> = [];
  let attachmentsCount = 0;
  const attachEvidence: string[] = [];
  const trackingEvidence: string[] = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const annots = pages[pIdx].node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const d = doc.context.lookupMaybe(annots.get(i), PDFDict);
      if (!d) continue;
      const subtype = d.get(PDFName.of("Subtype"));
      if (subtype === PDFName.of("FileAttachment")) {
        attachmentsCount++;
        const fs = d.lookupMaybe(PDFName.of("FS"), PDFDict);
        const name =
          decodePdfStr(fs?.get(PDFName.of("UF"))) ??
          decodePdfStr(fs?.get(PDFName.of("F"))) ??
          "Embedded file";
        attachEvidence.push(`Page ${pIdx + 1}: ${trunc(name)}`);
        continue;
      }
      if (subtype === PDFName.of("Link")) {
        const action = d.lookupMaybe(PDFName.of("A"), PDFDict);
        const uri = decodePdfStr(action?.get(PDFName.of("URI")));
        if (uri) {
          if (uri.toLowerCase().startsWith("mailto:")) {
            trackingEvidence.push(`Page ${pIdx + 1}: ${trunc(uri)}`);
          } else {
            try {
              const u = new URL(uri);
              const found = [...u.searchParams.keys()].filter((k) =>
                TRACKING_PARAMS.has(k.toLowerCase())
              );
              if (found.length > 0) {
                trackingEvidence.push(`Page ${pIdx + 1}: ${found.join(", ")} in ${trunc(u.hostname)}`);
              }
            } catch {
              // ignore malformed URI
            }
          }
        }
        continue;
      }
      if (subtype === PDFName.of("Widget")) continue;

      const isCommentNote =
        subtype === PDFName.of("Text") ||
        subtype === PDFName.of("Popup") ||
        d.has(PDFName.of("IRT"));
      if (isCommentNote) {
        commentsCount++;
        const author = decodePdfStr(d.get(PDFName.of("T")));
        const content = decodePdfStr(d.get(PDFName.of("Contents")));
        if (author || content) {
          commentEvidence.push(
            `Page ${pIdx + 1}${author ? ` (${author})` : ""}: ${trunc(content ?? "note")}`
          );
        }
        if (!commentPages.some((p) => p.sourcePageIndex === pIdx)) {
          commentPages.push({ sourceId, sourcePageIndex: pIdx });
        }
      } else {
        const hasMarkupMeta = MARKUP_META_KEYS.some((k) => d.has(PDFName.of(k)));
        if (hasMarkupMeta) {
          markAuthorsCount++;
          const author = decodePdfStr(d.get(PDFName.of("T")));
          const content = decodePdfStr(d.get(PDFName.of("Contents")));
          const stName = subtype instanceof PDFName ? subtype.decodeText() : "Mark";
          commentEvidence.push(
            `Page ${pIdx + 1} ${stName}${author ? ` (${author})` : ""}${content ? `: ${trunc(content)}` : " metadata"}`
          );
          if (!commentPages.some((p) => p.sourcePageIndex === pIdx)) {
            commentPages.push({ sourceId, sourcePageIndex: pIdx });
          }
        }
      }
    }
  }

  // Catalog /Names /EmbeddedFiles
  const namesDict = doc.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
  const embeddedFiles = namesDict?.lookupMaybe(PDFName.of("EmbeddedFiles"), PDFDict);
  if (embeddedFiles) {
    const namesArr = embeddedFiles.lookupMaybe(PDFName.of("Names"), PDFArray);
    if (namesArr) {
      for (let i = 0; i < namesArr.size(); i += 2) {
        attachmentsCount++;
        const label = decodePdfStr(namesArr.get(i)) ?? "Embedded file";
        attachEvidence.push(`Catalog attachment: ${trunc(label)}`);
      }
    } else {
      attachmentsCount++;
      attachEvidence.push("Catalog /EmbeddedFiles tree present");
    }
  }

  if (commentsCount > 0 || markAuthorsCount > 0) {
    const parts: string[] = [];
    if (commentsCount > 0) {
      parts.push(`${commentsCount} ${commentsCount === 1 ? "comment or note" : "comments & notes"}`);
    }
    if (markAuthorsCount > 0) {
      parts.push(
        `${markAuthorsCount} ${markAuthorsCount === 1 ? "mark with author/note metadata" : "marks with author/note metadata"}`
      );
    }
    findings.push({
      id: "annots.comments",
      category: "identity",
      severity: "medium",
      title: parts.join(" and "),
      evidence: commentEvidence.slice(0, 6),
      sourcePages: commentPages,
      cleanKey: "comments",
    });
  }

  if (attachmentsCount > 0) {
    findings.push({
      id: "files.attachments",
      category: "hidden",
      severity: "high",
      title: `${attachmentsCount} embedded ${attachmentsCount === 1 ? "attachment" : "attachments"} found`,
      evidence: attachEvidence.slice(0, 6),
      cleanKey: "attachments",
    });
  }

  // 10. JavaScript / Launch / chained / javascript: URI actions
  const jsEvidence: string[] = [];
  if (namesDict?.has(PDFName.of("JavaScript"))) {
    jsEvidence.push("Document /Names /JavaScript");
  }
  const openActionRaw = doc.catalog.get(PDFName.of("OpenAction"));
  const openHit = hasBadActionInChain(doc, openActionRaw);
  if (openHit) {
    jsEvidence.push(`Document /OpenAction (${openHit})`);
  }
  if (doc.catalog.has(PDFName.of("AA"))) jsEvidence.push("Catalog /AA additional actions");

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream ? obj.dict : undefined;
    if (!dict) continue;
    const actionRaw = dict.get(PDFName.of("A"));
    const hit = hasBadActionInChain(doc, actionRaw);
    if (hit) {
      jsEvidence.push(hit === "URI" ? "Action javascript: URI" : `Action /S /${hit}`);
    }
    if (dict.has(PDFName.of("AA")) && jsEvidence.length < 8) {
      jsEvidence.push("Object /AA additional action");
    }
  }
  const hasJavascript = jsEvidence.length > 0;
  if (hasJavascript) {
    findings.push({
      id: "doc.javascript",
      category: "hidden",
      severity: "medium",
      title: "Embedded JavaScript or launch actions found",
      evidence: [...new Set(jsEvidence)].slice(0, 6),
      cleanKey: "javascript",
    });
  }

  // 11. /PieceInfo (hidden app-private data)
  let pieceBytes = 0;
  let pieceLocations = 0;
  if (doc.catalog.has(PDFName.of("PieceInfo"))) {
    pieceLocations++;
    pieceBytes += estimateDictByteSize(doc, doc.catalog.get(PDFName.of("PieceInfo")));
  }
  for (const p of pages) {
    if (p.node.has(PDFName.of("PieceInfo"))) {
      pieceLocations++;
      pieceBytes += estimateDictByteSize(doc, p.node.get(PDFName.of("PieceInfo")));
    }
  }
  if (pieceLocations > 0) {
    findings.push({
      id: "doc.pieceInfo",
      category: "hidden",
      severity: pieceBytes > 100 * 1024 ? "high" : "info",
      title: `Hidden app-private data (/PieceInfo, ${formatBytes(pieceBytes)})`,
      evidence: [`Found in ${pieceLocations} ${pieceLocations === 1 ? "location" : "locations"}`],
      cleanKey: "pieceInfo",
    });
  }

  // 12. Embedded page thumbnails (/Thumb)
  const thumbPages: Array<{ sourceId: string; sourcePageIndex: number }> = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    if (pages[pIdx].node.has(PDFName.of("Thumb"))) {
      thumbPages.push({ sourceId, sourcePageIndex: pIdx });
    }
  }
  if (thumbPages.length > 0) {
    findings.push({
      id: "pages.thumbnails",
      category: "hidden",
      severity: "medium",
      title: `Embedded page thumbnails on ${thumbPages.length} ${thumbPages.length === 1 ? "page" : "pages"}`,
      evidence: ["Older page previews can survive edits inside /Thumb streams."],
      sourcePages: thumbPages,
      cleanKey: "thumbnails",
    });
  }

  // 13. Filled form data
  const formEvidence: string[] = [];
  const acro = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (acro) {
    const fields = acro.lookupMaybe(PDFName.of("Fields"), PDFArray);
    if (fields) {
      const stack: PDFDict[] = [];
      for (let i = 0; i < fields.size(); i++) {
        const d = doc.context.lookupMaybe(fields.get(i), PDFDict);
        if (d) stack.push(d);
      }
      while (stack.length > 0) {
        const f = stack.pop()!;
        const v = f.get(PDFName.of("V"));
        const name = decodePdfStr(f.get(PDFName.of("T"))) ?? "Field";
        if (v !== undefined) {
          const valStr = decodePdfStr(v) ?? v.toString();
          if (valStr && valStr !== "()" && valStr !== "/Off") {
            formEvidence.push(`${name}: "${trunc(valStr)}"`);
          }
        }
        const kids = f.lookupMaybe(PDFName.of("Kids"), PDFArray);
        if (kids) {
          for (let i = 0; i < kids.size(); i++) {
            const c = doc.context.lookupMaybe(kids.get(i), PDFDict);
            if (c) stack.push(c);
          }
        }
      }
    }
  }
  if (formEvidence.length > 0) {
    findings.push({
      id: "forms.values",
      category: "identity",
      severity: "info",
      title: `${formEvidence.length} filled form ${formEvidence.length === 1 ? "field" : "fields"} found`,
      evidence: formEvidence.slice(0, 6),
      cleanKey: "formValues",
    });
  }

  // 14. Hidden layers (/OCProperties /D /OFF)
  const ocProps = doc.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  const defaultCfg = ocProps?.lookupMaybe(PDFName.of("D"), PDFDict);
  const offArr = defaultCfg?.lookupMaybe(PDFName.of("OFF"), PDFArray);
  if (offArr && offArr.size() > 0) {
    const names: string[] = [];
    for (let i = 0; i < offArr.size(); i++) {
      const ocg = doc.context.lookupMaybe(offArr.get(i), PDFDict);
      const n = decodePdfStr(ocg?.get(PDFName.of("Name")));
      if (n) names.push(trunc(n));
    }
    findings.push({
      id: "doc.hiddenLayers",
      category: "hidden",
      severity: "medium",
      title: `${offArr.size()} hidden ${offArr.size() === 1 ? "layer is" : "layers are"} present`,
      evidence:
        names.length > 0
          ? names.slice(0, 6)
          : ["Hidden optional content groups stay off in pdfDoco exports."],
    });
  }

  // 15. Earlier versions inside file (incremental saves)
  if (revisions.length > 1) {
    findings.push({
      id: "history.revisions",
      category: "history",
      severity: "high",
      title: `Saved ${revisions.length} times — earlier versions are still inside the file`,
      evidence: [
        "Every pdfDoco export rebuilds the file, so earlier versions are never carried over.",
      ],
      fix: "automatic",
    });
  }

  // 16. Changed after signing (high) vs benign countersign / validation-data events (info)
  const alteredSigs = signatures.filter((s) => s.changedAfterSigning);
  if (alteredSigs.length > 0) {
    findings.push({
      id: "history.changedAfterSigning",
      category: "history",
      severity: "high",
      title: "Changed after signing",
      evidence: alteredSigs.map((s) =>
        `Signed${s.signerName ? ` by "${s.signerName}"` : ""}${s.signedAt ? ` on ${s.signedAt}` : ""}; content was added or changed afterwards.`
      ),
    });
  }
  const benignSigEvents: string[] = [];
  for (const s of signatures) {
    for (const ev of s.postSignEvents ?? []) {
      if (ev.kind === "countersigned") {
        benignSigEvents.push(
          ev.signerName ? `Signed again by ${ev.signerName}` : "Signed again by another signer"
        );
      } else if (ev.kind === "validation-data") {
        benignSigEvents.push("Validation data added");
      }
    }
  }
  if (benignSigEvents.length > 0) {
    findings.push({
      id: "history.signatureEvents",
      category: "history",
      severity: "info",
      title: "Signature updates found",
      evidence: [...new Set(benignSigEvents)].slice(0, 6),
    });
  }

  // 17. Tracking links / mailto
  if (trackingEvidence.length > 0) {
    findings.push({
      id: "links.tracking",
      category: "tracking",
      severity: "info",
      title: `${trackingEvidence.length} tracking or email ${trackingEvidence.length === 1 ? "link" : "links"} found`,
      evidence: trackingEvidence.slice(0, 6),
    });
  }

  // 18. Trailer Document /ID
  if (doc.context.trailerInfo.ID) {
    findings.push({
      id: "trailer.id",
      category: "tracking",
      severity: "info",
      title: "Trailer Document ID links copies of this file",
      evidence: ["Exports always get a fresh random Document ID."],
      fix: "automatic",
    });
  }

  // 19. Publishing checks
  const pubEvidence: string[] = [];
  if (!info.Title) pubEvidence.push("Missing document Title");
  if (!lang) pubEvidence.push("Missing document language (/Lang)");
  if (!displayDocTitle) pubEvidence.push("Viewers show file name instead of title");
  if (!isTagged) pubEvidence.push("Untagged PDF — accessibility tags are not kept in exports.");
  if (pubEvidence.length > 0) {
    findings.push({
      id: "publishing.checks",
      category: "publishing",
      severity: "info",
      title: "Publishing & accessibility notes",
      evidence: pubEvidence,
      fix: "edit",
    });
  }

  return {
    findings,
    imageStats,
    commentsCount,
    markAuthorsCount,
    attachmentsCount,
    hasJavascript,
  };
}
