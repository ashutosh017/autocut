import React, { useState, useEffect, useCallback, useRef } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AudioLines,
  X,
  AlertCircle,
  FolderOpen,
  Upload,
} from "lucide-react";
import { DropZone } from "./components/DropZone";
import { VideoPlayer } from "./components/VideoPlayer";
import { WaveformTimeline } from "./components/WaveformTimeline";
import { InspectorPanel } from "./components/InspectorPanel";
import { ExportModal } from "./components/ExportModal";
import { MinimizedExportPill } from "./components/MinimizedExportPill";
import { useExportManager } from "./hooks/useExportManager";
import { pickSupportedDropPath, pickVideoFile } from "./utils/videoFile";
import { AnalysisResult, Interval, ProcessingMode, SilenceConfig } from "./types";

const LOCAL_STORAGE_KEY_CONFIG = "autocut_silence_config";
const LOCAL_STORAGE_KEY_MODE = "autocut_mode";
const LOCAL_STORAGE_KEY_SPEED = "autocut_speed";
const MIN_INTERVAL_DURATION = 0.05;

export const App: React.FC = () => {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [intervals, setIntervals] = useState<Interval[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isWindowDragOver, setIsWindowDragOver] = useState(false);

  const exportState = useExportManager();

  const analysisRequestIdRef = useRef(0);
  const reanalyzeTimerRef = useRef<number | null>(null);
  const isInitialAnalyzingRef = useRef(false);

  // User Preferences
  const [config, setConfig] = useState<SilenceConfig>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY_CONFIG);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        // ignore
      }
    }
    return {
      threshold_db: -30.0,
      min_silence_duration: 0.5,
      padding: 0.2,
    };
  });

  const [mode, setMode] = useState<ProcessingMode>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY_MODE);
    return saved === "fast_forward" ? "fast_forward" : "drop";
  });

  const [speedMultiplier, setSpeedMultiplier] = useState<number>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY_SPEED);
    return saved ? parseInt(saved, 10) : 8;
  });

  // Player state
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekTime, setSeekTime] = useState<number | null>(null);

  useEffect(() => {
    isInitialAnalyzingRef.current = isAnalyzing && !analysisResult;
  }, [isAnalyzing, analysisResult]);

  // Save preferences
  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_KEY_CONFIG, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_KEY_MODE, mode);
  }, [mode]);

  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_KEY_SPEED, speedMultiplier.toString());
  }, [speedMultiplier]);

  useEffect(() => {
    return () => {
      if (reanalyzeTimerRef.current !== null) {
        window.clearTimeout(reanalyzeTimerRef.current);
      }
    };
  }, []);

  // Analyze media when file is loaded or sensitivity settings change
  const runAnalysis = useCallback(
    async (targetPath: string, currentConfig: SilenceConfig, isInitialLoad = false) => {
      if (reanalyzeTimerRef.current !== null) {
        window.clearTimeout(reanalyzeTimerRef.current);
        reanalyzeTimerRef.current = null;
      }

      const requestId = ++analysisRequestIdRef.current;
      setIsAnalyzing(true);
      setAnalysisError(null);

      try {
        const result = await invoke<AnalysisResult>("analyze_media", {
          path: targetPath,
          config: currentConfig,
        });
        if (requestId !== analysisRequestIdRef.current) {
          return;
        }
        setAnalysisResult(result);
        setIntervals(result.intervals);
        if (isInitialLoad) {
          setCurrentTime(0);
        }
      } catch (err) {
        if (requestId !== analysisRequestIdRef.current) {
          return;
        }
        console.error("Silence analysis failed:", err);
        setAnalysisError(String(err));
        if (isInitialLoad) {
          setFilePath(null);
          setVideoSrc(null);
          setAnalysisResult(null);
          setIntervals([]);
        }
      } finally {
        if (requestId === analysisRequestIdRef.current) {
          setIsAnalyzing(false);
        }
      }
    },
    []
  );

  const handleFileSelected = useCallback(
    (path: string) => {
      setFilePath(path);
      setVideoSrc(convertFileSrc(path));
      setAnalysisResult(null);
      setIntervals([]);
      setCurrentTime(0);
      setSeekTime(null);
      setIsPlaying(false);
      setAnalysisError(null);
      exportState.handleSourceChanged();
      runAnalysis(path, config, true);
    },
    [config, exportState.handleSourceChanged, runAnalysis]
  );

  const handleFileSelectedRef = useRef(handleFileSelected);
  useEffect(() => {
    handleFileSelectedRef.current = handleFileSelected;
  }, [handleFileSelected]);

  // Global Tauri v2 file drag-and-drop listener so users can drop a new video at any time
  useEffect(() => {
    let unlisten: (() => Promise<void> | void) | undefined;
    let cancelled = false;

    const setupDragDrop = async () => {
      try {
        if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
          return;
        }
        const webview = getCurrentWebview();
        const fn = await webview.onDragDropEvent((event) => {
          if (cancelled) return;
          if (event.payload.type === "enter" || event.payload.type === "over") {
            if (!isInitialAnalyzingRef.current) {
              setIsWindowDragOver(true);
            }
          } else if (event.payload.type === "leave") {
            setIsWindowDragOver(false);
          } else if (event.payload.type === "drop") {
            setIsWindowDragOver(false);
            if (isInitialAnalyzingRef.current) return;
            const chosen = pickSupportedDropPath(event.payload.paths ?? []);
            if (chosen) {
              handleFileSelectedRef.current(chosen);
            }
          }
        });
        if (cancelled) {
          Promise.resolve(fn()).catch(() => {});
        } else {
          unlisten = fn;
        }
      } catch {
        // Ignore outside full Tauri webview runtime
      }
    };

    setupDragDrop();
    return () => {
      cancelled = true;
      if (unlisten) {
        Promise.resolve(unlisten()).catch(() => {});
      }
    };
  }, []);

  const handleOpenAnotherVideo = useCallback(async () => {
    try {
      const selected = await pickVideoFile();
      if (selected) {
        handleFileSelected(selected);
      }
    } catch (err) {
      console.error("Failed to open file dialog:", err);
    }
  }, [handleFileSelected]);

  const handleResetFile = () => {
    if (reanalyzeTimerRef.current !== null) {
      window.clearTimeout(reanalyzeTimerRef.current);
      reanalyzeTimerRef.current = null;
    }
    analysisRequestIdRef.current++;
    setFilePath(null);
    setVideoSrc(null);
    setAnalysisResult(null);
    setIntervals([]);
    setCurrentTime(0);
    setSeekTime(null);
    setIsPlaying(false);
    setIsAnalyzing(false);
    setAnalysisError(null);
  };

  const handleConfigChange = useCallback(
    (nextConfig: SilenceConfig) => {
      setConfig(nextConfig);
      if (filePath && analysisResult) {
        if (reanalyzeTimerRef.current !== null) {
          window.clearTimeout(reanalyzeTimerRef.current);
        }
        reanalyzeTimerRef.current = window.setTimeout(() => {
          reanalyzeTimerRef.current = null;
          runAnalysis(filePath, nextConfig, false);
        }, 250);
      }
    },
    [filePath, analysisResult, runAnalysis]
  );

  const handleToggleInterval = useCallback((intervalId: string) => {
    setIntervals((prev) =>
      prev.map((item) =>
        item.id === intervalId
          ? {
              ...item,
              is_silence: !item.is_silence,
            }
          : item
      )
    );
  }, []);

  const handleAdjustBoundary = useCallback(
    (leftIntervalId: string, rightIntervalId: string, newBoundaryTime: number) => {
      setIntervals((prev) => {
        const leftIdx = prev.findIndex((i) => i.id === leftIntervalId);
        const rightIdx = prev.findIndex((i) => i.id === rightIntervalId);
        if (leftIdx === -1 || rightIdx === -1 || rightIdx !== leftIdx + 1) {
          return prev;
        }
        const left = prev[leftIdx];
        const right = prev[rightIdx];
        const minTime = left.start + MIN_INTERVAL_DURATION;
        const maxTime = right.end - MIN_INTERVAL_DURATION;
        if (maxTime <= minTime) return prev;

        const clamped = Math.max(minTime, Math.min(maxTime, newBoundaryTime));
        const next = [...prev];
        next[leftIdx] = { ...left, end: clamped };
        next[rightIdx] = { ...right, start: clamped };
        return next;
      });
    },
    []
  );

  const jumpToPrevInterval = useCallback(() => {
    const prevInterval = [...intervals]
      .reverse()
      .find((i) => i.start < currentTime - 0.1);
    if (prevInterval) setSeekTime(prevInterval.start);
  }, [intervals, currentTime]);

  const jumpToNextInterval = useCallback(() => {
    const nextInterval = intervals.find((i) => i.start > currentTime + 0.1);
    if (nextInterval) setSeekTime(nextInterval.start);
  }, [intervals, currentTime]);

  // Keyboard navigation & controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (exportState.isModalOpen) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && (e.key === "o" || e.key === "O")) {
        e.preventDefault();
        handleOpenAnotherVideo();
        return;
      }

      if (!filePath || !analysisResult) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        if (e.shiftKey) {
          jumpToPrevInterval();
        } else {
          setSeekTime(Math.max(0, currentTime - 1.0));
        }
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        if (e.shiftKey) {
          jumpToNextInterval();
        } else {
          setSeekTime(Math.min(analysisResult.total_duration, currentTime + 1.0));
        }
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMode((m) => (m === "drop" ? "fast_forward" : "drop"));
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "e" || e.key === "E")) {
        e.preventDefault();
        if (intervals.length > 0 || exportState.isExporting) {
          exportState.openModal();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    currentTime,
    intervals,
    analysisResult,
    filePath,
    exportState,
    handleOpenAnotherVideo,
    jumpToPrevInterval,
    jumpToNextInterval,
  ]);

  const fileName = filePath ? filePath.split("/").pop() : "";
  const isEditorReady = Boolean(filePath && analysisResult);
  const mediaInfo = analysisResult?.media_info;

  const handleWorkspaceDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsWindowDragOver(false);
    if (isInitialAnalyzingRef.current) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const path = (file as unknown as { path?: string }).path;
      if (path) {
        handleFileSelected(path);
      }
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!isInitialAnalyzingRef.current) {
          setIsWindowDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsWindowDragOver(false);
        }
      }}
      onDrop={handleWorkspaceDrop}
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-[var(--ac-well)] font-sans text-[var(--ac-text-strong)] select-none"
    >
      {/* Unified Top Toolbar */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-4 border-b border-[var(--ac-line)] bg-[var(--ac-chrome)] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex shrink-0 items-center gap-2">
            <AudioLines
              className="h-4 w-4 text-[var(--ac-icon)]"
              strokeWidth={1.75}
            />
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--ac-text-strong)]">
              AutoCut
            </span>
          </div>

          {filePath && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-[var(--ac-line)]" />
              <div className="flex min-w-0 items-center gap-2">
                <span className="max-w-[240px] truncate text-[12px] font-medium text-[var(--ac-text-strong)]">
                  {fileName}
                </span>
                {mediaInfo && (
                  <span className="hidden sm:inline shrink-0 font-mono text-[11px] tabular-nums text-[var(--ac-text-faint)]">
                    {mediaInfo.width}×{mediaInfo.height} · {Math.round(mediaInfo.fps || 30)} fps
                  </span>
                )}
                <button
                  type="button"
                  data-testid="close-video-btn"
                  onClick={handleResetFile}
                  title="Close video"
                  aria-label="Close video"
                  className="flex shrink-0 items-center justify-center rounded-[5px] p-1 text-[var(--ac-icon-faint)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right Toolbar Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <MinimizedExportPill exportState={exportState} />

          {filePath && (
            <button
              type="button"
              data-testid="open-another-video-btn"
              onClick={handleOpenAnotherVideo}
              title="Open another video file (⌘O)"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--ac-line)] bg-[var(--ac-surface)] px-2.5 py-1 text-[12px] font-medium leading-[1.3] text-[var(--ac-text)] transition-colors hover:border-[var(--ac-line-strong)] hover:text-[var(--ac-text-strong)]"
            >
              <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Open</span>
            </button>
          )}

          {isEditorReady && !(exportState.isExporting && !exportState.isModalOpen) && (
            <button
              type="button"
              onClick={() => exportState.openModal()}
              title="Export video (⌘E)"
              className="inline-flex shrink-0 items-center gap-2 rounded-[6px] bg-[var(--ac-accent)] px-3 py-1 text-[12px] font-medium leading-[1.3] text-white transition-colors hover:bg-[var(--ac-accent-hover)]"
            >
              <span>
                {exportState.isExporting
                  ? `Exporting ${Math.round(exportState.progress?.percent ?? 0)}%`
                  : "Export"}
              </span>
              <kbd className="hidden sm:inline font-mono text-[10px] leading-none text-white/80">
                ⌘E
              </kbd>
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {!isEditorReady ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <DropZone
              onFileSelected={handleFileSelected}
              isAnalyzing={isAnalyzing}
              analyzingFileName={fileName}
              errorMessage={analysisError}
              isWindowDragOver={isWindowDragOver}
            />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {analysisError && (
              <div className="flex shrink-0 items-center gap-2 border-b border-[var(--ac-cut)]/30 bg-[var(--ac-cut-soft)] px-4 py-2 text-[12px] text-[var(--ac-cut-text)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Re-analysis failed: {analysisError}</span>
              </div>
            )}

            {/* Upper Workspace Split: Video Preview + Inspector Sidebar */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="min-w-0 flex-1 overflow-hidden">
                {videoSrc !== null && (
                  <VideoPlayer
                    videoSrc={videoSrc}
                    intervals={intervals}
                    mode={mode}
                    speedMultiplier={speedMultiplier}
                    currentTime={currentTime}
                    totalDuration={analysisResult?.total_duration ?? 0}
                    isPlaying={isPlaying}
                    onTimeUpdate={setCurrentTime}
                    onPlayingChange={setIsPlaying}
                    onJumpPrev={jumpToPrevInterval}
                    onJumpNext={jumpToNextInterval}
                    seekTime={seekTime}
                    onSeekComplete={() => setSeekTime(null)}
                  />
                )}
              </div>

              {analysisResult && (
                <InspectorPanel
                  mode={mode}
                  onModeChange={setMode}
                  speedMultiplier={speedMultiplier}
                  onSpeedMultiplierChange={setSpeedMultiplier}
                  config={config}
                  onConfigChange={handleConfigChange}
                  onReanalyze={() => {
                    if (filePath) runAnalysis(filePath, config, false);
                  }}
                  intervals={intervals}
                  totalDuration={analysisResult.total_duration}
                  isAnalyzing={isAnalyzing}
                />
              )}
            </div>

            {/* Bottom Docked Waveform Timeline */}
            {analysisResult && (
              <div className="shrink-0">
                <WaveformTimeline
                  waveform={analysisResult.waveform}
                  waveformPeakLevel={analysisResult.waveform_peak_level ?? 1.0}
                  intervals={intervals}
                  totalDuration={analysisResult.total_duration}
                  currentTime={currentTime}
                  mode={mode}
                  speedMultiplier={speedMultiplier}
                  thresholdDb={config.threshold_db}
                  isAnalyzing={isAnalyzing}
                  onSeek={(t) => setSeekTime(t)}
                  onToggleInterval={handleToggleInterval}
                  onAdjustBoundary={handleAdjustBoundary}
                />
              </div>
            )}
          </div>
        )}

        {/* Global Drag-and-Drop Overlay when switching videos from editor */}
        {isEditorReady && isWindowDragOver && (
          <div
            data-testid="editor-drop-overlay"
            className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--ac-accent)] bg-[var(--ac-well)]/90 backdrop-blur-sm"
          >
            <Upload className="h-5 w-5 text-[var(--ac-accent-text)]" strokeWidth={1.75} />
            <p className="text-[13px] font-medium text-[var(--ac-text-strong)]">
              Drop video to replace timeline
            </p>
          </div>
        )}
      </main>

      {/* Export Modal (kept mounted so minimized background exports can always be restored) */}
      <ExportModal
        isOpen={exportState.isModalOpen}
        onClose={exportState.closeModal}
        onHide={exportState.hideModal}
        inputPath={filePath}
        mediaInfo={analysisResult?.media_info ?? null}
        mode={mode}
        speedMultiplier={speedMultiplier}
        intervals={intervals}
        exportState={exportState}
      />
    </div>
  );
};
