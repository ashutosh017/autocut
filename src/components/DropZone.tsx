import React, { useState } from "react";
import { FileVideo, AlertCircle } from "lucide-react";
import { pickVideoFile } from "../utils/videoFile";

interface DropZoneProps {
  onFileSelected: (filePath: string) => void;
  isAnalyzing: boolean;
  analyzingFileName?: string | null;
  errorMessage?: string | null;
  isWindowDragOver?: boolean;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFileSelected,
  isAnalyzing,
  analyzingFileName,
  errorMessage,
  isWindowDragOver = false,
}) => {
  const [isLocalDragOver, setIsLocalDragOver] = useState(false);
  const isDragOver = isWindowDragOver || isLocalDragOver;

  const handleOpenFileDialog = async () => {
    if (isAnalyzing) return;
    try {
      const selected = await pickVideoFile();
      if (selected) {
        onFileSelected(selected);
      }
    } catch (err) {
      console.error("Failed to open file dialog:", err);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsLocalDragOver(false);
    if (isAnalyzing) return;

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const path = (file as unknown as { path?: string }).path;
      if (path) {
        e.stopPropagation();
        onFileSelected(path);
      }
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!isAnalyzing) setIsLocalDragOver(true);
      }}
      onDragLeave={() => setIsLocalDragOver(false)}
      onDrop={handleDrop}
      onClick={handleOpenFileDialog}
      className={`relative w-full max-w-[440px] rounded-[10px] border border-[var(--ac-line)] bg-[var(--ac-surface)] px-7 py-7 transition-colors duration-150 ${
        isAnalyzing
          ? "cursor-wait"
          : "cursor-pointer hover:border-[var(--ac-line-strong)]"
      }`}
    >
      {/* Dashed drag-active outline on its own static layer; fades opacity without shifting geometry */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-1.5 rounded-[7px] border border-dashed border-[var(--ac-accent)] bg-[var(--ac-accent-soft)] transition-opacity duration-150 ${
          isDragOver && !isAnalyzing ? "opacity-100" : "opacity-0"
        }`}
      />

      <div className="relative flex flex-col items-start gap-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] border border-[var(--ac-line)] bg-[var(--ac-raised)] text-[var(--ac-icon)]">
            {isAnalyzing ? (
              <span className="ac-spinner" aria-hidden />
            ) : (
              <FileVideo className="h-[18px] w-[18px]" strokeWidth={1.75} />
            )}
          </div>

          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold leading-[1.3] tracking-[-0.01em] text-[var(--ac-text-strong)]">
              {isAnalyzing ? "Analyzing audio" : "Import video"}
            </h2>
            <p className="mt-0.5 text-[12px] leading-[1.4] text-[var(--ac-text)] truncate">
              {isAnalyzing
                ? analyzingFileName ?? "Extracting waveform and detecting silence"
                : "Drop a video file here, or choose one from disk."}
            </p>
          </div>
        </div>

        {errorMessage && !isAnalyzing && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex w-full items-start gap-2 rounded-[7px] border border-[var(--ac-cut)]/30 bg-[var(--ac-cut-soft)] px-3 py-2.5 text-[12px] leading-[1.4] text-[var(--ac-cut-text)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="flex w-full items-center justify-between gap-4 border-t border-[var(--ac-line-faint)] pt-4">
          <span className="font-mono text-[11px] leading-[1.3] text-[var(--ac-text-faint)]">
            MP4 · MOV · MKV · WebM · M4V
          </span>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={(e) => {
              e.stopPropagation();
              handleOpenFileDialog();
            }}
            className="inline-flex shrink-0 items-center gap-2 rounded-[7px] border border-[var(--ac-line-strong)] bg-[var(--ac-raised)] px-3.5 py-1.5 text-[12px] font-medium leading-[1.3] text-[var(--ac-text-strong)] transition-colors hover:bg-[#2a2a32] disabled:cursor-wait disabled:opacity-50"
          >
            <span>{isAnalyzing ? "Analyzing…" : "Choose Video"}</span>
            {!isAnalyzing && (
              <kbd className="font-mono text-[10px] leading-none text-[var(--ac-text)]">
                ⌘O
              </kbd>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
