import type { CleanKey } from "../state/types";

export type XRayCategory =
  | "identity"
  | "time"
  | "location"
  | "hidden"
  | "history"
  | "tracking"
  | "publishing";

export type XRaySeverity = "high" | "medium" | "info";

export interface XRayFinding {
  /** Stable identifier, e.g. "info.author", "image.gps", "crop.hiddenText". */
  id: string;
  category: XRayCategory;
  severity: XRaySeverity;
  /** Plain-language summary. */
  title: string;
  /** Exact values found (truncated to 200 chars each). */
  evidence: string[];
  sourcePages?: Array<{ sourceId: string; sourcePageIndex: number }>;
  /** Set when "Remove on download" can fix it automatically. */
  cleanKey?: CleanKey;
  fix?: "redact" | "edit" | "automatic";
}

export interface RevisionInfo {
  index: number; // 1-based revision number
  byteLength: number;
  pageCount: number;
  modDate?: string;
}

export type PostSignEvent =
  | { kind: "countersigned"; signerName?: string; byteLength: number }
  | { kind: "validation-data"; byteLength: number }
  | { kind: "content-changed"; byteLength: number };

export interface SignatureInfo {
  fieldName?: string;
  signerName?: string;
  signedAt?: string;
  /** End byte of the signed revision (`ByteRange[2] + ByteRange[3]`). */
  signedByteLength: number;
  /** True only when a post-signature update actually modified content or couldn't be classified as benign. */
  changedAfterSigning: boolean;
  /** Per-revision classification of updates appended after `signedByteLength`. */
  postSignEvents?: PostSignEvent[];
}

export interface XRayImageStats {
  gpsImages: number;
  cameraImages: number;
  metaImages: number;
}

export interface XRayReport {
  sourceId: string;
  pageCount: number;
  info: Record<string, string>;
  lang?: string;
  displayDocTitle?: boolean;
  isTagged: boolean;
  /** Raw XMP XML packet string (parsed on main thread via DOMParser when available). */
  xmp?: string;
  revisions: RevisionInfo[];
  signatures: SignatureInfo[];
  findings: XRayFinding[];
  imageStats: XRayImageStats;
  commentsCount: number;
  markAuthorsCount: number;
  attachmentsCount: number;
  hasJavascript: boolean;
  /** True when the PDF could not be decrypted/inspected (e.g. missing/wrong password). */
  unreadable?: boolean;
  unreadableReason?: string;
}

export interface BulkAuditRow {
  file: string;
  pages: number;
  author: string;
  creator: string;
  producer: string;
  created: string;
  modified: string;
  revisions: number;
  changedAfterSigning: boolean;
  gpsImages: number;
  comments: number;
  attachments: number;
  javascript: boolean;
  hiddenTextPages: number;
  highFindings: number;
  mediumFindings: number;
}
