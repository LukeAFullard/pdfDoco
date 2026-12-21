import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFString,
  type PDFDocument,
} from "@cantoo/pdf-lib";
import { collectReachableRefs } from "./pdfObjectWalk";

/** Temporary private marker key stamped on source OCG dicts before `copyPages()`. */
export const OC_MARKER_KEY = PDFName.of("PDFDocoOC");

/**
 * Tags each indirect `/Type /OCG` dict in a throwaway loaded source document with its
 * object identity and effective default visibility (`OFF` or `ON`) derived from
 * `/OCProperties /D` (`/BaseState`, `/OFF`, `/ON`).
 *
 * Call this right before `outDoc.copyPages(srcDoc, indices)`. `preserveOcProperties()`
 * reads and removes all markers from the output document.
 */
export function tagSourceOcgs(srcDoc: PDFDocument, sourceId: string): void {
  const ocProps = srcDoc.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  if (!ocProps) return;

  const defaultCfg = ocProps.lookupMaybe(PDFName.of("D"), PDFDict);
  const baseStateName = defaultCfg?.get(PDFName.of("BaseState"));
  const baseState: "OFF" | "ON" = baseStateName === PDFName.of("OFF") ? "OFF" : "ON";

  const offKeys = new Set<string>();
  const onKeys = new Set<string>();
  const allRefs = new Map<string, PDFRef>();

  const recordRef = (raw: unknown, targetSet?: Set<string>) => {
    if (!(raw instanceof PDFRef)) return;
    const key = raw.toString();
    allRefs.set(key, raw);
    targetSet?.add(key);
  };

  const ocgsArr = ocProps.lookupMaybe(PDFName.of("OCGs"), PDFArray);
  if (ocgsArr) {
    for (let i = 0; i < ocgsArr.size(); i++) {
      recordRef(ocgsArr.get(i));
    }
  }
  const offArr = defaultCfg?.lookupMaybe(PDFName.of("OFF"), PDFArray);
  if (offArr) {
    for (let i = 0; i < offArr.size(); i++) {
      recordRef(offArr.get(i), offKeys);
    }
  }
  const onArr = defaultCfg?.lookupMaybe(PDFName.of("ON"), PDFArray);
  if (onArr) {
    for (let i = 0; i < onArr.size(); i++) {
      recordRef(onArr.get(i), onKeys);
    }
  }

  // Also catch any indirect /Type /OCG dict that might be referenced in content without
  // being listed in /OCProperties /OCGs (unlikely in valid PDFs, cheap to guard).
  for (const [ref, obj] of srcDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of("Type")) === PDFName.of("OCG")) {
      const key = ref.toString();
      if (!allRefs.has(key)) {
        allRefs.set(key, ref);
      }
    }
  }

  for (const [key, ref] of allRefs.entries()) {
    const dict = srcDoc.context.lookupMaybe(ref, PDFDict);
    if (!dict || dict.get(PDFName.of("Type")) !== PDFName.of("OCG")) continue;
    const state: "OFF" | "ON" = offKeys.has(key)
      ? "OFF"
      : onKeys.has(key)
        ? "ON"
        : baseState;
    dict.set(OC_MARKER_KEY, PDFString.of(`${sourceId}:${ref.objectNumber}:${state}`));
  }
}

function readMarkerState(dict: PDFDict): "OFF" | "ON" | undefined {
  const marker = dict.get(OC_MARKER_KEY);
  if (!(marker instanceof PDFString || marker instanceof PDFHexString)) return undefined;
  const text = marker.decodeText();
  if (text.endsWith(":OFF")) return "OFF";
  if (text.endsWith(":ON")) return "ON";
  return undefined;
}

/**
 * Rebuilds `/OCProperties` in `outDoc` from all reachable `/Type /OCG` dicts (pages,
 * Form XObject `/Properties`, `/OC` on XObjects/annotations, and `/OCMD /OCGs`), using
 * object-identity markers stamped by `tagSourceOcgs()` instead of layer names.
 *
 * Always strips `OC_MARKER_KEY` from every indirect dict in `outDoc` (including
 * unreachable objects) so no internal marker ever leaks into the saved PDF.
 */
export function preserveOcProperties(outDoc: PDFDocument): void {
  const reachable = collectReachableRefs(outDoc);
  const ocgRefs: PDFRef[] = [];
  const offRefs: PDFRef[] = [];
  const onRefs: PDFRef[] = [];

  for (const [ref, obj] of outDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const state = readMarkerState(obj);
    if (obj.has(OC_MARKER_KEY)) {
      obj.delete(OC_MARKER_KEY);
    }

    if (!reachable.has(ref.toString())) continue;
    if (obj.get(PDFName.of("Type")) !== PDFName.of("OCG")) continue;

    ocgRefs.push(ref);
    if (state === "OFF") {
      offRefs.push(ref);
    } else if (state === "ON") {
      onRefs.push(ref);
    }
  }

  if (ocgRefs.length === 0) return;

  const dDict = outDoc.context.obj({
    BaseState: PDFName.of("ON"),
  });
  if (offRefs.length > 0) dDict.set(PDFName.of("OFF"), outDoc.context.obj(offRefs));
  if (onRefs.length > 0) dDict.set(PDFName.of("ON"), outDoc.context.obj(onRefs));

  outDoc.catalog.set(
    PDFName.of("OCProperties"),
    outDoc.context.obj({
      OCGs: outDoc.context.obj(ocgRefs),
      D: dDict,
    })
  );
}
