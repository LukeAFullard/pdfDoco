import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  GitCompare,
  History,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { ToolSheet } from "./ToolSheet";
import type {
  CleanKey,
  CleanOptions,
  DocGroup,
  DocInfoEdits,
  SourceFile,
} from "../state/types";
import type { XRayFinding, XRayReport } from "../xray/types";
import { ALL_CLEAN_KEYS } from "../xray/cleanPdf";
import { detectHiddenCropTextForGroup, hiddenCropHitsToFinding } from "../xray/hiddenCropText";
import { buildBulkAuditCsv, buildBulkAuditRow } from "../xray/bulkAudit";
import { triggerDownload } from "../pdf/exportPdf";

const CLEAN_LABELS: Record<CleanKey, string> = {
  docInfo: "Document info (title, author, software, dates)",
  xmp: "XMP metadata & edit history",
  imageMetadata: "Photo location (GPS), camera & IPTC data",
  comments: "Comments, sticky notes & reviewer names",
  attachments: "Embedded attachments",
  javascript: "Embedded JavaScript & launch actions",
  pieceInfo: "Hidden app-private data (/PieceInfo)",
  thumbnails: "Embedded page thumbnails (/Thumb)",
  formValues: "Filled form values (keeps blank fields)",
};

const COMMON_LANGS = [
  { code: "en", label: "English (en)" },
  { code: "en-US", label: "English US (en-US)" },
  { code: "en-GB", label: "English UK (en-GB)" },
  { code: "en-NZ", label: "English NZ (en-NZ)" },
  { code: "fr", label: "French (fr)" },
  { code: "de", label: "German (de)" },
  { code: "es", label: "Spanish (es)" },
  { code: "it", label: "Italian (it)" },
  { code: "pt", label: "Portuguese (pt)" },
  { code: "ja", label: "Japanese (ja)" },
  { code: "zh-CN", label: "Chinese Simplified (zh-CN)" },
];

interface XRaySheetProps {
  groups: DocGroup[];
  sources: Record<string, SourceFile>;
  reports: Record<string, XRayReport>;
  initialGroupId?: string;
  readOnlyReport?: { name: string; report: XRayReport };
  cleanOnExport: CleanOptions;
  onEnsureScanned: (sourceId: string) => Promise<XRayReport | undefined>;
  onChangeCleanOnExport: (next: CleanOptions) => void;
  onUpdateGroupDocInfo: (groupId: string, edits: DocInfoEdits | undefined) => void;
  onApplyDocInfoToAll: (patch: Pick<DocInfoEdits, "author" | "language" | "keywords">) => void;
  onOpenRevision: (source: SourceFile, byteLength: number, label: string, compareAfter: boolean) => void;
  onRedactHiddenText: (
    groupId: string,
    items: Array<{ pageId: string; rect: import("../state/types").SrcRect }>
  ) => void;
  onCleanAllZip: () => void;
  onClose: () => void;
}

