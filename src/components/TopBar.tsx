import {
  Download,
  FolderArchive,
  Minimize2,
  Moon,
  Plus,
  Redo2,
  ShieldCheck,
  Sun,
  Undo2,
} from "lucide-react";
import { ToolsMenu, type CompactMenuItem, type Phase4Tool } from "./ToolsMenu";
import type { StudioMode } from "./QuickPeekModal";

const HOME_URL = import.meta.env.BASE_URL;

interface TopBarProps {
  hasPages: boolean;
  groupCount: number;
  workspaceView: "organize" | "compare";
  canUndo: boolean;
  canRedo: boolean;
  isExporting: boolean;
  exportProgressLabel?: string;
  hasEncryptedInput: boolean;
  smallerFile: boolean;
  stampCaption?: string;
  cleanCaption?: string;
  autosaveEnabled: boolean;
  autosaveLockedByOtherTab: boolean;
  theme: "light" | "dark";
  pageToolsTarget?: string;
  onOpenPageTool: (mode: Exclude<StudioMode, "preview">) => void;
  onChangeView: (view: "organize" | "compare") => void;
  onAddFiles: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSmallerFile: () => void;
  onOpenTool: (tool: Phase4Tool) => void;
  onToggleAutosave: () => void;
  onToggleTheme: () => void;
  onOpenAbout: () => void;
  onOpenShortcuts?: () => void;
  onExportMerged: () => void;
  onExportZip: () => void;
}

