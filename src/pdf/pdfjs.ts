import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
import { parsePdfDateString } from "./pdfDate";
import type { PageViewport } from "pdfjs-dist/types/src/display/page_viewport";
import { normalizeRotation, pdfToSrc, totalRotation, insetsToCropBox } from "./coords";
import type {
  CropInsetsPt,
  FormWidgetInfo,
  InteractiveFormWidget,
  LinkAnnotationInfo,
  OutlineNode,
  PdfBox,
  Rotation,
  SourceDocInfo,
  SourcePageGeom,
  SrcRect,
} from "../state/types";

// Configure worker for Vite bundling (no external CDN URL).
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export type PdfLoadResult =
  | {
      status: "ok";
      doc: PDFDocumentProxy;
      pageCount: number;
      pages: SourcePageGeom[];
      outline: OutlineNode[];
      links: LinkAnnotationInfo[][];
      formWidgets: FormWidgetInfo[][];
      formFields: InteractiveFormWidget[][];
      docInfo?: SourceDocInfo;
      hasForm: boolean;
      signatureCount: number;
      wasEncrypted: boolean;
    }
  | { status: "need-password" }
  | { status: "wrong-password" }
  | { status: "error"; message: string };

const docCache = new Map<string, PDFDocumentProxy>();

export function cachePdfDoc(sourceId: string, doc: PDFDocumentProxy): void {
  const prev = docCache.get(sourceId);
  if (prev && prev !== doc) {
    void prev.cleanup();
    void prev.loadingTask?.destroy();
  }
  docCache.set(sourceId, doc);
}

export function getCachedPdfDoc(sourceId: string): PDFDocumentProxy | undefined {
  return docCache.get(sourceId);
}

export function evictUnusedPdfDocs(activeSourceIds: Set<string>): void {
  for (const [id, doc] of docCache.entries()) {
    if (!activeSourceIds.has(id)) {
      void doc.cleanup();
      void doc.loadingTask?.destroy();
      docCache.delete(id);
    }
  }
}

async function resolveDestPageIndex(
  doc: PDFDocumentProxy,
  dest: unknown
): Promise<number | null> {
  try {
    let resolved = dest;
    if (typeof resolved === "string") {
      resolved = await doc.getDestination(resolved);
    }
    if (Array.isArray(resolved) && resolved.length > 0 && resolved[0] != null) {
      const ref = resolved[0];
      if (typeof ref === "number") return ref;
      return await doc.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
    }
  } catch {
    return null;
  }
  return null;
}

async function convertOutline(
  doc: PDFDocumentProxy,
  items: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>
): Promise<OutlineNode[]> {
  if (!items || items.length === 0) return [];
  const out: OutlineNode[] = [];
  for (const item of items) {
    const sourcePageIndex = item.dest ? await resolveDestPageIndex(doc, item.dest) : null;
    const children = item.items?.length ? await convertOutline(doc, item.items) : [];
    out.push({
      title: item.title || "Untitled",
      sourcePageIndex,
      children,
    });
  }
  return out;
}

/**
 * Loads a PDF in pdf.js, detects password errors cleanly, and extracts page
 * geometry, bookmarks/outlines, internal/external links, form flag, and signature count.
 */