export function XRaySheet({
  groups,
  sources,
  reports,
  initialGroupId,
  readOnlyReport,
  cleanOnExport,
  onEnsureScanned,
  onChangeCleanOnExport,
  onUpdateGroupDocInfo,
  onApplyDocInfoToAll,
  onOpenRevision,
  onRedactHiddenText,
  onCleanAllZip,
  onClose,
}: XRaySheetProps) {
  const [tab, setTab] = useState<"file" | "all">("file");
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    initialGroupId ?? groups[0]?.id ?? ""
  );
  const [hiddenCropHits, setHiddenCropHits] = useState<
    import("../xray/hiddenCropText").HiddenCropTextHit[]
  >([]);
  const [hiddenCropFinding, setHiddenCropFinding] = useState<XRayFinding | null>(null);
  const [scanning, setScanning] = useState(false);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? groups[0],
    [groups, selectedGroupId]
  );

  const pdfSources = useMemo(
    () => Object.values(sources).filter((s) => s.kind === "pdf"),
    [sources]
  );

  const primaryPdfSource = useMemo(() => {
    if (!activeGroup) return undefined;
    for (const p of activeGroup.pages) {
      const s = sources[p.sourceId];
      if (s?.kind === "pdf") return s;
    }
    return undefined;
  }, [activeGroup, sources]);

  const activeReport = readOnlyReport?.report ?? (primaryPdfSource ? reports[primaryPdfSource.id] : undefined);

  // Trigger lazy scan for active group's primary PDF source (and all PDFs on "All files" tab)
  useEffect(() => {
    if (readOnlyReport) return;
    if (tab === "file" && primaryPdfSource && !reports[primaryPdfSource.id]) {
      setScanning(true);
      void onEnsureScanned(primaryPdfSource.id).finally(() => setScanning(false));
    } else if (tab === "all") {
      const missing = pdfSources.filter((s) => !reports[s.id]);
      if (missing.length > 0) {
        setScanning(true);
        Promise.all(missing.map((s) => onEnsureScanned(s.id))).finally(() => setScanning(false));
      }
    }
  }, [tab, primaryPdfSource, pdfSources, reports, readOnlyReport, onEnsureScanned]);

  // Compute hidden cropped text on main thread for the active group
  useEffect(() => {
    if (readOnlyReport || !activeGroup) {
      setHiddenCropHits([]);
      setHiddenCropFinding(null);
      return;
    }
    let cancelled = false;
    detectHiddenCropTextForGroup(activeGroup, sources)
      .then((hits) => {
        if (!cancelled) {
          setHiddenCropHits(hits);
          setHiddenCropFinding(hiddenCropHitsToFinding(hits));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHiddenCropHits([]);
          setHiddenCropFinding(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeGroup, sources, readOnlyReport]);

  const mergedFindings = useMemo(() => {
    const base = activeReport?.findings ?? [];
    const list = hiddenCropFinding ? [hiddenCropFinding, ...base] : [...base];
    const order = { high: 0, medium: 1, info: 2 };
    return list.sort((a, b) => order[a.severity] - order[b.severity]);
  }, [activeReport, hiddenCropFinding]);

  const personalFindings = useMemo(
    () => mergedFindings.filter((f) => f.category !== "publishing"),
    [mergedFindings]
  );

  const publishingFindings = useMemo(
    () => mergedFindings.filter((f) => f.category === "publishing"),
    [mergedFindings]
  );

  const countsByKey = useMemo(() => {
    const m: Partial<Record<CleanKey, number>> = {};
    if (!activeReport) return m;
    if (activeReport.commentsCount > 0) m.comments = activeReport.commentsCount;
    if (activeReport.attachmentsCount > 0) m.attachments = activeReport.attachmentsCount;
    const imgCount =
      activeReport.imageStats.gpsImages +
      activeReport.imageStats.cameraImages +
      activeReport.imageStats.metaImages;
    if (imgCount > 0) m.imageMetadata = imgCount;
    return m;
  }, [activeReport]);

  const allChecked = ALL_CLEAN_KEYS.every((k) => Boolean(cleanOnExport[k]));

  const toggleCleanKey = (key: CleanKey) => {
    onChangeCleanOnExport({ ...cleanOnExport, [key]: !cleanOnExport[key] });
  };

  const handleRemoveAll = () => {
    const next: CleanOptions = {};
    for (const k of ALL_CLEAN_KEYS) next[k] = true;
    onChangeCleanOnExport(next);
  };

  const updateDocInfoField = (field: keyof DocInfoEdits, value: string | boolean | undefined) => {
    if (!activeGroup) return;
    const next: DocInfoEdits = { ...activeGroup.docInfo, [field]: value };
    onUpdateGroupDocInfo(activeGroup.id, next);
  };

  const bulkRows = useMemo(() => {
    return pdfSources
      .map((s) => {
        const rep = reports[s.id];
        return rep ? buildBulkAuditRow(s.name, rep) : null;
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [pdfSources, reports]);

  const titleText = readOnlyReport ? `X-Ray: ${readOnlyReport.name}` : "Privacy X-Ray";

  return (
    <ToolSheet
      title={titleText}
      subtitle={
        readOnlyReport
          ? "Read-only inspection of the exported file."
          : "See hidden data, fix it, and verify the export locally."
      }
      onClose={onClose}
      footer={
        tab === "all" && !readOnlyReport ? (
          <>
            <button
              type="button"
              disabled={bulkRows.length === 0}
              onClick={() => {
                const csv = buildBulkAuditCsv(bulkRows);
                triggerDownload(
                  new TextEncoder().encode(csv),
                  "pdfdoco-privacy-audit.csv",
                  "text/csv;charset=utf-8"
                );
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-sheet px-2.5 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download report (CSV)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onCleanAllZip();
                onClose();
              }}
              className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
            >
              Clean all and download ZIP
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink hover:border-cobalt hover:text-cobalt"
            >
              Close
            </button>
            {!readOnlyReport && (
              <button
                type="button"
                onClick={handleRemoveAll}
                className="h-8 rounded-control bg-cobalt px-3 text-xs font-medium text-white hover:bg-cobalt-hover dark:text-[#0F141A]"
              >
                {allChecked ? "All hidden data selected" : "Remove all hidden data"}
              </button>
            )}
          </>
        )
      }
    >
      <div className="space-y-4">
        {!readOnlyReport && pdfSources.length >= 2 && (
          <div className="grid grid-cols-2 gap-1 rounded-control border border-line bg-page p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab("file")}
              className={`h-7 rounded-[3px] font-medium ${
                tab === "file" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              This file
            </button>
            <button
              type="button"
              onClick={() => setTab("all")}
              className={`h-7 rounded-[3px] font-medium ${
                tab === "all" ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
              }`}
            >
              All files ({pdfSources.length})
            </button>
          </div>
        )}

        {tab === "all" && !readOnlyReport ? (
          <div className="space-y-2">
            {scanning && (
              <div className="flex items-center gap-2 text-xs text-ink-soft">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cobalt" />
                <span>Scanning documents…</span>
              </div>
            )}
            <div className="overflow-x-auto rounded-panel border border-line">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="border-b border-line bg-page text-ink-soft">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">File</th>
                    <th className="px-2 py-1.5 font-medium">Author</th>
                    <th className="px-2 py-1.5 font-medium">Saves</th>
                    <th className="px-2 py-1.5 font-medium">GPS</th>
                    <th className="px-2 py-1.5 font-medium">High</th>
                  </tr>
                </thead>
                <tbody>
                  {bulkRows.map((row) => (
                    <tr key={row.file} className="border-b border-line last:border-b-0">
                      <td className="max-w-[120px] truncate px-2 py-1.5 font-medium text-ink">
                        {row.file}
                      </td>
                      <td className="max-w-[80px] truncate px-2 py-1.5 text-ink-soft">
                        {row.author || "—"}
                      </td>
                      <td className="px-2 py-1.5 text-ink-soft">{row.revisions}</td>
                      <td className="px-2 py-1.5 text-ink-soft">
                        {row.gpsImages > 0 ? `${row.gpsImages}` : "No"}
                      </td>
                      <td
                        className={`px-2 py-1.5 font-medium ${
                          row.highFindings > 0 ? "text-over" : "text-fits"
                        }`}
                      >
                        {row.highFindings}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <>
            {!readOnlyReport && groups.length > 1 && (
              <label className="block text-xs">
                <span className="mb-1 block text-[11px] font-medium text-ink-soft">Document</span>
                <select
                  value={activeGroup?.id ?? ""}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.pages.length} {g.pages.length === 1 ? "page" : "pages"})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {scanning && !activeReport && (
              <div className="flex items-center gap-2 rounded-panel border border-line bg-page px-3 py-4 text-xs text-ink-soft">
                <Loader2 className="h-4 w-4 animate-spin text-cobalt" />
                <span>Scanning for hidden data…</span>
              </div>
            )}

            {/* Findings */}
            {activeReport && (
              <section className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                  Findings
                </h3>
                {activeReport.unreadable ? (
                  <div className="flex items-center gap-2 rounded-panel border border-line bg-page px-3 py-3 text-xs text-ink-soft">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>
                      {activeReport.unreadableReason ?? "Can't inspect this file: it's encrypted."}
                    </span>
                  </div>
                ) : personalFindings.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-panel border border-fits/35 bg-fits/5 px-3 py-3 text-xs text-fits">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Nothing personal found in this file.</span>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {personalFindings.map((f) => (
                      <li
                        key={f.id}
                        className="rounded-panel border border-line bg-page px-3 py-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium text-ink">{f.title}</span>
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize ${
                              f.severity === "high"
                                ? "bg-over/10 text-over"
                                : f.severity === "medium"
                                  ? "bg-near/15 text-near"
                                  : "bg-cobalt-subtle text-cobalt"
                            }`}
                          >
                            {f.severity}
                          </span>
                        </div>
                        {f.evidence.length > 0 && (
                          <ul className="mt-1.5 space-y-0.5 text-[11px] text-ink-soft">
                            {f.evidence.map((ev, i) => (
                              <li key={i} className="break-words">
                                {ev}
                              </li>
                            ))}
                          </ul>
                        )}
                        {!readOnlyReport && f.fix === "redact" && hiddenCropHits.length > 0 && activeGroup && (
                          <button
                            type="button"
                            onClick={() => {
                              const items = hiddenCropHits.flatMap((h) =>
                                h.hiddenRects.map((rect) => ({ pageId: h.pageId, rect }))
                              );
                              onRedactHiddenText(activeGroup.id, items);
                            }}
                            className="mt-2 inline-flex h-7 items-center gap-1 rounded-control border border-over/40 bg-sheet px-2 text-[11px] font-medium text-over hover:bg-over/10"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            <span>Remove with Redact</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {/* Edit document info */}
            {!readOnlyReport && activeGroup && (
              <section className="space-y-2.5 border-t border-line pt-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                    Document info
                  </h3>
                  {groups.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onApplyDocInfoToAll({
                          author: activeGroup.docInfo?.author,
                          language: activeGroup.docInfo?.language,
                          keywords: activeGroup.docInfo?.keywords,
                        })
                      }
                      className="text-[11px] font-medium text-cobalt hover:underline"
                    >
                      Apply to all documents
                    </button>
                  )}
                </div>

                {(
                  [
                    { key: "title", label: "Title", placeholder: activeReport?.info.Title ?? activeGroup.name },
                    { key: "author", label: "Author", placeholder: activeReport?.info.Author ?? "None" },
                    { key: "subject", label: "Subject", placeholder: activeReport?.info.Subject ?? "None" },
                    { key: "keywords", label: "Keywords", placeholder: activeReport?.info.Keywords ?? "Comma-separated" },
                  ] as const
                ).map(({ key, label, placeholder }) => {
                  const val = activeGroup.docInfo?.[key] ?? "";
                  return (
                    <label key={key} className="block text-xs">
                      <span className="mb-0.5 block text-[11px] text-ink-soft">{label}</span>
                      <div className="relative flex items-center">
                        <input
                          type="text"
                          value={val}
                          placeholder={placeholder}
                          onChange={(e) => updateDocInfoField(key, e.target.value)}
                          className="h-8 w-full rounded-control border border-line bg-sheet pl-2 pr-7 text-xs text-ink"
                        />
                        <button
                          type="button"
                          aria-label={`Remove ${label}`}
                          title={`Clear ${label} in export`}
                          onClick={() => updateDocInfoField(key, "")}
                          className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-control text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </label>
                  );
                })}

                <label className="block text-xs">
                  <span className="mb-0.5 block text-[11px] text-ink-soft">Language (BCP 47)</span>
                  <input
                    list="pdfdoco-langs"
                    value={activeGroup.docInfo?.language ?? ""}
                    placeholder={activeReport?.lang ?? "e.g. en-GB"}
                    onChange={(e) => updateDocInfoField("language", e.target.value)}
                    className="h-8 w-full rounded-control border border-line bg-sheet px-2 text-xs text-ink"
                  />
                  <datalist id="pdfdoco-langs">
                    {COMMON_LANGS.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </datalist>
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={Boolean(
                      activeGroup.docInfo?.displayDocTitle ??
                        activeGroup.docInfo?.displayTitle ??
                        activeReport?.displayDocTitle
                    )}
                    onChange={(e) => updateDocInfoField("displayDocTitle", e.target.checked)}
                    className="h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
                  />
                  <span>Show title instead of file name in viewers</span>
                </label>
                <p className="text-[11px] text-ink-soft">
                  Ordinary exports keep Title/Author and set Producer to <span className="font-mono">pdfDoco</span>.
                  Redacted downloads always remove document info.
                </p>
              </section>
            )}

            {/* Remove on download checklist */}
            {!readOnlyReport && (
              <section className="space-y-2 border-t border-line pt-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                  Remove on download
                </h3>
                <div className="space-y-1.5">
                  {ALL_CLEAN_KEYS.map((key) => {
                    const count = countsByKey[key];
                    const hasSplitCommentCounts =
                      key === "comments" &&
                      activeReport &&
                      (activeReport.commentsCount > 0 || activeReport.markAuthorsCount > 0);
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-start gap-2 rounded-control px-1 py-1 text-xs text-ink hover:bg-cobalt-subtle/50"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(cleanOnExport[key])}
                          onChange={() => toggleCleanKey(key)}
                          className="mt-0.5 h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
                        />
                        <span>
                          {CLEAN_LABELS[key]}
                          {hasSplitCommentCounts ? (
                            <span className="ml-1 text-ink-soft">
                              — Comments &amp; notes ({activeReport.commentsCount}), Author names on marks ({activeReport.markAuthorsCount})
                            </span>
                          ) : count ? (
                            <span className="ml-1 text-ink-soft">({count})</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            )}

            {/* History & Signatures */}
            {activeReport && (activeReport.revisions.length > 1 || activeReport.signatures.length > 0) && (
              <section className="space-y-2.5 border-t border-line pt-3">
                <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                  <History className="h-3.5 w-3.5" />
                  <span>History &amp; signatures</span>
                </h3>

                {activeReport.revisions.length > 1 && (
                  <div className="space-y-2">
                    <p className="text-xs text-ink">
                      This file was saved {activeReport.revisions.length} times. Earlier versions
                      are still inside it.
                    </p>
                    <p className="text-[11px] text-ink-soft">
                      pdfDoco rebuilds every export, so earlier versions are never carried over.
                    </p>
                    <ul className="space-y-1.5">
                      {activeReport.revisions.map((rev, idx) => {
                        const isLatest = idx === activeReport.revisions.length - 1;
                        return (
                          <li
                            key={rev.index}
                            className="rounded-control border border-line bg-page px-2.5 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink">
                                Version {rev.index}
                                {isLatest ? " (current)" : ""}
                              </span>
                              <span className="text-[11px] text-ink-soft">
                                {rev.pageCount} {rev.pageCount === 1 ? "page" : "pages"}
                                {rev.modDate ? ` · ${rev.modDate}` : ""}
                              </span>
                            </div>
                            {!isLatest && !readOnlyReport && primaryPdfSource && (
                              <div className="mt-1.5 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenRevision(
                                      primaryPdfSource,
                                      rev.byteLength,
                                      `${primaryPdfSource.name} — version ${rev.index} of ${activeReport.revisions.length}`,
                                      false
                                    )
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded-control border border-line bg-sheet px-2 text-[11px] text-ink hover:border-cobalt hover:text-cobalt"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Open as a document</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenRevision(
                                      primaryPdfSource,
                                      rev.byteLength,
                                      `${primaryPdfSource.name} — version ${rev.index} of ${activeReport.revisions.length}`,
                                      true
                                    )
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded-control border border-line bg-sheet px-2 text-[11px] text-ink hover:border-cobalt hover:text-cobalt"
                                >
                                  <GitCompare className="h-3 w-3" />
                                  <span>Compare with current</span>
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {activeReport.signatures.map((sig, i) => (
                  <div
                    key={i}
                    className={`rounded-panel border px-3 py-2 text-xs ${
                      sig.changedAfterSigning
                        ? "border-over/40 bg-over/5 text-over"
                        : "border-line bg-page text-ink"
                    }`}
                  >
                    <div className="font-medium">
                      {sig.changedAfterSigning ? "Changed after signing" : "Digital signature present"}
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-soft">
                      Signed{sig.signerName ? ` by "${sig.signerName}"` : ""}
                      {sig.signedAt ? ` on ${sig.signedAt}` : ""}.{" "}
                      pdfDoco shows what changed; it does not check whether the signature is trusted.
                    </p>
                    {sig.postSignEvents &&
                      sig.postSignEvents.some((ev) => ev.kind !== "content-changed") && (
                        <ul className="mt-1 space-y-0.5 text-[11px] text-ink-soft">
                          {sig.postSignEvents
                            .filter((ev) => ev.kind !== "content-changed")
                            .map((ev, evIdx) => (
                              <li key={evIdx}>
                                •{" "}
                                {ev.kind === "countersigned"
                                  ? ev.signerName
                                    ? `Signed again by ${ev.signerName}`
                                    : "Signed again by another signer"
                                  : "Validation data added"}
                              </li>
                            ))}
                        </ul>
                      )}
                    {sig.changedAfterSigning && !readOnlyReport && primaryPdfSource && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRevision(
                            primaryPdfSource,
                            sig.signedByteLength,
                            `${primaryPdfSource.name} — signed version`,
                            true
                          )
                        }
                        className="mt-2 inline-flex h-7 items-center gap-1 rounded-control border border-over/40 bg-sheet px-2 text-[11px] font-medium text-over hover:bg-over/10"
                      >
                        <GitCompare className="h-3 w-3" />
                        <span>Compare signed version with current</span>
                      </button>
                    )}
                  </div>
                ))}
              </section>
            )}

            {/* Publishing checks */}
            {publishingFindings.length > 0 && (
              <section className="space-y-1.5 border-t border-line pt-3">
                <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Publishing</span>
                </h3>
                <ul className="space-y-1 text-[11px] text-ink-soft">
                  {publishingFindings.flatMap((f) => f.evidence).map((line, i) => (
                    <li key={i}>• {line}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </ToolSheet>
  );
}
