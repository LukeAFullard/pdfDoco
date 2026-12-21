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
import { ToolsMenu, type Phase4Tool } from "./ToolsMenu";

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
  onChangeView: (view: "organize" | "compare") => void;
  onAddFiles: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSmallerFile: () => void;
  onOpenTool: (tool: Phase4Tool) => void;
  onToggleAutosave: () => void;
  onToggleTheme: () => void;
  onOpenAbout: () => void;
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
  onChangeView,
  onAddFiles,
  onUndo,
  onRedo,
  onToggleSmallerFile,
  onOpenTool,
  onToggleAutosave,
  onToggleTheme,
  onOpenAbout,
  onExportMerged,
  onExportZip,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-sheet/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ backgroundColor: "var(--brand-accent)" }}
              aria-hidden="true"
            />
            <span className="text-[15px] font-semibold tracking-tight text-ink">
              pdf<span className="font-normal text-ink-soft">Doco</span>
            </span>
          </div>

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
                  className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>

              <ToolsMenu
                autosaveEnabled={autosaveEnabled}
                autosaveLockedByOtherTab={autosaveLockedByOtherTab}
                onOpenTool={onOpenTool}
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
                      className="rounded-control px-1.5 py-0.5 hover:bg-cobalt-subtle hover:text-cobalt"
                    >
                      {stampCaption}
                    </button>
                  )}
                  {cleanCaption && (
                    <button
                      type="button"
                      onClick={() => onOpenTool("xray")}
                      className="rounded-control px-1.5 py-0.5 text-near hover:bg-near/10"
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
                className={`inline-flex h-8 w-8 items-center justify-center rounded-control border transition-colors md:hidden ${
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-sheet px-3 text-xs font-medium text-ink transition-colors hover:border-cobalt hover:text-cobalt disabled:opacity-50"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Download ZIP</span>
                  <span className="sm:hidden">ZIP</span>
                </button>
              )}
              <button
                type="button"
                onClick={onExportMerged}
                disabled={isExporting}
                className="inline-flex h-8 items-center gap-1.5 rounded-control bg-cobalt px-3 text-xs font-medium text-white transition-colors hover:bg-cobalt-hover disabled:opacity-50 dark:text-[#0F141A]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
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
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenAbout}
            title="Privacy & licenses"
            aria-label="Privacy & licenses"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-soft transition-colors hover:bg-cobalt-subtle hover:text-ink"
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