export async function loadPdfMetadata(
  bytes: Uint8Array,
  password?: string
): Promise<PdfLoadResult> {
  let wasEncrypted = Boolean(password);
  const loadingTask = pdfjsLib.getDocument({
    // Pass a copy so pdf.js worker transfer never detaches our canonical SourceFile.bytes buffer.
    data: bytes.slice(),
    password,
    verbosity: 0,
  });

  try {
    const doc = await loadingTask.promise;
    const pages: SourcePageGeom[] = [];
    const links: LinkAnnotationInfo[][] = [];
    const formWidgets: Array<Array<{ rect: SrcRect; value: string }>> = [];
    const formFields: InteractiveFormWidget[][] = [];
    let hasForm = false;
    let signatureCount = 0;

    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      const [x0, y0, x1, y1] = page.view;
      const box: PdfBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      const intrinsicRotation = normalizeRotation(page.rotate);
      pages.push({ box, intrinsicRotation });

      const annots = await page.getAnnotations();
      const pageLinks: LinkAnnotationInfo[] = [];
      const pageWidgets: Array<{ rect: SrcRect; value: string }> = [];
      const pageFields: InteractiveFormWidget[] = [];
      for (const annot of annots) {
        if (annot.subtype === "Widget") {
          hasForm = true;
          if (annot.fieldType === "Sig") {
            signatureCount++;
          }
          if (Array.isArray(annot.rect) && annot.rect.length === 4) {
            const [wx0, wy0, wx1, wy1] = annot.rect as number[];
            const rect = pdfToSrc(
              {
                x: Math.min(wx0, wx1),
                y: Math.min(wy0, wy1),
                width: Math.abs(wx1 - wx0),
                height: Math.abs(wy1 - wy0),
              },
              box
            );
            const rawVal = annot.fieldValue;
            const val = Array.isArray(rawVal)
              ? rawVal.filter((v): v is string => typeof v === "string").join(" ").trim()
              : typeof rawVal === "string"
                ? rawVal.trim()
                : "";
            if (val) {
              pageWidgets.push({ rect, value: val });
            }

            const fieldName =
              typeof annot.fieldName === "string" && annot.fieldName.trim()
                ? annot.fieldName.trim()
                : typeof annot.id === "string"
                  ? annot.id
                  : `field-${i}-${pageFields.length}`;
            const widgetId =
              typeof annot.id === "string" && annot.id ? annot.id : `${fieldName}-${i}-${pageFields.length}`;
            const label =
              typeof annot.alternativeText === "string" && annot.alternativeText.trim()
                ? annot.alternativeText.trim()
                : undefined;
            const readOnly = Boolean(annot.readOnly);

            if (annot.fieldType === "Tx") {
              pageFields.push({
                id: widgetId,
                fieldName,
                label,
                kind: "text",
                rect,
                initialValue: typeof rawVal === "string" ? rawVal : "",
                multiLine: Boolean(annot.multiLine),
                maxLen:
                  typeof annot.maxLen === "number" && annot.maxLen > 0 ? annot.maxLen : undefined,
                readOnly,
              });
            } else if (annot.fieldType === "Btn" && !annot.pushButton) {
              if (annot.checkBox) {
                const onValue =
                  typeof annot.exportValue === "string" && annot.exportValue
                    ? annot.exportValue
                    : "Yes";
                pageFields.push({
                  id: widgetId,
                  fieldName,
                  label,
                  kind: "checkbox",
                  rect,
                  initialValue: Boolean(rawVal && rawVal !== "Off"),
                  onValue,
                  readOnly,
                });
              } else if (annot.radioButton) {
                const onValue =
                  typeof annot.buttonValue === "string" ? annot.buttonValue : "";
                pageFields.push({
                  id: widgetId,
                  fieldName,
                  label,
                  kind: "radio",
                  rect,
                  initialValue:
                    typeof rawVal === "string" && rawVal !== "Off" ? rawVal : "",
                  onValue,
                  readOnly,
                });
              }
            } else if (annot.fieldType === "Ch") {
              const opts = Array.isArray(annot.options)
                ? (annot.options as Array<{ exportValue?: unknown; displayValue?: unknown }>)
                    .map((o) => {
                      const v =
                        typeof o?.exportValue === "string"
                          ? o.exportValue
                          : typeof o?.displayValue === "string"
                            ? o.displayValue
                            : "";
                      const l = typeof o?.displayValue === "string" ? o.displayValue : v;
                      return { value: v, label: l };
                    })
                    .filter((o) => o.value !== "" || o.label !== "")
                : [];
              const initial = Array.isArray(rawVal)
                ? typeof rawVal[0] === "string"
                  ? rawVal[0]
                  : ""
                : typeof rawVal === "string"
                  ? rawVal
                  : "";
              pageFields.push({
                id: widgetId,
                fieldName,
                label,
                kind: "select",
                rect,
                initialValue: initial,
                options: opts,
                readOnly,
              });
            } else if (annot.fieldType === "Sig") {
              pageFields.push({
                id: widgetId,
                fieldName,
                label,
                kind: "signature",
                rect,
                initialValue: "",
                readOnly: readOnly || Boolean(rawVal),
              });
            }
          }
        }
        if (annot.subtype === "Link" && Array.isArray(annot.rect) && annot.rect.length === 4) {
          const [rx0, ry0, rx1, ry1] = annot.rect as number[];
          const rect = pdfToSrc(
            {
              x: Math.min(rx0, rx1),
              y: Math.min(ry0, ry1),
              width: Math.abs(rx1 - rx0),
              height: Math.abs(ry1 - ry0),
            },
            box
          );
          if (typeof annot.url === "string" && annot.url) {
            pageLinks.push({ rect, uri: annot.url });
          } else if (annot.dest) {
            const destPageIndex = await resolveDestPageIndex(doc, annot.dest);
            if (destPageIndex !== null) {
              pageLinks.push({ rect, destPageIndex });
            }
          }
        }
      }
      links.push(pageLinks);
      formWidgets.push(pageWidgets);
      formFields.push(pageFields);
      page.cleanup();
    }

    const rawOutline = await doc.getOutline();
    const outline = await convertOutline(doc, rawOutline);

    // Read basic document info for default export metadata policy
    let docInfo: SourceDocInfo | undefined;
    try {
      const meta = await doc.getMetadata();
      const raw = (meta?.info ?? {}) as Record<string, unknown>;
      const parsePdfDate = (val: unknown): Date | undefined =>
        typeof val === "string" ? parsePdfDateString(val)?.date : undefined;
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
      docInfo = {
        title: str(raw.Title),
        author: str(raw.Author),
        subject: str(raw.Subject),
        keywords: str(raw.Keywords),
        creator: str(raw.Creator),
        producer: str(raw.Producer),
        creationDate: parsePdfDate(raw.CreationDate),
        modDate: parsePdfDate(raw.ModDate),
        language: str(raw.Language),
      };
    } catch {
      // ignore metadata extraction failure
    }

    // Check encryption flag if available via permissions
    try {
      const perms = await doc.getPermissions();
      if (perms !== null) wasEncrypted = true;
    } catch {
      // ignore
    }

    return {
      status: "ok",
      doc,
      pageCount: doc.numPages,
      pages,
      outline,
      links,
      formWidgets,
      formFields,
      docInfo,
      hasForm,
      signatureCount,
      wasEncrypted,
    };
  } catch (err: unknown) {
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === "PasswordException") {
      // pdf.js: code 1 = NEED_PASSWORD, code 2 = INCORRECT_PASSWORD
      if (e.code === 2) return { status: "wrong-password" };
      return { status: "need-password" };
    }
    return { status: "error", message: e?.message || "Failed to read PDF file." };
  }
}

