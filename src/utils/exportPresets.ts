import { ExportQuality, Interval, MediaInfo, ProcessingMode } from "../types";

export interface QualityPresetMeta {
  id: ExportQuality;
  label: string;
  resolutionTag: string;
  description: string;
  maxShortSide: number | null;
  bpp: number;
  minBps: number;
  maxBps: number;
  audioKbps: number;
  isSourceTier: boolean;
}

export const EXPORT_QUALITY_PRESETS: QualityPresetMeta[] = [
  {
    id: "fast",
    label: "Fast",
    resolutionTag: "720p · Draft",
    description: "Smallest file, quick encode",
    maxShortSide: 720,
    bpp: 0.08,
    minBps: 800_000,
    maxBps: 3_500_000,
    audioKbps: 128,
    isSourceTier: false,
  },
  {
    id: "balanced",
    label: "Balanced",
    resolutionTag: "1080p · Recommended",
    description: "Crisp HD, fast render",
    maxShortSide: 1080,
    bpp: 0.11,
    minBps: 1_500_000,
    maxBps: 7_500_000,
    audioKbps: 160,
    isSourceTier: false,
  },
  {
    id: "high",
    label: "High",
    resolutionTag: "Original Res",
    description: "High fidelity output",
    maxShortSide: null,
    bpp: 0.15,
    minBps: 2_500_000,
    maxBps: 16_000_000,
    audioKbps: 192,
    isSourceTier: false,
  },
  {
    id: "source",
    label: "Source Max",
    resolutionTag: "Original · Max",
    description: "Maximum bitrate",
    maxShortSide: null,
    bpp: 0.22,
    minBps: 4_000_000,
    maxBps: 35_000_000,
    audioKbps: 256,
    isSourceTier: true,
  },
];

function roundEven(val: number): number {
  return Math.max(2, Math.round(val / 2) * 2);
}

/**
 * Mirrors backend `compute_output_dimensions` so estimated resolution matches exported output.
 */
export function computeOutputDimensions(
  srcW: number,
  srcH: number,
  maxShortSide: number | null
): { width: number; height: number } {
  const w = Math.max(2, srcW);
  const h = Math.max(2, srcH);
  const shortSide = Math.min(w, h);
  if (maxShortSide !== null && shortSide > maxShortSide) {
    const scale = maxShortSide / shortSide;
    return {
      width: roundEven(w * scale),
      height: roundEven(h * scale),
    };
  }
  return {
    width: Math.max(2, w & ~1),
    height: Math.max(2, h & ~1),
  };
}

export interface EstimatedExportStats {
  width: number;
  height: number;
  outputDuration: number;
  estimatedBytes: number;
  videoBitrateBps: number;
  audioBitrateBps: number;
  sizeDeltaPercent: number | null;
}

/**
 * Instantly estimates exported file dimensions, duration, and byte size from media metadata.
 */
export function estimateExportStats(
  quality: ExportQuality,
  mediaInfo: MediaInfo,
  intervals: Interval[],
  mode: ProcessingMode,
  speedMultiplier: number
): EstimatedExportStats {
  const preset =
    EXPORT_QUALITY_PRESETS.find((p) => p.id === quality) ?? EXPORT_QUALITY_PRESETS[1];
  const speed = speedMultiplier > 0 ? speedMultiplier : 8.0;

  const outputDuration = intervals.reduce((acc, interval) => {
    const dur = interval.end - interval.start;
    if (dur <= 0.005) return acc;
    if (!interval.is_silence) return acc + dur;
    return mode === "drop" ? acc : acc + dur / speed;
  }, 0);

  const { width, height } = computeOutputDimensions(
    mediaInfo.width,
    mediaInfo.height,
    preset.maxShortSide
  );

  const fps = Math.max(1, Math.min(120, mediaInfo.fps || 30));
  const baseBps = Math.round(width * height * fps * preset.bpp);
  const cap = Math.max(preset.minBps, Math.min(preset.maxBps, baseBps));

  const effectiveSrcBps =
    mediaInfo.bitrate > 0
      ? mediaInfo.bitrate
      : mediaInfo.size_bytes > 0 && mediaInfo.duration > 0
      ? Math.round((mediaInfo.size_bytes * 8) / mediaInfo.duration)
      : 0;
  const srcVideoBps =
    effectiveSrcBps > 0 ? Math.floor((effectiveSrcBps * 9) / 10) : null;

  let videoBitrateBps: number;
  if (preset.isSourceTier) {
    videoBitrateBps =
      srcVideoBps !== null
        ? Math.max(500_000, Math.min(35_000_000, Math.floor((srcVideoBps * 110) / 100)))
        : cap;
  } else {
    videoBitrateBps =
      srcVideoBps !== null ? Math.max(400_000, Math.min(cap, srcVideoBps)) : cap;
  }

  const audioBitrateBps = mediaInfo.audio_channels > 0 ? preset.audioKbps * 1000 : 0;
  const totalBps = videoBitrateBps + audioBitrateBps;
  // Add ~2% MP4/MOV muxing container overhead
  const estimatedBytes = Math.max(0, Math.round((totalBps / 8) * outputDuration * 1.02));

  const sizeDeltaPercent =
    mediaInfo.size_bytes > 0
      ? ((mediaInfo.size_bytes - estimatedBytes) / mediaInfo.size_bytes) * 100
      : null;

  return {
    width,
    height,
    outputDuration,
    estimatedBytes,
    videoBitrateBps,
    audioBitrateBps,
    sizeDeltaPercent,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDurationCompact(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}m ${secs}s`;
}
