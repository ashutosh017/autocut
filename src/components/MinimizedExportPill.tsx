import React from "react";
import { AlertCircle, Ban, Check, X } from "lucide-react";
import { ExportManagerState } from "../hooks/useExportManager";

interface MinimizedExportPillProps {
  exportState: ExportManagerState;
}

interface FinishedBadgeTheme {
  label: string;
  wrapperClass: string;
  actionClass: string;
  dismissClass: string;
  icon: React.ReactNode;
}

/** Compact top-bar pill showing background export progress or final status when ExportModal is hidden. */
export const MinimizedExportPill: React.FC<MinimizedExportPillProps> = ({ exportState }) => {
  const shouldShow =
    !exportState.isModalOpen &&
    (exportState.isExporting ||
      exportState.isComplete ||
      exportState.wasCancelled ||
      Boolean(exportState.errorMessage));

  if (!shouldShow) return null;

  if (exportState.isExporting) {
    const percent = Math.round(exportState.progress?.percent ?? 0);
    return (
      <div className="flex shrink-0 items-center overflow-hidden rounded-[6px] border border-[var(--ac-line)] bg-[var(--ac-surface)]">
        <button
          type="button"
          data-testid="minimized-export-pill"
          onClick={() => exportState.openModal()}
          title="Restore export window"
          className="flex items-center gap-2 px-2.5 py-1 text-[12px] leading-[1.3] transition-colors hover:bg-[var(--ac-hover)]"
        >
          <span className="ac-spinner !h-3 !w-3" aria-hidden />
          <span className="font-medium text-[var(--ac-text-strong)] tabular-nums">
            {exportState.isCancelling ? "Cancelling…" : `Exporting ${percent}%`}
          </span>
          <div className="h-1 w-12 overflow-hidden rounded-full bg-[var(--ac-well)]">
            <div
              style={{ width: `${exportState.progress?.percent ?? 0}%` }}
              className="h-full bg-[var(--ac-accent)] transition-all duration-200"
            />
          </div>
        </button>
      </div>
    );
  }

  const theme: FinishedBadgeTheme = exportState.isComplete
    ? {
        label: "Export Complete",
        wrapperClass: "bg-[var(--ac-surface)] border-[var(--ac-line)]",
        actionClass: "text-[var(--ac-success-text)] hover:bg-[var(--ac-hover)]",
        dismissClass: "text-[var(--ac-icon-faint)] hover:text-[var(--ac-text-strong)] hover:bg-[var(--ac-hover)]",
        icon: <Check className="h-3.5 w-3.5 shrink-0 text-[var(--ac-success-text)]" strokeWidth={2} />,
      }
    : exportState.wasCancelled
    ? {
        label: "Export Cancelled",
        wrapperClass: "bg-[var(--ac-surface)] border-[var(--ac-line)]",
        actionClass: "text-[var(--ac-ff-text)] hover:bg-[var(--ac-hover)]",
        dismissClass: "text-[var(--ac-icon-faint)] hover:text-[var(--ac-text-strong)] hover:bg-[var(--ac-hover)]",
        icon: <Ban className="h-3.5 w-3.5 shrink-0 text-[var(--ac-ff)]" strokeWidth={1.75} />,
      }
    : {
        label: "Export Failed",
        wrapperClass: "bg-[var(--ac-surface)] border-[var(--ac-cut)]/40",
        actionClass: "text-[var(--ac-cut-text)] hover:bg-[var(--ac-hover)]",
        dismissClass: "text-[var(--ac-icon-faint)] hover:text-[var(--ac-text-strong)] hover:bg-[var(--ac-hover)]",
        icon: <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--ac-cut)]" strokeWidth={1.75} />,
      };

  return (
    <div
      className={`flex shrink-0 items-center overflow-hidden rounded-[6px] border ${theme.wrapperClass}`}
    >
      <button
        type="button"
        data-testid="minimized-export-pill"
        onClick={() => exportState.openModal({ preserveFinishedState: true })}
        className={`flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium leading-[1.3] transition-colors ${theme.actionClass}`}
      >
        {theme.icon}
        <span>{theme.label}</span>
      </button>
      <button
        type="button"
        data-testid="dismiss-export-pill-btn"
        onClick={exportState.dismissFinishedStatus}
        aria-label="Dismiss export status"
        className={`border-l border-[var(--ac-line-faint)] px-1.5 py-1 transition-colors ${theme.dismissClass}`}
      >
        <X className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
};
