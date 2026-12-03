import React from "react";
import { RotateCcw, RefreshCw } from "lucide-react";
import { ProcessingMode, SilenceConfig, Interval } from "../types";

interface InspectorPanelProps {
  mode: ProcessingMode;
  onModeChange: (mode: ProcessingMode) => void;
  speedMultiplier: number;
  onSpeedMultiplierChange: (speed: number) => void;
  config: SilenceConfig;
  onConfigChange: (config: SilenceConfig) => void;
  onReanalyze: () => void;
  intervals: Interval[];
  totalDuration: number;
  isAnalyzing: boolean;
}

const SPEED_OPTIONS = [2, 4, 8, 16] as const;

const DEFAULT_CONFIG: SilenceConfig = {
  threshold_db: -30.0,
  min_silence_duration: 0.5,
  padding: 0.2,
};

function formatDuration(s: number): string {
  const clamped = Math.max(0, Math.round(s));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  mode,
  onModeChange,
  speedMultiplier,
  onSpeedMultiplierChange,
  config,
  onConfigChange,
  onReanalyze,
  intervals,
  totalDuration,
  isAnalyzing,
}) => {
  const resultingDuration = intervals.reduce((acc, interval) => {
    const dur = interval.end - interval.start;
    if (!interval.is_silence) {
      return acc + dur;
    }
    return mode === "drop" ? acc : acc + dur / speedMultiplier;
  }, 0);

  const timeSaved = Math.max(0, totalDuration - resultingDuration);
  const percentSaved = totalDuration > 0 ? (timeSaved / totalDuration) * 100 : 0;
  const silenceCount = intervals.filter((i) => i.is_silence).length;
  const speechCount = intervals.length - silenceCount;

  const isDefaultConfig =
    config.threshold_db === DEFAULT_CONFIG.threshold_db &&
    config.min_silence_duration === DEFAULT_CONFIG.min_silence_duration &&
    config.padding === DEFAULT_CONFIG.padding;

  const speedIndex = Math.max(
    0,
    SPEED_OPTIONS.indexOf(speedMultiplier as (typeof SPEED_OPTIONS)[number])
  );

  return (
    <aside
      aria-label="Edit inspector"
      className="flex w-[272px] shrink-0 flex-col divide-y divide-[var(--ac-line)] overflow-y-auto border-l border-[var(--ac-line)] bg-[var(--ac-canvas)]"
    >
      {/* Silence Mode Section */}
      <section className="px-4 py-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--ac-text)]">
            Silence mode
          </span>
          <kbd className="font-mono text-[10px] leading-none text-[var(--ac-text-faint)]">
            M
          </kbd>
        </div>

        {/* Sliding-thumb Segmented Control */}
        <div className="relative grid grid-cols-2 rounded-[7px] bg-[var(--ac-well)] p-0.5 border border-[var(--ac-line-faint)]">
          <span
            aria-hidden
            style={{
              transform: `translateX(${mode === "drop" ? "0%" : "100%"})`,
            }}
            className="pointer-events-none absolute bottom-0.5 left-0.5 top-0.5 w-[calc(50%-2px)] rounded-[5px] bg-[var(--ac-raised)] shadow-[0_1px_2px_rgba(0,0,0,0.4),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-200 ease-out"
          />
          <button
            type="button"
            onClick={() => onModeChange("drop")}
            className={`relative z-10 flex items-center justify-center py-1.5 text-[12px] font-medium leading-[1.2] transition-colors ${
              mode === "drop"
                ? "text-[var(--ac-text-strong)]"
                : "text-[var(--ac-text)] hover:text-[var(--ac-text-strong)]"
            }`}
          >
            Drop
          </button>
          <button
            type="button"
            onClick={() => onModeChange("fast_forward")}
            className={`relative z-10 flex items-center justify-center py-1.5 text-[12px] font-medium leading-[1.2] transition-colors ${
              mode === "fast_forward"
                ? "text-[var(--ac-text-strong)]"
                : "text-[var(--ac-text)] hover:text-[var(--ac-text-strong)]"
            }`}
          >
            Fast-forward
          </button>
        </div>

        {mode === "fast_forward" && (
          <div className="mt-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--ac-text)]">
                Playback speed
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--ac-text-faint)]">
                Muted
              </span>
            </div>
            <div className="relative grid grid-cols-4 rounded-[7px] border border-[var(--ac-line-faint)] bg-[var(--ac-well)] p-0.5">
              <span
                aria-hidden
                style={{
                  transform: `translateX(${speedIndex * 100}%)`,
                }}
                className="pointer-events-none absolute bottom-0.5 left-0.5 top-0.5 w-[calc(25%-1px)] rounded-[5px] bg-[var(--ac-raised)] shadow-[0_1px_2px_rgba(0,0,0,0.4),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-200 ease-out"
              />
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => onSpeedMultiplierChange(spd)}
                  className={`relative z-10 flex items-center justify-center py-1 font-mono text-[11px] font-medium leading-[1.2] tabular-nums transition-colors ${
                    speedMultiplier === spd
                      ? "text-[var(--ac-text-strong)]"
                      : "text-[var(--ac-text)] hover:text-[var(--ac-text-strong)]"
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Detection Sensitivity Section */}
      <section className="px-4 py-2.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--ac-text)]">
            Detection
          </span>
          <div className="flex items-center gap-1">
            {!isDefaultConfig && (
              <button
                type="button"
                onClick={() => onConfigChange(DEFAULT_CONFIG)}
                title="Reset detection defaults"
                className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] leading-[1.2] text-[var(--ac-text-faint)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
              >
                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                <span>Reset</span>
              </button>
            )}
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={onReanalyze}
              title="Re-run silence analysis"
              className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] leading-[1.2] text-[var(--ac-text-faint)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)] disabled:opacity-40"
            >
              <RefreshCw
                className={`h-3 w-3 ${isAnalyzing ? "animate-spin" : ""}`}
                strokeWidth={1.75}
              />
              <span>{isAnalyzing ? "Scanning" : "Rescan"}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {/* Threshold */}
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="silence-threshold-slider"
                className="text-[12px] font-medium text-[var(--ac-text-strong)]"
              >
                Threshold
              </label>
              <span className="font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
                {config.threshold_db} dB
              </span>
            </div>
            <input
              id="silence-threshold-slider"
              type="range"
              min="-55"
              max="-15"
              step="1"
              value={config.threshold_db}
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  threshold_db: parseFloat(e.target.value),
                })
              }
              className="ac-range w-full"
            />
            <span className="text-[10.5px] leading-[1.2] text-[var(--ac-text-faint)]">
              Audio floor treated as silence
            </span>
          </div>

          {/* Minimum Silence Duration */}
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="min-silence-slider"
                className="text-[12px] font-medium text-[var(--ac-text-strong)]"
              >
                Min silence
              </label>
              <span className="font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
                {config.min_silence_duration.toFixed(2)} s
              </span>
            </div>
            <input
              id="min-silence-slider"
              type="range"
              min="0.1"
              max="2.0"
              step="0.05"
              value={config.min_silence_duration}
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  min_silence_duration: parseFloat(e.target.value),
                })
              }
              className="ac-range w-full"
            />
            <span className="text-[10.5px] leading-[1.2] text-[var(--ac-text-faint)]">
              Shortest pause to detect
            </span>
          </div>

          {/* Speech Padding */}
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="speech-padding-slider"
                className="text-[12px] font-medium text-[var(--ac-text-strong)]"
              >
                Speech padding
              </label>
              <span className="font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
                {Math.round(config.padding * 1000)} ms
              </span>
            </div>
            <input
              id="speech-padding-slider"
              type="range"
              min="0.05"
              max="0.5"
              step="0.025"
              value={config.padding}
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  padding: parseFloat(e.target.value),
                })
              }
              className="ac-range w-full"
            />
            <span className="text-[10.5px] leading-[1.2] text-[var(--ac-text-faint)]">
              Buffer preserved around speech
            </span>
          </div>
        </div>
      </section>

      {/* Output Summary Section */}
      <section className="px-4 py-2.5">
        <div className="mb-1.5 text-[11px] font-medium text-[var(--ac-text)]">
          Output
        </div>

        <dl className="space-y-1 text-[12px] leading-[1.3]">
          <div className="flex items-center justify-between">
            <dt className="text-[var(--ac-text)]">Original</dt>
            <dd className="font-mono tabular-nums text-[var(--ac-text)]">
              {formatDuration(totalDuration)}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-[var(--ac-text)]">Edited</dt>
            <dd className="font-mono font-medium tabular-nums text-[var(--ac-text-strong)]">
              {formatDuration(resultingDuration)}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-[var(--ac-text)]">Time saved</dt>
            <dd
              className={`font-mono tabular-nums ${
                timeSaved > 0
                  ? "text-[var(--ac-success-text)]"
                  : "text-[var(--ac-text-faint)]"
              }`}
            >
              {formatDuration(timeSaved)} ({percentSaved.toFixed(0)}%)
            </dd>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-[var(--ac-line-faint)]">
            <dt className="text-[var(--ac-text)]">Segments</dt>
            <dd className="font-mono text-[11px] tabular-nums text-[var(--ac-text)]">
              {silenceCount} silence · {speechCount} speech
            </dd>
          </div>
        </dl>
      </section>
    </aside>
  );
};