export function TopBar({
  hasPages,
  groupCount,
  workspaceView,
  canUndo,
  canRedo,
  isExporting,
  exportProgressLabel,
  hasEncryptedInput,
  smallerFile,
  stampCaption,
  cleanCaption,
  autosaveEnabled,
  autosaveLockedByOtherTab,
  theme,
  pageToolsTarget,
  onOpenPageTool,
  onChangeView,
  onAddFiles,
  onUndo,
  onRedo,
  onToggleSmallerFile,
  onOpenTool,
  onToggleAutosave,
  onToggleTheme,
  onOpenAbout,
  onOpenShortcuts,
  onExportMerged,
  onExportZip,
}: TopBarProps) {
  // On phones these live in the Tools menu instead of the bar.
  const compactItems: CompactMenuItem[] = [
    { label: "Smaller file", icon: Minimize2, checked: smallerFile, onSelect: onToggleSmallerFile },
    ...(groupCount >= 2
      ? [{ label: "Download ZIP (one PDF each)", icon: FolderArchive, onSelect: onExportZip }]
      : []),
    {
      label: theme === "dark" ? "Light mode" : "Dark mode",
      icon: theme === "dark" ? Sun : Moon,
      onSelect: onToggleTheme,
    },
    { label: "Privacy & licenses", icon: ShieldCheck, onSelect: onOpenAbout },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-sheet/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          {/* Same mark and wordmark as the landing page and the rest of the family. With
              files open the link opens in a new tab, so it can never drop the workspace. */}
          <a
            href={HOME_URL}
            target={hasPages ? "_blank" : undefined}
            rel={hasPages ? "noopener" : undefined}
            title="pdfDoco home"
            aria-label="pdfDoco home"
            className="flex shrink-0 items-center gap-2 rounded-control text-[15px] font-bold tracking-tight text-ink hover:opacity-90"
          >
            <img
              src={`${HOME_URL}favicon.svg`}
              width={24}
              height={24}
              alt=""
              className="h-6 w-6 rounded-[5px] dark:ring-1 dark:ring-white/25"
            />
            <span className={hasPages ? "hidden sm:inline" : ""}>
              pdf<span className="text-accent">Doco</span>
            </span>
          </a>

          {hasPages && (
            <>
              <span className="hidden h-4 w-px bg-line sm:inline-block" aria-hidden="true" />
              <nav
                aria-label="Workspace view"
                className="flex items-center gap-0.5 rounded-control border border-line bg-page p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onChangeView("organize")}
                  className={`h-7 rounded-[3px] px-2.5 font-medium transition-colors ${
                    workspaceView === "organize"
                      ? "bg-sheet text-ink shadow-sm"
                      : "text-ink-soft hover:text-ink"
                  }`}
                >
                  Organize
                </button>
                <button
                  type="button"
                  onClick={() => onChangeView("compare")}
                  className={`h-7 rounded-[3px] px-2.5 font-medium transition-colors ${
                    workspaceView === "compare"
                      ? "bg-sheet text-ink shadow-sm"
                      : "text-ink-soft hover:text-ink"
                  }`}
                >
                  Compare
                </button>
              </nav>

              <button
                type="button"
                onClick={onAddFiles}
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-sheet px-2.5 text-xs font-medium text-ink transition-colors hover:border-cobalt hover:text-cobalt"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Add files</span>
              </button>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo (Ctrl/Cmd+Z)"
                  aria-label="Undo"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="Redo (Ctrl/Cmd+Shift+Z)"
                  aria-label="Redo"
                  className="hidden h-8 w-8 items-center sm:inline-flex justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>

              <ToolsMenu
                autosaveEnabled={autosaveEnabled}
                autosaveLockedByOtherTab={autosaveLockedByOtherTab}
                pageToolsTarget={pageToolsTarget}
                compactItems={compactItems}
                onOpenTool={onOpenTool}
                onOpenPageTool={onOpenPageTool}
                onOpenShortcuts={onOpenShortcuts}
                onToggleAutosave={onToggleAutosave}
              />
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasPages && (
            <div className="flex items-center gap-2">
              {(hasEncryptedInput || stampCaption || cleanCaption) && (
                <div className="hidden items-center gap-2 text-[11px] text-ink-soft xl:flex">
                  {stampCaption && (
                    <button
                      type="button"
                      onClick={() => onOpenTool("stamps")}
                      title="Change or turn off page numbers"
                      className="rounded-full border border-cobalt/30 bg-cobalt-subtle px-2 py-0.5 font-medium text-cobalt hover:border-cobalt"
                    >
                      {stampCaption}
                    </button>
                  )}
                  {cleanCaption && (
                    <button
                      type="button"
                      onClick={() => onOpenTool("xray")}
                      title="Review what is removed from downloads"
                      className="rounded-full border border-near/40 bg-near-bg px-2 py-0.5 font-medium text-near hover:border-near"
                    >
                      {cleanCaption}
                    </button>
                  )}
                  {hasEncryptedInput && <span>Exported copy has no password</span>}
                </div>
              )}

              {/* Smaller file toggle: checkbox on desktop, icon toggle on mobile */}
              <label
                title="Shrinks large images to 150 DPI. Text and vector graphics stay sharp."
                className="hidden cursor-pointer items-center gap-1.5 rounded-control px-1.5 py-1 text-xs text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink md:inline-flex"
              >
                <input
                  type="checkbox"
                  checked={smallerFile}
                  onChange={onToggleSmallerFile}
                  className="h-3.5 w-3.5 rounded-[2px] border-line accent-cobalt"
                />
                <span>Smaller file</span>
              </label>
              <button
                type="button"
                aria-pressed={smallerFile}
                aria-label="Smaller file"
                title="Shrinks large images to 150 DPI. Text and vector graphics stay sharp."
                onClick={onToggleSmallerFile}
                className={`hidden h-8 w-8 items-center justify-center rounded-control border transition-colors sm:inline-flex md:hidden ${
                  smallerFile
                    ? "border-cobalt bg-cobalt-subtle text-cobalt"
                    : "border-line bg-sheet text-ink-soft hover:border-cobalt hover:text-ink"
                }`}
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>

              {groupCount >= 2 && (
                <button
                  type="button"
                  onClick={onExportZip}
                  disabled={isExporting}
                  className="hidden h-8 items-center gap-1.5 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink transition-colors hover:border-cobalt hover:text-cobalt disabled:opacity-50 sm:inline-flex"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  <span>Download ZIP</span>
                </button>
              )}
              <button
                type="button"
                onClick={onExportMerged}
                disabled={isExporting}
                aria-label={groupCount >= 2 ? "Download merged PDF" : "Download PDF"}
                className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-2.5 text-xs font-medium text-white transition-colors hover:bg-cobalt-hover disabled:opacity-50 sm:px-3 dark:text-[#0F141A]"
              >
                <Download className="h-3.5 w-3.5" />
                <span className={isExporting ? "max-w-[9rem] truncate" : "hidden sm:inline"}>
                  {isExporting
                    ? exportProgressLabel || "Exporting..."
                    : groupCount >= 2
                      ? "Download merged PDF"
                      : "Download PDF"}
                </span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className={`${hasPages ? "hidden sm:inline-flex" : "inline-flex"} h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink`}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenAbout}
            title="Privacy & licenses"
            aria-label="Privacy & licenses"
            className={`${hasPages ? "hidden sm:inline-flex" : "inline-flex"} h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink`}
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
