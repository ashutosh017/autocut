import React, { useState, useEffect, useMemo } from "react";
import {
  X,
  Check,
  AlertCircle,
  Folder,
  Ban,
  Minimize2,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ExportOptions,
  ExportQuality,
  Interval,
  MediaInfo,
  ProcessingMode,
} from "../types";
import {
  EXPORT_QUALITY_PRESETS,
  estimateExportStats,
  formatBytes,
  formatDurationCompact,
} from "../utils/exportPresets";
import { ExportManagerState } from "../hooks/useExportManager";

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onHide: () => void;
  inputPath: string | null;
  mediaInfo: MediaInfo | null;
  mode: ProcessingMode;
  speedMultiplier: number;
  intervals: Interval[];
  exportState: ExportManagerState;
}

const LOCAL_STORAGE_KEY_QUALITY = "autocut_export_quality";

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  onHide,
  inputPath,
  mediaInfo,
  mode,
  speedMultiplier,
  intervals,
  exportState,
}) => {
  const [outputPath, setOutputPath] = useState("");
  const [quality, setQuality] = useState<ExportQuality>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY_QUALITY);
    if (
      saved === "fast" ||
      saved === "balanced" ||
      saved === "high" ||
      saved === "source"
    ) {
      return saved;
    }
    return "balanced";
  });

  const {
    isExporting,
    isCancelling,
    progress,
    errorMessage,
    wasCancelled,
    isComplete,
    activeJobMeta,
    startExport,
    cancelExport,
  } = exportState;

  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_KEY_QUALITY, quality);
  }, [quality]);

  // Initialize default output filename when source file changes
  useEffect(() => {
    if (inputPath) {
      const lastDot = inputPath.lastIndexOf(".");
      if (lastDot > 0) {
        const base = inputPath.substring(0, lastDot);
        const ext = inputPath.substring(lastDot);
        setOutputPath(`${base}_autocut${ext}`);
      } else {
        setOutputPath(`${inputPath}_autocut.mp4`);
      }
    }
  }, [inputPath]);

  // Allow Escape to hide while exporting or close when idle
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (isExporting) {
          onHide();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isExporting, onHide, onClose]);

  const presetEstimates = useMemo(() => {
    if (!mediaInfo) return [];
    return EXPORT_QUALITY_PRESETS.map((preset) => ({
      preset,
      stats: estimateExportStats(
        preset.id,
        mediaInfo,
        intervals,
        mode,
        speedMultiplier
      ),
    }));
  }, [mediaInfo, intervals, mode, speedMultiplier]);

  const activeEstimate = useMemo(() => {
    if (presetEstimates.length === 0) return null;
    return (
      presetEstimates.find((item) => item.preset.id === quality) ??
      presetEstimates[1]
    );
  }, [presetEstimates, quality]);

  if (!isOpen) return null;
  if (!isExporting && !isComplete && (!inputPath || !mediaInfo || !activeEstimate)) {
    return null;
  }

  const handleSelectSaveLocation = async () => {
    try {
      const selected = await save({
        defaultPath: outputPath,
      });
      if (selected) {
        setOutputPath(selected);
      }
    } catch (err) {
      console.error("Failed to select save destination:", err);
    }
  };

  const modeLabel =
    mode === "drop"
      ? "Drop silence"
      : `Fast-forward silence (${speedMultiplier}×)`;

  const handleStartExport = async () => {
    if (!inputPath || !activeEstimate) return;
    const options: ExportOptions = {
      input_path: inputPath,
      output_path: outputPath,
      mode,
      speed_multiplier: speedMultiplier,
      intervals,
      quality,
    };

    await startExport(options, {
      inputPath,
      outputPath,
      modeLabel,
      presetLabel: activeEstimate.preset.label,
      width: activeEstimate.stats.width,
      height: activeEstimate.stats.height,
      estimatedBytes: activeEstimate.stats.estimatedBytes,
      outputDuration: activeEstimate.stats.outputDuration,
    });
  };

  const handleCancelExport = async () => {
    await cancelExport();
  };

  const displayModeLabel =
    (isExporting || isComplete) && activeJobMeta?.modeLabel
      ? activeJobMeta.modeLabel
      : modeLabel;
  const renderLabel =
    activeJobMeta?.presetLabel ?? activeEstimate?.preset.label ?? "Video";
  const renderWidth = activeJobMeta?.width ?? activeEstimate?.stats.width ?? 0;
  const renderHeight = activeJobMeta?.height ?? activeEstimate?.stats.height ?? 0;
  const renderEstimatedBytes =
    activeJobMeta?.estimatedBytes ?? activeEstimate?.stats.estimatedBytes ?? 0;
  const completedOutputPath = activeJobMeta?.outputPath ?? outputPath;

  return (
    <div
      onClick={() => (isExporting ? onHide() : onClose())}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] overflow-hidden rounded-[12px] border border-[var(--ac-line-strong)] bg-[var(--ac-chrome)] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--ac-line)] px-5 py-3.5">
          <div>
            <h3 className="text-[14px] font-semibold leading-[1.3] text-[var(--ac-text-strong)]">
              Export Video
            </h3>
            <p className="mt-0.5 text-[12px] leading-[1.3] text-[var(--ac-text)]">
              {displayModeLabel}
              {mediaInfo && !isExporting && !isComplete && (
                <span className="text-[var(--ac-text-faint)]">
                  {" "}
                  · Source {mediaInfo.width}×{mediaInfo.height} (
                  {formatBytes(mediaInfo.size_bytes)})
                </span>
              )}
            </p>
          </div>

          {isExporting ? (
            <button
              type="button"
              data-testid="minimize-export-btn"
              onClick={onHide}
              aria-label="Hide export window"
              title="Hide export window and continue in background"
              className="flex shrink-0 items-center justify-center rounded-[6px] p-1 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
            >
              <Minimize2 className="h-4 w-4" strokeWidth={1.75} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close export dialog"
              className="flex shrink-0 items-center justify-center rounded-[6px] p-1 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* Configure Export View */}
        {!isExporting && !isComplete && mediaInfo && activeEstimate && (
          <>
            <div className="space-y-4 px-5 py-4 text-[12px]">
              {/* Quality Selector Grid */}
              <div>
                <div className="mb-2 text-[11px] font-medium text-[var(--ac-text)]">
                  Quality
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {presetEstimates.map(({ preset, stats }) => {
                    const selected = quality === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`quality-option-${preset.id}`}
                        onClick={() => setQuality(preset.id)}
                        className={`flex flex-col gap-1 rounded-[8px] border px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? "border-[var(--ac-accent)] bg-[var(--ac-accent-soft)]"
                            : "border-[var(--ac-line)] bg-[var(--ac-surface)] hover:border-[var(--ac-line-strong)]"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2 leading-[1.3]">
                          <span
                            className={`font-semibold ${
                              selected
                                ? "text-[var(--ac-text-strong)]"
                                : "text-[var(--ac-text-strong)]"
                            }`}
                          >
                            {preset.label}
                          </span>
                          <span
                            data-testid={`quality-size-${preset.id}`}
                            className={`font-mono text-[11px] font-medium tabular-nums ${
                              selected
                                ? "text-[var(--ac-accent-text)]"
                                : "text-[var(--ac-text)]"
                            }`}
                          >
                            ~{formatBytes(stats.estimatedBytes)}
                          </span>
                        </div>
                        <div className="flex w-full items-center justify-between gap-3 text-[11px] leading-[1.3] text-[var(--ac-text-faint)]">
                          <span className="truncate">{preset.description}</span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {stats.width}×{stats.height}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Hairline Estimate Summary Strip */}
              <div
                data-testid="export-estimate-summary"
                className="grid grid-cols-3 gap-4 border-y border-[var(--ac-line)] py-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[var(--ac-text-faint)]">
                    Est. size
                  </span>
                  <span
                    data-testid="estimated-export-size"
                    className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ac-text-strong)]"
                  >
                    ~{formatBytes(activeEstimate.stats.estimatedBytes)}
                  </span>
                  {activeEstimate.stats.sizeDeltaPercent !== null && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        activeEstimate.stats.sizeDeltaPercent >= 0
                          ? "text-[var(--ac-success-text)]"
                          : "text-[var(--ac-text)]"
                      }`}
                    >
                      {activeEstimate.stats.sizeDeltaPercent >= 0
                        ? `${activeEstimate.stats.sizeDeltaPercent.toFixed(0)}% smaller`
                        : `${Math.abs(activeEstimate.stats.sizeDeltaPercent).toFixed(0)}% larger`}
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[var(--ac-text-faint)]">
                    Resolution
                  </span>
                  <span
                    data-testid="estimated-export-resolution"
                    className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ac-text-strong)]"
                  >
                    {activeEstimate.stats.width}×{activeEstimate.stats.height}
                  </span>
                  <span className="text-[11px] text-[var(--ac-text)]">
                    {activeEstimate.preset.resolutionTag}
                  </span>
                </div>

                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-[var(--ac-text-faint)]">
                    Duration
                  </span>
                  <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--ac-text-strong)]">
                    {formatDurationCompact(activeEstimate.stats.outputDuration)}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
                    {Math.round(mediaInfo.fps || 30)} fps
                  </span>
                </div>
              </div>

              {/* Save Destination */}
              <div>
                <label
                  htmlFor="export-save-path"
                  className="mb-1.5 block text-[11px] font-medium text-[var(--ac-text)]"
                >
                  Save to
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="export-save-path"
                    type="text"
                    value={outputPath}
                    onChange={(e) => setOutputPath(e.target.value)}
                    className="h-9 w-full rounded-[7px] border border-[var(--ac-line)] bg-[var(--ac-well)] px-3 font-mono text-[11px] text-[var(--ac-text-strong)] focus:border-[var(--ac-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSelectSaveLocation}
                    title="Choose destination folder"
                    aria-label="Choose destination folder"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--ac-line)] bg-[var(--ac-surface)] px-3 text-[12px] font-medium leading-none text-[var(--ac-text)] transition-colors hover:border-[var(--ac-line-strong)] hover:text-[var(--ac-text-strong)]"
                  >
                    <Folder className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Browse</span>
                  </button>
                </div>
              </div>

              {wasCancelled && (
                <div
                  data-testid="export-cancelled-banner"
                  className="flex items-center gap-2 rounded-[7px] border border-[var(--ac-ff)]/30 bg-[var(--ac-ff-soft)] px-3 py-2 text-[12px] text-[var(--ac-ff-text)]"
                >
                  <Ban className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Export cancelled. Partial output file removed.</span>
                </div>
              )}

              {errorMessage && (
                <div className="flex items-start gap-2 rounded-[7px] border border-[var(--ac-cut)]/30 bg-[var(--ac-cut-soft)] px-3 py-2 text-[12px] text-[var(--ac-cut-text)]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{errorMessage}</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[var(--ac-line)] bg-[var(--ac-canvas)] px-5 py-3.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[7px] px-3.5 py-1.5 text-[12px] font-medium leading-[1.3] text-[var(--ac-text)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="start-export-btn"
                onClick={handleStartExport}
                className="rounded-[7px] bg-[var(--ac-accent)] px-4 py-1.5 text-[12px] font-medium leading-[1.3] text-white transition-colors hover:bg-[var(--ac-accent-hover)]"
              >
                Start Export
              </button>
            </div>
          </>
        )}

        {/* Export Progress View */}
        {isExporting && (
          <>
            <div className="space-y-4 px-5 py-5 text-[12px]">
              <div className="flex items-center justify-between text-[var(--ac-text-strong)]">
                <div className="flex items-center gap-2.5">
                  <span className="ac-spinner !h-3.5 !w-3.5" aria-hidden />
                  <span className="font-medium">
                    {isCancelling
                      ? "Cancelling export…"
                      : `Rendering ${renderLabel} (${renderWidth}×${renderHeight})`}
                  </span>
                </div>
                <span className="font-mono font-semibold tabular-nums text-[var(--ac-text-strong)]">
                  {(progress?.percent ?? 0).toFixed(1)}%
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full border border-[var(--ac-line-faint)] bg-[var(--ac-well)]">
                <div
                  style={{ width: `${progress?.percent ?? 0}%` }}
                  className="h-full bg-[var(--ac-accent)] transition-all duration-200"
                />
              </div>

              <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
                <span>Speed {progress?.speed ?? "0x"}</span>
                <span>Est. {formatBytes(renderEstimatedBytes)}</span>
                <span>{Math.round(progress?.fps ?? 0)} fps</span>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--ac-line)] bg-[var(--ac-canvas)] px-5 py-3.5">
              <button
                type="button"
                data-testid="run-in-background-btn"
                onClick={onHide}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--ac-line)] bg-[var(--ac-surface)] px-3 py-1.5 text-[12px] font-medium leading-[1.3] text-[var(--ac-text)] transition-colors hover:border-[var(--ac-line-strong)] hover:text-[var(--ac-text-strong)]"
              >
                <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Hide in Background</span>
              </button>

              <button
                type="button"
                data-testid="cancel-export-btn"
                disabled={isCancelling}
                onClick={handleCancelExport}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--ac-cut)]/40 bg-[var(--ac-cut-soft)] px-3.5 py-1.5 text-[12px] font-medium leading-[1.3] text-[var(--ac-cut-text)] transition-colors hover:bg-[rgba(217,83,79,0.18)] disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{isCancelling ? "Cancelling…" : "Cancel Export"}</span>
              </button>
            </div>
          </>
        )}

        {/* Complete View */}
        {isComplete && (
          <>
            <div className="flex flex-col items-center px-6 py-7 text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--ac-success-text)]/30 bg-[var(--ac-success-soft)] text-[var(--ac-success-text)]">
                <Check className="h-5 w-5" strokeWidth={2} />
              </div>
              <h4 className="text-[14px] font-semibold text-[var(--ac-text-strong)]">
                Export Complete
              </h4>
              <p className="mt-1.5 max-w-md break-all font-mono text-[11px] leading-[1.4] text-[var(--ac-text)]">
                {completedOutputPath}
              </p>
            </div>

            <div className="flex justify-end border-t border-[var(--ac-line)] bg-[var(--ac-canvas)] px-5 py-3.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[7px] border border-[var(--ac-line-strong)] bg-[var(--ac-raised)] px-4 py-1.5 text-[12px] font-medium leading-[1.3] text-[var(--ac-text-strong)] transition-colors hover:bg-[#2a2a32]"
              >
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