/**
 * A viewport that draws only `box` (PDF user space) of the page, at `scale`, after
 * `rotation`. Size the canvas to the returned width and height.
 *
 * pdf.js `getViewport()` has no viewBox option (it always uses the whole page), so
 * the region is moved to the canvas origin with offsetX/offsetY instead.
 */
export function getRegionViewport(
  page: PDFPageProxy,
  box: PdfBox,
  scale: number,
  rotation: number
): { viewport: PageViewport; width: number; height: number } {
  const full = page.getViewport({ scale, rotation });
  const [ax, ay] = full.convertToViewportPoint(box.x, box.y) as [number, number];
  const [bx, by] = full.convertToViewportPoint(box.x + box.width, box.y + box.height) as [
    number,
    number,
  ];
  const viewport = page.getViewport({
    scale,
    rotation,
    offsetX: -Math.min(ax, bx),
    offsetY: -Math.min(ay, by),
  });
  return { viewport, width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

export interface RenderOptions {
  targetWidth: number;
  userRotation: Rotation;
  crop?: CropInsetsPt;
  background?: string;
}

/**
 * Renders a single PDF page onto a canvas element, applying crop and user rotation.
 * Returns the active RenderTask so callers can cancel stale renders on scroll/unmount.
 */
export function startRenderPdfPage(
  doc: PDFDocumentProxy,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  options: RenderOptions
): { promise: Promise<void>; cancel: () => void } {
  let activeTask: RenderTask | null = null;
  let cancelled = false;

  const promise = (async () => {
    const page = await doc.getPage(pageIndex + 1);
    if (cancelled) {
      page.cleanup();
      return;
    }
    const [x0, y0, x1, y1] = page.view;
    const srcBox: PdfBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const effectiveRot = totalRotation(normalizeRotation(page.rotate), options.userRotation);
    const cropBox = options.crop ? insetsToCropBox(srcBox, options.crop) : srcBox;
    const rotatedW = effectiveRot === 90 || effectiveRot === 270 ? cropBox.height : cropBox.width;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.max(0.1, (options.targetWidth / rotatedW) * dpr);

    const region = getRegionViewport(page, cropBox, scale, effectiveRot);
    const viewport = region.viewport;

    canvas.width = Math.max(1, Math.floor(region.width));
    canvas.height = Math.max(1, Math.floor(region.height));

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      page.cleanup();
      return;
    }

    if (options.background) {
      ctx.fillStyle = options.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    activeTask = page.render({
      canvas,
      canvasContext: ctx,
      viewport,
      background: options.background ?? "#ffffff",
    });

    try {
      await activeTask.promise;
    } catch (err: unknown) {
      const e = err as { name?: string };
      if (e?.name !== "RenderingCancelledException") throw err;
    } finally {
      page.cleanup();
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      activeTask?.cancel();
    },
  };
}

/**
 * Lightweight pdf.js-only scan detection run on drop so Clean Scan / Make searchable
 * badges appear immediately without loading LiteParse WASM.
 * Skips PDFs > 100 pages so large files stay instant on drop (LiteParse populates on first use).
 */
export async function detectPdfJsScanSignals(doc: PDFDocumentProxy): Promise<
  Array<{
    needsOcr: boolean;
    fullPageImage: boolean;
    textLength: number;
    reasons: string[];
  }>
> {
  if (doc.numPages > 100) return [];
  const signals: Array<{
    needsOcr: boolean;
    fullPageImage: boolean;
    textLength: number;
    reasons: string[];
  }> = [];

  for (let i = 0; i < doc.numPages; i++) {
    if (i > 0 && i % 10 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
    const page = await doc.getPage(i + 1);
    try {
      const textContent = await page.getTextContent();
      let textLength = 0;
      for (const item of textContent.items) {
        if ("str" in item && typeof item.str === "string") {
          textLength += item.str.trim().length;
        }
      }

      const opList = await page.getOperatorList();
      let hasImage = false;
      let hasInvisibleText = false;
      for (let k = 0; k < opList.fnArray.length; k++) {
        const fn = opList.fnArray[k];
        if (
          fn === pdfjsLib.OPS.paintImageXObject ||
          fn === pdfjsLib.OPS.paintInlineImageXObject ||
          fn === pdfjsLib.OPS.paintImageXObjectRepeat
        ) {
          hasImage = true;
        } else if (fn === pdfjsLib.OPS.setTextRenderingMode) {
          const args = opList.argsArray[k];
          if (Array.isArray(args) && args[0] === 3) {
            hasInvisibleText = true;
          }
        }
      }

      const fullPageImage = hasImage && (textLength < 20 || hasInvisibleText);
      const needsOcr = hasImage && textLength < 20;
      const reasons: string[] = [];
      if (needsOcr) reasons.push("scanned");
      else if (hasInvisibleText && hasImage) reasons.push("scan-with-text");
      signals.push({ needsOcr, fullPageImage, textLength, reasons });
    } catch {
      signals.push({ needsOcr: false, fullPageImage: false, textLength: 0, reasons: [] });
    } finally {
      page.cleanup();
    }
  }

  return signals;
}
