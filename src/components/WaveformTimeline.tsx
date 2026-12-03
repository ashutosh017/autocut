import React, { useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import { Interval, ProcessingMode } from "../types";

interface WaveformTimelineProps {
  waveform: number[];
  waveformPeakLevel?: number;
  intervals: Interval[];
  totalDuration: number;
  currentTime: number;
  mode: ProcessingMode;
  speedMultiplier: number;
  thresholdDb: number;
  isAnalyzing?: boolean;
  onSeek: (time: number) => void;
  onToggleInterval: (intervalId: string) => void;
  onAdjustBoundary: (
    leftIntervalId: string,
    rightIntervalId: string,
    newBoundaryTime: number
  ) => void;
}

type DragState =
  | { kind: "scrub"; startX: number; didDrag: boolean; intervalId: string | null }
  | { kind: "ruler" }
  | { kind: "boundary"; leftId: string; rightId: string };

const MIN_ZOOM = 1;
const MAX_ZOOM = 20;
const TICK_CANDIDATES = [0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

function pickTickStep(pixelsPerSecond: number): number {
  if (pixelsPerSecond <= 0) return 5;
  const minPxPerTick = 72;
  for (const step of TICK_CANDIDATES) {
    if (step * pixelsPerSecond >= minPxPerTick) {
      return step;
    }
  }
  return 300;
}

export const WaveformTimeline: React.FC<WaveformTimelineProps> = ({
  waveform,
  waveformPeakLevel = 1.0,
  intervals,
  totalDuration,
  currentTime,
  mode,
  speedMultiplier,
  thresholdDb,
  isAnalyzing = false,
  onSeek,
  onToggleInterval,
  onAdjustBoundary,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const [isExpanded, setIsExpanded] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 104 });
  const drawWaveformRef = useRef<() => void>(() => {});

  const waveHeight = isExpanded ? 176 : 104;
  const rulerHeight = 24;
  const trackHeight = waveHeight + rulerHeight;

  const formatTime = (seconds: number) => {
    const clamped = Math.max(0, seconds);
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const ms = Math.floor((clamped % 1) * 10);
    return `${mins}:${secs.toString().padStart(2, "0")}.${ms}`;
  };

  const formatTick = (seconds: number, step: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (step < 1) {
      return `${mins}:${secs.toFixed(1).padStart(4, "0")}`;
    }
    return `${mins}:${Math.floor(secs).toString().padStart(2, "0")}`;
  };

  const clientXToTime = (clientX: number): number => {
    if (!trackRef.current || totalDuration <= 0) return 0;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))
    );
    return ratio * totalDuration;
  };

  // Track visible viewport dimensions for sticky HiDPI canvas
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewportSize({
        width: Math.max(1, el.clientWidth),
        height: waveHeight,
      });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [waveHeight]);

  // Keep scrollLeft clamped when zooming out
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const maxScroll = Math.max(0, vp.scrollWidth - vp.clientWidth);
    if (vp.scrollLeft > maxScroll) {
      vp.scrollLeft = maxScroll;
    }
    drawWaveformRef.current();
  }, [zoom, viewportSize.width]);

  // Auto-scroll smoothly when playhead approaches viewport edge during playback
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || zoom <= 1 || totalDuration <= 0 || dragRef.current) return;
    const trackW = vp.clientWidth * zoom;
    const playheadX = (currentTime / totalDuration) * trackW;
    const margin = Math.min(80, vp.clientWidth * 0.15);
    if (playheadX < vp.scrollLeft + margin) {
      vp.scrollLeft = Math.max(0, playheadX - margin);
      drawWaveformRef.current();
    } else if (playheadX > vp.scrollLeft + vp.clientWidth - margin) {
      vp.scrollLeft = Math.min(
        trackW - vp.clientWidth,
        playheadX - vp.clientWidth + margin
      );
      drawWaveformRef.current();
    }
  }, [currentTime, totalDuration, zoom]);

  const applyZoom = (nextZoomRaw: number, anchorRatio?: number) => {
    const vp = viewportRef.current;
    const prevZoom = zoomRef.current;
    const nextZoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, Number(nextZoomRaw.toFixed(2)))
    );
    zoomRef.current = nextZoom;
    if (!vp || viewportSize.width <= 0) {
      setZoom(nextZoom);
      return;
    }

    const oldTrackW = viewportSize.width * prevZoom;
    const ratio =
      anchorRatio ??
      (totalDuration > 0
        ? currentTime / totalDuration
        : (vp.scrollLeft + vp.clientWidth / 2) / Math.max(1, oldTrackW));
    const anchorInViewport = ratio * oldTrackW - vp.scrollLeft;

    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (!viewportRef.current) return;
      const newTrackW = viewportRef.current.clientWidth * nextZoom;
      const targetScroll = Math.max(
        0,
        Math.min(
          newTrackW - viewportRef.current.clientWidth,
          ratio * newTrackW - anchorInViewport
        )
      );
      viewportRef.current.scrollLeft = targetScroll;
      drawWaveformRef.current();
    });
  };

  // Draw crisp visible slice of waveform directly from current DOM scrollLeft
  const drawWaveform = () => {
    const canvas = canvasRef.current;
    const vp = viewportRef.current;
    if (!canvas || viewportSize.width <= 0 || waveHeight <= 0) return;

    const currentScrollLeft = vp ? vp.scrollLeft : 0;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(viewportSize.width * dpr);
    const targetH = Math.floor(waveHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, viewportSize.width, waveHeight);

    const viewW = viewportSize.width;
    const h = waveHeight;
    const midY = h / 2;
    const trackW = Math.max(1, viewW * zoom);

    // Subtle center axis
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(viewW, midY);
    ctx.stroke();

    // Crisp spaced bars; RMS pooling prevents gaps from smearing together
    const barStep = zoom >= 3 ? 4 : 3;
    const barWidth = zoom >= 3 ? 2.5 : 2;
    const barCount = Math.max(1, Math.floor(viewW / barStep));
    const maxHalfBar = h * 0.40;

    if (waveform.length > 0 && totalDuration > 0) {
      for (let i = 0; i < barCount; i++) {
        const viewX = i * barStep;
        const trackX0 = currentScrollLeft + viewX;
        const trackX1 = trackX0 + barWidth;
        const t0 = (trackX0 / trackW) * totalDuration;
        const t1 = (trackX1 / trackW) * totalDuration;
        const barTime = (t0 + t1) * 0.5;

        const startIdx = Math.max(
          0,
          Math.min(
            waveform.length - 1,
            Math.floor((t0 / totalDuration) * waveform.length)
          )
        );
        const endIdx = Math.max(
          startIdx + 1,
          Math.min(
            waveform.length,
            Math.ceil((t1 / totalDuration) * waveform.length)
          )
        );

        let sumSq = 0;
        let sampleCount = 0;
        for (let k = startIdx; k < endIdx; k++) {
          const v = waveform[k];
          sumSq += v * v;
          sampleCount++;
        }
        const level = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0.02;

        const interval = intervals.find(
          (iv) => barTime >= iv.start && barTime <= iv.end
        );
        const isSilence = interval?.is_silence ?? false;
        const isPlayed = barTime <= currentTime;

        if (isSilence) {
          ctx.fillStyle =
            mode === "drop"
              ? isPlayed
                ? "rgba(255, 255, 255, 0.22)"
                : "rgba(255, 255, 255, 0.11)"
              : isPlayed
              ? "rgba(229, 169, 59, 0.55)"
              : "rgba(229, 169, 59, 0.30)";
        } else {
          ctx.fillStyle = isPlayed ? "#48c796" : "#2c936c";
        }

        const halfH = level <= 0.03 ? 1.5 : Math.max(2, level * maxHalfBar);
        const y = midY - halfH;
        const barH = halfH * 2;
        const radius = Math.min(barWidth / 2, barH / 2);

        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(viewX, y, barWidth, barH, radius);
        } else {
          ctx.rect(viewX, y, barWidth, barH);
        }
        ctx.fill();
      }
    }

    // Silence threshold reference line matching backend normalization scale
    const thresholdAmp = Math.pow(10, thresholdDb / 20);
    const peakRef = Math.max(0.01, waveformPeakLevel || 1.0);
    const norm = Math.min(1, Math.max(0, thresholdAmp / peakRef));
    const threshCurve =
      norm < 0.015
        ? 0.02
        : Math.min(
            1,
            Math.max(0.02, 0.02 + 0.98 * Math.pow((norm - 0.015) / 0.985, 0.68))
          );
    const threshOffset = threshCurve * maxHalfBar;

    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.20)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY - threshOffset);
    ctx.lineTo(viewW, midY - threshOffset);
    ctx.moveTo(0, midY + threshOffset);
    ctx.lineTo(viewW, midY + threshOffset);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  };

  drawWaveformRef.current = drawWaveform;

  useEffect(() => {
    drawWaveform();
  }, [
    waveform,
    waveformPeakLevel,
    intervals,
    totalDuration,
    currentTime,
    mode,
    thresholdDb,
    viewportSize,
    waveHeight,
    zoom,
  ]);

  // Global pointer drag handling for scrubbing, ruler seeking, and interval edge resizing
  useEffect(() => {
    const handleWindowMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      const time = clientXToTime(e.clientX);
      if (drag.kind === "ruler") {
        onSeek(time);
      } else if (drag.kind === "scrub") {
        if (Math.abs(e.clientX - drag.startX) >= 4) {
          drag.didDrag = true;
        }
        if (drag.didDrag) {
          onSeek(time);
        }
      } else if (drag.kind === "boundary") {
        onAdjustBoundary(drag.leftId, drag.rightId, time);
      }
    };

    const handleWindowUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;

      if (drag.kind === "scrub" && !drag.didDrag && drag.intervalId) {
        onToggleInterval(drag.intervalId);
      }
    };

    window.addEventListener("pointermove", handleWindowMove);
    window.addEventListener("pointerup", handleWindowUp);
    window.addEventListener("pointercancel", handleWindowUp);
    return () => {
      window.removeEventListener("pointermove", handleWindowMove);
      window.removeEventListener("pointerup", handleWindowUp);
      window.removeEventListener("pointercancel", handleWindowUp);
    };
  });

  const trackWidthPx = Math.max(1, viewportSize.width * zoom);
  const rulerTicks = useMemo(() => {
    if (totalDuration <= 0 || trackWidthPx <= 1) return [];
    const pxPerSec = trackWidthPx / totalDuration;
    const step = pickTickStep(pxPerSec);
    const ticks: { time: number; leftPct: number; label: string }[] = [];
    for (let t = 0; t <= totalDuration + 0.001; t += step) {
      ticks.push({
        time: t,
        leftPct: Math.min(100, (t / totalDuration) * 100),
        label: formatTick(t, step),
      });
    }
    return ticks;
  }, [totalDuration, trackWidthPx]);

  const playheadPercent =
    totalDuration > 0
      ? Math.max(0, Math.min(100, (currentTime / totalDuration) * 100))
      : 0;

  return (
    <section
      aria-label="Timeline"
      className="flex w-full flex-col border-t border-[var(--ac-line)] bg-[var(--ac-canvas)] select-none"
    >
      {/* Docked Timeline Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-4 border-b border-[var(--ac-line-faint)] px-4">
        <div className="flex min-w-0 items-center gap-4 text-[11px] leading-none">
          <div className="flex items-center gap-3 text-[var(--ac-text)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[2px] bg-[var(--ac-speech)]" />
              <span>Speech</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-[2px] ${
                  mode === "drop" ? "bg-[var(--ac-cut)]" : "bg-[var(--ac-ff)]"
                }`}
              />
              <span>{mode === "drop" ? "Cut" : `${speedMultiplier}×`}</span>
            </span>
          </div>

          <span className="hidden md:inline text-[var(--ac-text-faint)]">
            Click segment to toggle · Drag boundary to trim
          </span>

          {isAnalyzing && (
            <span className="inline-flex items-center gap-1.5 text-[var(--ac-text)]">
              <span className="ac-spinner !h-3 !w-3" aria-hidden />
              <span>Updating…</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden sm:inline font-mono text-[11px] leading-none tabular-nums text-[var(--ac-text-faint)]">
            Gate {thresholdDb} dB
          </span>

          <div className="h-3.5 w-px bg-[var(--ac-line)] hidden sm:block" />

          {/* Zoom Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="timeline-zoom-out"
              onClick={() => applyZoom(zoomRef.current / 1.5)}
              disabled={zoom <= MIN_ZOOM}
              title="Zoom out timeline"
              aria-label="Zoom out timeline"
              className="flex shrink-0 items-center justify-center rounded-[5px] p-1 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)] disabled:opacity-35"
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            <input
              type="range"
              data-testid="timeline-zoom-slider"
              aria-label="Timeline zoom"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.25}
              value={zoom}
              onChange={(e) => applyZoom(parseFloat(e.target.value))}
              className="ac-range w-20 sm:w-24"
            />

            <button
              type="button"
              data-testid="timeline-zoom-in"
              onClick={() => applyZoom(zoomRef.current * 1.5)}
              disabled={zoom >= MAX_ZOOM}
              title="Zoom in timeline"
              aria-label="Zoom in timeline"
              className="flex shrink-0 items-center justify-center rounded-[5px] p-1 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)] disabled:opacity-35"
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            <span
              data-testid="timeline-zoom-value"
              className="w-9 text-right font-mono text-[11px] leading-none tabular-nums text-[var(--ac-text)]"
            >
              {zoom.toFixed(1)}×
            </span>

            {zoom > 1 && (
              <button
                type="button"
                data-testid="timeline-zoom-fit"
                onClick={() => applyZoom(1)}
                title="Fit entire video to timeline"
                className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--ac-line)] bg-[var(--ac-surface)] px-1.5 py-0.5 text-[10px] font-medium leading-[1.2] text-[var(--ac-text)] transition-colors hover:text-[var(--ac-text-strong)]"
              >
                <RotateCcw className="h-2.5 w-2.5" strokeWidth={1.75} />
                <span>Fit</span>
              </button>
            )}
          </div>

          <div className="h-3.5 w-px bg-[var(--ac-line)]" />

          {/* Expand Waveform Height Toggle */}
          <button
            type="button"
            data-testid="timeline-expand-btn"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? "Compact waveform height" : "Expand waveform height"}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-[5px] border px-2 py-1 text-[11px] font-medium leading-[1.2] transition-colors ${
              isExpanded
                ? "border-[var(--ac-line-strong)] bg-[var(--ac-raised)] text-[var(--ac-text-strong)]"
                : "border-[var(--ac-line)] bg-[var(--ac-surface)] text-[var(--ac-text)] hover:border-[var(--ac-line-strong)] hover:text-[var(--ac-text-strong)]"
            }`}
          >
            {isExpanded ? (
              <Minimize2 className="h-3 w-3" strokeWidth={1.75} />
            ) : (
              <Maximize2 className="h-3 w-3" strokeWidth={1.75} />
            )}
            <span>{isExpanded ? "Compact" : "Expand"}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Timeline Viewport */}
      <div
        ref={viewportRef}
        data-testid="timeline-scroll-viewport"
        onScroll={() => drawWaveformRef.current()}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
            const rect = e.currentTarget.getBoundingClientRect();
            const cursorRatio = trackRef.current
              ? Math.max(
                  0,
                  Math.min(
                    1,
                    (e.clientX - trackRef.current.getBoundingClientRect().left) /
                      Math.max(1, trackRef.current.getBoundingClientRect().width)
                  )
                )
              : (e.clientX - rect.left) / Math.max(1, rect.width);
            applyZoom(zoomRef.current * factor, cursorRatio);
          }
        }}
        className="relative w-full overflow-x-auto overflow-y-hidden bg-[var(--ac-well)]"
      >
        {/* Expandable Inner Track */}
        <div
          ref={trackRef}
          data-testid="waveform-timeline"
          style={{ width: `${zoom * 100}%`, height: `${trackHeight}px` }}
          onMouseMove={(e) => setHoverTime(clientXToTime(e.clientX))}
          onMouseLeave={() => setHoverTime(null)}
          className="group relative min-w-full cursor-crosshair overflow-x-clip"
        >
          {/* Time Ruler Strip */}
          <div
            data-testid="timeline-ruler"
            style={{ height: `${rulerHeight}px` }}
            onPointerDown={(e) => {
              dragRef.current = { kind: "ruler" };
              onSeek(clientXToTime(e.clientX));
            }}
            className="relative z-20 w-full cursor-ew-resize border-b border-[var(--ac-line)] bg-[var(--ac-chrome)]"
            title="Click or drag to scrub playhead"
          >
            {rulerTicks.map((tick, idx) => (
              <div
                key={idx}
                style={{ left: `${tick.leftPct}%` }}
                className="pointer-events-none absolute bottom-0 top-0 flex items-center border-l border-[var(--ac-line)] pl-1.5"
              >
                <span className="font-mono text-[10px] leading-none tabular-nums text-[var(--ac-text-faint)]">
                  {tick.label}
                </span>
              </div>
            ))}
          </div>

          {/* Waveform Body Area */}
          <div
            style={{ height: `${waveHeight}px` }}
            onPointerDown={() => {
              dragRef.current = {
                kind: "scrub",
                startX: 0,
                didDrag: false,
                intervalId: null,
              };
            }}
            className="relative w-full"
          >
            {/* Sticky Viewport-Sized HiDPI Waveform Canvas */}
            <div
              style={{ width: `${viewportSize.width}px`, height: `${waveHeight}px` }}
              className="pointer-events-none sticky left-0 top-0 z-0"
            >
              <canvas
                ref={canvasRef}
                data-testid="waveform-canvas"
                className="block h-full w-full"
              />
            </div>

            {/* Intervals Overlay across Full Track */}
            <div className="pointer-events-none absolute inset-0 z-10 h-full w-full">
              {intervals.map((interval, idx) => {
                const leftPercent =
                  totalDuration > 0 ? (interval.start / totalDuration) * 100 : 0;
                const widthPercent =
                  totalDuration > 0
                    ? ((interval.end - interval.start) / totalDuration) * 100
                    : 0;
                const pixelWidth = (widthPercent / 100) * trackWidthPx;
                const dur = interval.end - interval.start;
                const isCut = interval.is_silence && mode === "drop";
                const nextInterval = intervals[idx + 1];

                return (
                  <React.Fragment key={interval.id}>
                    <div
                      data-testid={`interval-${interval.id}`}
                      style={{
                        left: `${leftPercent}%`,
                        width: `${widthPercent}%`,
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = {
                          kind: "scrub",
                          startX: e.clientX,
                          didDrag: false,
                          intervalId: interval.id,
                        };
                      }}
                      title={`${
                        interval.is_silence ? "Silence" : "Speech"
                      } (${dur.toFixed(2)}s) — Click to toggle, drag to scrub`}
                      className={`pointer-events-auto absolute bottom-0 top-0 flex cursor-pointer flex-col justify-between overflow-hidden border-r border-[var(--ac-well)]/80 px-1.5 py-1 transition-colors duration-150 ${
                        interval.is_silence
                          ? isCut
                            ? "ac-cut-hatch hover:bg-[rgba(217,83,79,0.16)] border-t-2 border-t-[var(--ac-cut)]/75"
                            : "bg-[var(--ac-ff-soft)] hover:bg-[rgba(229,169,59,0.15)] border-t-2 border-t-[var(--ac-ff)]/75"
                          : "bg-transparent hover:bg-white/[0.03] border-t-2 border-t-[var(--ac-speech)]/65"
                      }`}
                    >
                      {interval.is_silence && pixelWidth >= 42 ? (
                        <span
                          className={`font-mono text-[10px] font-medium leading-none tracking-tight ${
                            isCut
                              ? "text-[var(--ac-cut-text)]"
                              : "text-[var(--ac-ff-text)]"
                          }`}
                        >
                          {isCut ? "Cut" : `${speedMultiplier}×`}
                        </span>
                      ) : (
                        <span />
                      )}

                      {pixelWidth >= 34 && (
                        <span className="font-mono text-[10px] leading-none tabular-nums text-[var(--ac-text-faint)]">
                          {dur.toFixed(1)}s
                        </span>
                      )}
                    </div>

                    {/* Draggable Boundary Resize Handle */}
                    {nextInterval && totalDuration > 0 && (
                      <div
                        data-testid={`boundary-handle-${idx}`}
                        style={{
                          left: `${(interval.end / totalDuration) * 100}%`,
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragRef.current = {
                            kind: "boundary",
                            leftId: interval.id,
                            rightId: nextInterval.id,
                          };
                        }}
                        title="Drag to adjust interval boundary"
                        className="group/handle pointer-events-auto absolute bottom-0 top-0 z-20 -ml-[5px] flex w-2.5 cursor-ew-resize items-center justify-center"
                      >
                        <div className="h-7 w-[2px] rounded-full bg-transparent transition-colors group-hover/handle:bg-[var(--ac-text-strong)]" />
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Hover Guide */}
          {hoverTime !== null && totalDuration > 0 && (
            <div
              style={{ left: `${(hoverTime / totalDuration) * 100}%` }}
              className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-white/25"
            >
              <div className="pointer-events-none absolute left-1.5 top-7 rounded-[4px] border border-[var(--ac-line-strong)] bg-[var(--ac-chrome)]/95 px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-[var(--ac-text-strong)]">
                {formatTime(hoverTime)}
              </div>
            </div>
          )}

          {/* Crisp Precision Playhead */}
          <div
            style={{ left: `${playheadPercent}%` }}
            className="pointer-events-none absolute bottom-0 top-0 z-30 w-[1.5px] bg-[var(--ac-accent)]"
          >
            <div className="absolute -left-[3.25px] bottom-[calc(100%-24px)] h-1.5 w-2 rounded-t-[1px] bg-[var(--ac-accent)]" />
          </div>
        </div>
      </div>
    </section>
  );
};
