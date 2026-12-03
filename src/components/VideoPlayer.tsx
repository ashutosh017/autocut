import React, { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  SkipBack,
  SkipForward,
  AlertTriangle,
} from "lucide-react";
import { Interval, ProcessingMode } from "../types";

interface VideoPlayerProps {
  videoSrc: string;
  intervals: Interval[];
  mode: ProcessingMode;
  speedMultiplier: number;
  currentTime: number;
  totalDuration?: number;
  isPlaying: boolean;
  onTimeUpdate: (time: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onJumpPrev?: () => void;
  onJumpNext?: () => void;
  seekTime: number | null;
  onSeekComplete: () => void;
}

function formatTransportTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped % 1) * 10);
  return `${mins}:${secs.toString().padStart(2, "0")}.${tenths}`;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  videoSrc,
  intervals,
  mode,
  speedMultiplier,
  currentTime,
  totalDuration = 0,
  isPlaying,
  onTimeUpdate,
  onPlayingChange,
  onJumpPrev,
  onJumpNext,
  seekTime,
  onSeekComplete,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const activeSpeedRef = useRef(1.0);
  const [isMuted, setIsMuted] = useState(false);
  const [activeSpeed, setActiveSpeed] = useState(1.0);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setMediaError(null);
    activeSpeedRef.current = 1.0;
    setActiveSpeed(1.0);
  }, [videoSrc]);

  // Handle external seek requests from timeline
  useEffect(() => {
    if (seekTime !== null && videoRef.current) {
      videoRef.current.currentTime = seekTime;
      onTimeUpdate(seekTime);
      onSeekComplete();
    }
  }, [seekTime, onSeekComplete, onTimeUpdate]);

  // Sync play/pause state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (isPlaying && video.paused) {
      if (mode === "drop") {
        const cur = video.currentTime;
        const hit = intervals.find((i) => cur >= i.start && cur < i.end);
        if (hit && hit.is_silence) {
          const nextSpeech = intervals.find(
            (i) => !i.is_silence && i.start >= hit.end - 0.01
          );
          if (nextSpeech) {
            video.currentTime = nextSpeech.start;
          }
        }
      }
      video.play().catch((err) => {
        console.error("Video play() failed:", err);
        onPlayingChange(false);
      });
    } else if (!isPlaying && !video.paused) {
      video.pause();
    }
  }, [isPlaying, mode, intervals, onPlayingChange]);

  // Non-destructive Edit Decision List (EDL) execution loop
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let animId = 0;

    const updateSpeed = (target: number) => {
      if (video.playbackRate !== target) {
        video.playbackRate = target;
      }
      if (activeSpeedRef.current !== target) {
        activeSpeedRef.current = target;
        setActiveSpeed(target);
      }
    };

    const checkEdl = () => {
      const curTime = video.currentTime;
      onTimeUpdate(curTime);

      const currentInterval = intervals.find(
        (i) => curTime >= i.start && curTime < i.end
      );

      if (currentInterval) {
        if (currentInterval.is_silence) {
          if (mode === "drop") {
            const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
            if (currentInterval.end >= dur - 0.05) {
              video.pause();
              onPlayingChange(false);
              return;
            }
            if (!video.seeking) {
              video.currentTime = currentInterval.end;
            }
            updateSpeed(1.0);
            if (video.muted !== isMuted) {
              video.muted = isMuted;
            }
          } else {
            const targetSpeed = Math.min(speedMultiplier, 16.0);
            updateSpeed(targetSpeed);
            if (!video.muted) {
              video.muted = true;
            }
          }
        } else {
          updateSpeed(1.0);
          if (video.muted !== isMuted) {
            video.muted = isMuted;
          }
        }
      }

      if (!video.paused) {
        animId = requestAnimationFrame(checkEdl);
      }
    };

    if (isPlaying) {
      animId = requestAnimationFrame(checkEdl);
    }

    return () => {
      cancelAnimationFrame(animId);
    };
  }, [
    isPlaying,
    intervals,
    mode,
    speedMultiplier,
    isMuted,
    onTimeUpdate,
    onPlayingChange,
  ]);

  const togglePlay = () => {
    if (!videoRef.current || mediaError) return;
    if (videoRef.current.paused) {
      onPlayingChange(true);
    } else {
      videoRef.current.pause();
      onPlayingChange(false);
    }
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    const newMuted = !isMuted;
    setIsMuted(newMuted);
    videoRef.current.muted = newMuted;
  };

  const toggleFullscreen = () => {
    if (!videoRef.current) return;
    if (!document.fullscreenElement) {
      videoRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleVideoError = () => {
    const code = videoRef.current?.error?.code;
    const reason =
      code === 4
        ? "Video source or codec is unsupported or blocked by WebView asset protocol."
        : code === 3
        ? "Video decoding failed for this file."
        : code === 2
        ? "Network/asset error while loading video file."
        : "Failed to load video playback stream.";
    setMediaError(reason);
    onPlayingChange(false);
  };

  const activeInterval = intervals.find(
    (i) => currentTime >= i.start && currentTime < i.end
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--ac-well)]">
      {/* Unobstructed Video Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
        <video
          ref={videoRef}
          src={videoSrc}
          preload="auto"
          playsInline
          onClick={togglePlay}
          onLoadedData={() => setMediaError(null)}
          onTimeUpdate={() => {
            if (videoRef.current) {
              onTimeUpdate(videoRef.current.currentTime);
            }
          }}
          onEnded={() => onPlayingChange(false)}
          onError={handleVideoError}
          className="max-h-full max-w-full cursor-pointer rounded-[4px] bg-black object-contain"
        />

        {/* Video Error Overlay */}
        {mediaError && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[var(--ac-well)]/95 p-6 text-center">
            <AlertTriangle
              className="mb-2.5 h-6 w-6 text-[var(--ac-ff)]"
              strokeWidth={1.75}
            />
            <p className="text-[13px] font-semibold text-[var(--ac-text-strong)]">
              Unable to render video preview
            </p>
            <p className="mt-1 max-w-sm text-[12px] text-[var(--ac-text)]">
              {mediaError}
            </p>
          </div>
        )}

        {/* Calm speed readout when fast-forwarding silence */}
        {activeSpeed > 1.0 && !mediaError && (
          <div className="pointer-events-none absolute right-5 top-5 rounded-[6px] border border-[var(--ac-line-strong)] bg-[var(--ac-chrome)]/90 px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-[var(--ac-ff-text)]">
            Fast-forward {activeSpeed}×
          </div>
        )}
      </div>

      {/* Integrated Transport Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--ac-line)] bg-[var(--ac-canvas)] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={toggleMute}
            title={isMuted ? "Unmute audio" : "Mute audio"}
            aria-label={isMuted ? "Unmute audio" : "Mute audio"}
            className="flex shrink-0 items-center justify-center rounded-[5px] p-1.5 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
          >
            {isMuted ? (
              <VolumeX className="h-3.5 w-3.5 text-[var(--ac-cut)]" strokeWidth={1.75} />
            ) : (
              <Volume2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
          </button>

          <span className="font-mono text-[12px] leading-none tabular-nums text-[var(--ac-text-strong)]">
            {formatTransportTime(currentTime)}
            <span className="mx-1.5 text-[var(--ac-text-faint)]">/</span>
            <span className="text-[var(--ac-text)]">
              {formatTransportTime(totalDuration)}
            </span>
          </span>

          {activeInterval && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] leading-none text-[var(--ac-text-faint)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeInterval.is_silence
                    ? mode === "drop"
                      ? "bg-[var(--ac-cut)]"
                      : "bg-[var(--ac-ff)]"
                    : "bg-[var(--ac-speech)]"
                }`}
              />
              <span>
                {activeInterval.is_silence
                  ? mode === "drop"
                    ? "Silence (skipped)"
                    : `Silence (${speedMultiplier}×)`
                  : "Speech"}
              </span>
            </span>
          )}
        </div>

        {/* Center Transport Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onJumpPrev}
            disabled={!onJumpPrev}
            title="Previous segment (⇧←)"
            aria-label="Previous segment"
            className="flex shrink-0 items-center justify-center rounded-[5px] p-1.5 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)] disabled:opacity-35"
          >
            <SkipBack className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={Boolean(mediaError)}
            title={isPlaying ? "Pause (Space)" : "Play (Space)"}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ac-text-strong)] text-[#09090b] transition-colors hover:bg-white disabled:opacity-40"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" strokeWidth={2} fill="currentColor" />
            ) : (
              <Play
                className="h-3.5 w-3.5 translate-x-[0.5px]"
                strokeWidth={2}
                fill="currentColor"
              />
            )}
          </button>

          <button
            type="button"
            onClick={onJumpNext}
            disabled={!onJumpNext}
            title="Next segment (⇧→)"
            aria-label="Next segment"
            className="flex shrink-0 items-center justify-center rounded-[5px] p-1.5 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)] disabled:opacity-35"
          >
            <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>

        {/* Right Speed + Fullscreen */}
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] leading-none tabular-nums text-[var(--ac-text-faint)]">
            {activeSpeed.toFixed(1)}×
          </span>
          <button
            type="button"
            onClick={toggleFullscreen}
            title="Fullscreen preview"
            aria-label="Fullscreen preview"
            className="flex shrink-0 items-center justify-center rounded-[5px] p-1.5 text-[var(--ac-icon)] transition-colors hover:bg-[var(--ac-hover)] hover:text-[var(--ac-text-strong)]"
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
};
