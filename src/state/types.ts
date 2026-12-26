export type Rotation = 0 | 90 | 180 | 270;

/**
 * The ONE geometry space every stored box uses (redactions, OCR lines, search hits, word
 * boxes): normalized [0..1], top-left origin, on the ORIGINAL source page — its effective
 * CropBox (MediaBox when it has none) with NO rotation applied (neither the file's /Rotate
 * nor the user's). Rotating or re-cropping a page never rewrites a stored box; views and
 * exports project boxes on the fly through src/pdf/coords.ts.
 */
export interface SrcRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle in PDF user space (points, bottom-left origin; x/y may be non-zero). */
export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Crop insets in PDF points from each edge of the UNROTATED source box
 * (top = the box's PDF top edge). The crop UI converts to and from what the user sees
 * with visualToSourceInsets() / sourceToVisualInsets().
 */
export interface CropInsetsPt {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface SourcePageGeom {
  /** Effective CropBox (or MediaBox) in PDF user space — what a viewer shows at rotation 0. */
  box: PdfBox;
  /** The file's own /Rotate. */
  intrinsicRotation: Rotation;
  /** Original pixel dimensions when known (e.g. uploaded image sources). */
  nativePixelWidth?: number;
  nativePixelHeight?: number;
}

export interface LinkAnnotationInfo {
  /** Location of the link on the unrotated source page. */
  rect: SrcRect;
  /** External URL if URI link. */
  uri?: string;
  /** 0-based target page index inside the same source PDF if internal GoTo link. */
  destPageIndex?: number;
}

export interface CleanScanSpec {
  preset: "auto" | "bw" | "color";
  deskew: boolean;
  /** Detected deskew angle in degrees, cached after analysis. */
  angleDeg?: number;
  /** Bumped whenever preset/deskew changes so downstream caches invalidate cleanly. */
  revision: number;
}

export interface OcrLine {
  text: string;
  bbox: SrcRect;
  confidence: number;
}

export interface PageSignals {
  needsOcr: boolean;
  /** A single raster covers >=90% of the page (LiteParse `fullPageImage`): it is a scan. */
  fullPageImage: boolean;
  /** Characters in the existing text layer (a scan with a scanner-made text layer is > 0). */
  textLength: number;
  reasons: string[];
}

export interface OutlineNode {
  title: string;
  /** 0-based source page index, or null if unresolved. */
  sourcePageIndex: number | null;
  children: OutlineNode[];
}

export interface ParsedWord {
  text: string;
  rect: SrcRect;
  lineIndex: number;
}

export interface ParsedLine {
  text: string;
  rect: SrcRect;
  isRunningBand: boolean;
}

export interface ParsedTableCell {
  text: string;
  colspan?: number;
  rowspan?: number;
  bbox?: SrcRect;
}

export interface ParsedBlock {
  kind: string;
  text?: string;
  level?: number;
  bold?: boolean;
  italic?: boolean;
  ordered?: boolean;
  marker?: string;
  lines?: string[];
  lang?: string;
  header?: ParsedTableCell[];
  rows?: ParsedTableCell[][];
  headerRows?: number;
  rect?: SrcRect;
}

export interface ParsedLitePage {
  pageIndex: number;
  width: number;
  height: number;
  text: string;
  markdown: string;
  words: ParsedWord[];
  lines: ParsedLine[];
  blocks: ParsedBlock[];
  /** Normalized [0..1] unrotated content bounds clamped to effective CropBox (Checkpoint #1). */
  contentBounds?: SrcRect;
  /** Union bbox of non-background vector shapes/lines in canonical source space. */
  vectorBounds?: SrcRect;
  figureBoxes: SrcRect[];
}

export interface FormWidgetInfo {
  /** Location of the form widget on the unrotated source page. */
  rect: SrcRect;
  /** Non-empty string value (text value or joined selected options). */
  value: string;
}

export interface ExtractedPageImage {
  id: string;
  name: string;
  pageIndex: number;
  rect: SrcRect;
  pixelWidth: number;
  pixelHeight: number;
  format: string;
  bytes: Uint8Array;
}

export interface SourceDocInfo {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: Date;
  modDate?: Date;
  language?: string;
  displayDocTitle?: boolean;
}

export interface StampSpec {
  enabled: boolean;
  mode: "pageNumbers" | "bates";
  position:
    | "top-left"
    | "top-center"
    | "top-right"
    | "bottom-left"
    | "bottom-center"
    | "bottom-right";
  /** Page numbers */
  format: "n" | "page-n" | "page-n-of-total" | "n-slash-total";
  startAt: number;
  skipFirstPage: boolean;
  countSkipped: boolean;
  /** Bates */
  batesPrefix: string;
  batesStart: number;
  batesDigits: number;
  batesSuffix: string;
  legend: string;
  /** Shared */
  fontSizePt: number;
  marginPt: number;
  whiteBacking: boolean;
  setPageLabels: boolean;
}

export interface DocInfoEdits {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  language?: string;
  displayTitle?: boolean;
  displayDocTitle?: boolean;
}

export type CleanKey =
  | "docInfo"
  | "xmp"
  | "imageMetadata"
  | "comments"
  | "attachments"
  | "javascript"
  | "pieceInfo"
  | "thumbnails"
  | "formValues";

export type CleanOptions = Partial<Record<CleanKey, boolean>>;

export type InkColor = "#111827" | "#163E9C" | "#0F2942";

export interface SignaturePoint {
  x: number; // normalized [0..1] in signature box
  y: number; // normalized [0..1] in signature box
  p: number; // pressure [0..1]
}

export interface SignatureStroke {
  points: SignaturePoint[];
}

export type FillSignItem =
  | {
      id: string;
      kind: "text";
      rect: SrcRect;
      text: string;
      fontSizePt: number;
      color: InkColor;
    }
  | {
      id: string;
      kind: "check" | "cross";
      rect: SrcRect;
      color: InkColor;
    }
  | {
      id: string;
      kind: "signature-vector";
      rect: SrcRect;
      color: InkColor;
      strokes: SignatureStroke[];
      aspectRatio: number;
      isInitials?: boolean;
    }
  | {
      id: string;
      kind: "signature-image";
      rect: SrcRect;
      pngBytes: Uint8Array;
      aspectRatio: number;
      isInitials?: boolean;
    };

export type FormFieldKind = "text" | "checkbox" | "radio" | "select" | "signature";

export interface InteractiveFormWidget {
  id: string;
  fieldName: string;
  label?: string;
  kind: FormFieldKind;
  rect: SrcRect;
  initialValue: string | boolean;
  onValue?: string;
  multiLine?: boolean;
  maxLen?: number;
  options?: Array<{ value: string; label: string }>;
  readOnly?: boolean;
}

export interface SourceFile {
  id: string;
  name: string;
  kind: "pdf" | "image";
  /** For PDFs, the original file bytes. For images, PNG/JPEG bytes ready to embed. */
  bytes: Uint8Array;
  /** Image MIME type when kind === "image". */
  imageMime?: "image/png" | "image/jpeg";
  /** Kept strictly in RAM — never persisted to IndexedDB/localStorage. */
  password?: string;
  /** True when the PDF required a password or was encrypted (including owner-only). */
  wasEncrypted?: boolean;
  pageCount: number;
  /** Read via pdfjs-dist on load (cheap; no LiteParse needed). Indexed by 0-based page. */
  pages: SourcePageGeom[];
  /** Per-page link annotations read via pdfjs-dist. Indexed by 0-based page. */
  links?: LinkAnnotationInfo[][];
  /** Non-empty form field widget rects + values per 0-based page index (for "Redact these too"). */
  formWidgets?: FormWidgetInfo[][];
  /** Interactive AcroForm widgets per 0-based page index (for Fill & Sign overlay). */
  formFields?: InteractiveFormWidget[][];
  /** Source metadata read via pdfjs-dist / pdf-lib on load for default export policy. */
  docInfo?: SourceDocInfo;
  /** Background LiteParse lifecycle state for PDFs. */
  parseStatus?: "idle" | "parsing" | "done" | "error";
  parseError?: string;
  /** Indexed by 0-based page. Filled lazily by LiteParse `isComplex()`. */
  signals?: PageSignals[];
  /** Keyed by 0-based sourcePageIndex. Populated lazily by LiteParse worker. */
  liteParsePages: Map<number, ParsedLitePage>;
  /** Read via pdfjs-dist getOutline() (LiteParse WASM does not emit outline). */
  outline: OutlineNode[];
  /** True when the file has an AcroForm (fillable fields). */
  hasForm: boolean;
  /** Digital signatures in the file; any export invalidates them. */
  signatureCount: number;
}

export interface PageRef {
  id: string;
  sourceId: string;
  sourcePageIndex: number;
  /** User rotation ON TOP OF the file's own /Rotate. Displayed = (intrinsic + rotation) % 360. */
  rotation: Rotation;
  crop?: CropInsetsPt;
  cleanScan?: CleanScanSpec;
  redactions: SrcRect[];
  ocrOverlay?: OcrLine[];
  /** Set true when cleanScan changes after OCR so the UI prompts re-OCR. */
  ocrStale?: boolean;
  /** Freeform Fill & Sign annotations placed on this page (canonical unrotated source space). */
  fillItems?: FillSignItem[];
  /** User edits to interactive AcroForm fields keyed by fieldName. */
  formValues?: Record<string, string | boolean>;
}

export interface DocGroup {
  id: string;
  name: string;
  colorToken: string;
  pages: PageRef[];
  /** 4.5: user metadata edits for this group's exported file. */
  docInfo?: DocInfoEdits;
  /** When true, keep AcroForm fields interactive on export even after Fill & Sign edits. */
  keepFormFieldsEditable?: boolean;
}

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
}
