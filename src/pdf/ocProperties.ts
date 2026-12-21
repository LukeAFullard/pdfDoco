import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFString,
  type PDFDocument,
} from "@cantoo/pdf-lib";

function decodeOcgName(dict: PDFDict): string {
  const n = dict.get(PDFName.of("Name"));
  if (n instanceof PDFString || n instanceof PDFHexString) return n.decodeText();
  return "";
}

/**
 * Copies surviving `/OCProperties` from source catalogs into `outDoc` so layers that
 * were OFF by default in a source PDF stay hidden after `copyPages()` (Checkpoint #4).
 */
export function preserveOcProperties(
  outDoc: PDFDocument,
  loadedPdfs: Map<string, PDFDocument>,
  activeSourceIds: Iterable<string>
): void {
  const offNames = new Set<string>();
  const onNames = new Set<string>();

  for (const sourceId of activeSourceIds) {
    const srcDoc = loadedPdfs.get(sourceId);
    const ocProps = srcDoc?.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
    if (!srcDoc || !ocProps) continue;
    const defaultCfg = ocProps.lookupMaybe(PDFName.of("D"), PDFDict);
    if (!defaultCfg) continue;

    const offArr = defaultCfg.lookupMaybe(PDFName.of("OFF"), PDFArray);
    if (offArr) {
      for (let i = 0; i < offArr.size(); i++) {
        const ocg = srcDoc.context.lookupMaybe(offArr.get(i), PDFDict);
        if (ocg) {
          const name = decodeOcgName(ocg);
          if (name) offNames.add(name);
        }
      }
    }
    const onArr = defaultCfg.lookupMaybe(PDFName.of("ON"), PDFArray);
    if (onArr) {
      for (let i = 0; i < onArr.size(); i++) {
        const ocg = srcDoc.context.lookupMaybe(onArr.get(i), PDFDict);
        if (ocg) {
          const name = decodeOcgName(ocg);
          if (name) onNames.add(name);
        }
      }
    }
  }

  // Collect all OCG indirect refs actually referenced by surviving pages
  const ocgRefs: PDFRef[] = [];
  const offRefs: PDFRef[] = [];
  const onRefs: PDFRef[] = [];
  const seen = new Set<string>();

  for (const page of outDoc.getPages()) {
    const res = page.node.lookupMaybe(PDFName.of("Resources"), PDFDict);
    const props = res?.lookupMaybe(PDFName.of("Properties"), PDFDict);
    if (!props) continue;

    for (const [, raw] of props.entries()) {
      if (!(raw instanceof PDFRef)) continue;
      const key = raw.toString();
      if (seen.has(key)) continue;
      const dict = outDoc.context.lookupMaybe(raw, PDFDict);
      if (!dict) continue;
      const type = dict.get(PDFName.of("Type"));
      if (type !== PDFName.of("OCG")) continue;

      seen.add(key);
      ocgRefs.push(raw);
      const name = decodeOcgName(dict);
      if (name && offNames.has(name)) {
        offRefs.push(raw);
      } else if (name && onNames.has(name)) {
        onRefs.push(raw);
      }
    }
  }

  if (ocgRefs.length === 0) return;

  const dDict = outDoc.context.obj({});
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
