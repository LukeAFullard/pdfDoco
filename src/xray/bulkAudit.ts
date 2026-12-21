import type { BulkAuditRow, XRayReport } from "./types";

function csvCell(v: string | number | boolean): string {
  const s = String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildBulkAuditRow(
  fileName: string,
  report: XRayReport,
  hiddenTextPages = 0
): BulkAuditRow {
  const highFindings = report.findings.filter((f) => f.severity === "high").length;
  const mediumFindings = report.findings.filter((f) => f.severity === "medium").length;
  return {
    file: fileName,
    pages: report.pageCount,
    author: report.info.Author ?? "",
    creator: report.info.Creator ?? "",
    producer: report.info.Producer ?? "",
    created: report.info.CreationDate ?? "",
    modified: report.info.ModDate ?? "",
    revisions: report.revisions.length,
    changedAfterSigning: report.signatures.some((s) => s.changedAfterSigning),
    gpsImages: report.imageStats.gpsImages,
    comments: report.commentsCount,
    attachments: report.attachmentsCount,
    javascript: report.hasJavascript,
    hiddenTextPages,
    highFindings,
    mediumFindings,
  };
}

export function buildBulkAuditCsv(rows: BulkAuditRow[]): string {
  const header =
    "file,pages,author,creator,producer,created,modified,revisions,changed_after_signing,gps_images,comments,attachments,javascript,hidden_text_pages,high_findings";
  const body = rows.map((r) =>
    [
      csvCell(r.file),
      csvCell(r.pages),
      csvCell(r.author),
      csvCell(r.creator),
      csvCell(r.producer),
      csvCell(r.created),
      csvCell(r.modified),
      csvCell(r.revisions),
      csvCell(r.changedAfterSigning),
      csvCell(r.gpsImages),
      csvCell(r.comments),
      csvCell(r.attachments),
      csvCell(r.javascript),
      csvCell(r.hiddenTextPages),
      csvCell(r.highFindings),
    ].join(",")
  );
  return [header, ...body].join("\n") + "\n";
}
