import { useState, useRef, useEffect } from "react";
import {
  BookOpen,
  CheckSquare,
  ChevronDown,
  Download,
  GripVertical,
  ScanText,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { DocGroup } from "../state/types";

interface GroupHeaderProps {
  group: DocGroup;
  isSigned: boolean;
  hasForm: boolean;
  isEncrypted: boolean;
  scanCount: number;
  ocrPendingCount: number;
  xrayBadgeLabel?: string;
  xrayBadgeTone?: "amber" | "neutral";
  dragHandleProps?: Record<string, unknown>;
  collapsed?: boolean;
  selectedCount?: number;
  allSelected?: boolean;
  searchHitCount?: number;
  onToggleCollapse?: () => void;
  onToggleSelectGroup?: () => void;
  onRename: (name: string) => void;
  onDownload: () => void;
  onOpenFlipbook: () => void;
  onOpenCleanScan: () => void;
  onMakeSearchable: () => void;
  onOpenXRay: () => void;
  onOpenFillSign?: () => void;
  onRemove: () => void;
}

export function GroupHeader({
  group,
  isSigned,
  hasForm,
  isEncrypted,
  scanCount,
  ocrPendingCount,
  xrayBadgeLabel,
  xrayBadgeTone = "amber",
  dragHandleProps,
  collapsed = false,
  selectedCount = 0,
  allSelected = false,
  searchHitCount = 0,
  onToggleCollapse,
  onToggleSelectGroup,
  onRename,
  onDownload,
  onOpenFlipbook,
  onOpenCleanScan,
  onMakeSearchable,
  onOpenXRay,
  onOpenFillSign,
  onRemove,
}: GroupHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(group.name);
  }, [group.name]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== group.name) {
      onRename(trimmed);
    } else {
      setDraft(group.name);
    }
  };

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 ${
        collapsed ? "" : "mb-3 border-b border-line pb-2"
      }`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${group.name}`}
            title={collapsed ? "Show pages" : "Hide pages"}
            className="rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform ${collapsed ? "-rotate-90" : ""}`}
            />
          </button>
        )}
        <button
          type="button"
          {...dragHandleProps}
          title="Drag to reorder document group"
          aria-label={`Reorder group ${group.name}`}
          className="cursor-grab touch-none rounded-control p-0.5 text-ink-soft hover:bg-cobalt-subtle hover:text-ink active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: group.colorToken }}
          aria-hidden="true"
        />

        {editing ? (
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setDraft(group.name);
                setEditing(false);
              }
            }}
            className="h-6 rounded-control border border-cobalt bg-sheet px-1.5 text-sm font-semibold text-ink outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="Click to rename output file"
            className="truncate rounded-control px-1 py-0.5 text-left text-sm font-semibold text-ink hover:bg-cobalt-subtle"
          >
            {group.name}
          </button>
        )}

        <span className="tabular whitespace-nowrap font-mono text-[11px] text-ink-soft">
          {group.pages.length} {group.pages.length === 1 ? "page" : "pages"}
        </span>

        {collapsed && selectedCount > 0 && (
          <span className="tabular whitespace-nowrap rounded-control bg-cobalt-subtle px-1.5 py-0.5 font-mono text-[11px] text-cobalt">
            {selectedCount} selected
          </span>
        )}
        {collapsed && searchHitCount > 0 && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="tabular whitespace-nowrap rounded-control bg-near-bg px-1.5 py-0.5 font-mono text-[11px] font-semibold text-near hover:bg-near/20"
          >
            {searchHitCount} {searchHitCount === 1 ? "page matches" : "pages match"}
          </button>
        )}

        {isSigned && (
          <span
            title="This PDF contains a digital signature. Editing and exporting will invalidate it."
            className="whitespace-nowrap rounded-control bg-near-bg px-1.5 py-0.5 text-[11px] font-medium text-near"
          >
            Digitally signed
          </span>
        )}
        {hasForm &&
          (onOpenFillSign ? (
            <button
              type="button"
              onClick={onOpenFillSign}
              title="Open Fill & Sign to complete this form"
              className="rounded-control bg-cobalt-subtle px-1.5 py-0.5 text-[11px] font-medium text-cobalt hover:bg-cobalt/20"
            >
              Fillable form
            </button>
          ) : (
            <span className="rounded-control bg-cobalt-subtle px-1.5 py-0.5 text-[11px] text-cobalt">
              Fillable form
            </span>
          ))}
        {isEncrypted && (
          <span className="rounded-control bg-near-bg px-1.5 py-0.5 text-[11px] text-near">
            Unlocked
          </span>
        )}
        {scanCount > 0 && (
          <button
            type="button"
            onClick={onOpenCleanScan}
            title="Deskew and whiten scanned pages"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-control bg-cobalt-subtle px-1.5 py-0.5 text-[11px] font-medium text-cobalt hover:bg-cobalt/20"
          >
            <Sparkles className="h-3 w-3" />
            Clean scans ({scanCount})
          </button>
        )}
        {ocrPendingCount > 0 && (
          <button
            type="button"
            onClick={onMakeSearchable}
            title="Run local OCR on scanned pages to add an invisible searchable text layer"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-control bg-near-bg px-1.5 py-0.5 text-[11px] font-medium text-near hover:bg-near/20"
          >
            <ScanText className="h-3 w-3" />
            Make searchable ({ocrPendingCount})
          </button>
        )}
        {xrayBadgeLabel && (
          <button
            type="button"
            onClick={onOpenXRay}
            title="Inspect hidden metadata, location, and edit history"
            className={
              xrayBadgeTone === "neutral"
                ? "inline-flex items-center gap-1 rounded-control border border-line bg-page px-1.5 py-0.5 text-[11px] font-medium text-ink-soft hover:border-cobalt hover:text-ink"
                : "inline-flex items-center gap-1 rounded-control bg-near-bg px-1.5 py-0.5 text-[11px] font-medium text-near hover:bg-near/20"
            }
          >
            <ShieldAlert className="h-3 w-3" />
            {xrayBadgeLabel}
          </button>
        )}
      </div>

      <div className="flex items-center gap-1">
        {onToggleSelectGroup && group.pages.length > 0 && (
          <button
            type="button"
            onClick={onToggleSelectGroup}
            aria-pressed={allSelected}
            title={
              allSelected
                ? `Deselect all pages in ${group.name}`
                : `Select all ${group.pages.length} pages in ${group.name}`
            }
            aria-label={
              allSelected ? `Deselect pages in ${group.name}` : `Select all pages in ${group.name}`
            }
            className={`inline-flex h-7 items-center gap-1 rounded-control px-2 text-xs font-medium transition-colors ${
              allSelected
                ? "bg-cobalt-subtle text-cobalt"
                : "text-ink-soft hover:bg-cobalt-subtle hover:text-cobalt"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{allSelected ? "Deselect" : "Select all"}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenFlipbook}
          title={`Build self-hosted flipbook from ${group.name}`}
          className="inline-flex h-7 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Flipbook</span>
        </button>
        <button
          type="button"
          onClick={onDownload}
          title={`Download ${group.name}.pdf`}
          className="inline-flex h-7 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-cobalt"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">PDF</span>
        </button>
        <button
          type="button"
          onClick={onRemove}
          title={`Remove group ${group.name}`}
          aria-label={`Remove group ${group.name}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-over-bg hover:text-over"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
