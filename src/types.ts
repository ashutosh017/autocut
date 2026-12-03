export interface MediaInfo {
  duration: f64;
  width: number;
  height: number;
  fps: number;
  format_name: string;
  codec_name: string;
  audio_codec: string;
  audio_channels: number;
  sample_rate: number;
  size_bytes: number;
  bitrate: number;
}

export type f64 = number;

export interface Interval {
  id: string;
  start: number;
  end: number;
  is_silence: boolean;
  speed: number;
  mute_audio: boolean;
}

export interface SilenceConfig {
  threshold_db: number;
  min_silence_duration: number;
  padding: number;
}

export interface AnalysisResult {
  media_info: MediaInfo;
  intervals: Interval[];
  waveform: number[];
  waveform_peak_level?: number;
  total_duration: number;
  silence_duration: number;
  speech_duration: number;
}

export type ExportQuality = "fast" | "balanced" | "high" | "source";

export interface ExportOptions {
  input_path: string;
  output_path: string;
  mode: "drop" | "fast_forward";
  speed_multiplier: number;
  intervals: Interval[];
  quality: ExportQuality;
}

export interface ExportProgress {
  percent: number;
  current_time: number;
  total_time: number;
  fps: number;
  speed: string;
  finished: boolean;
  cancelled?: boolean;
  error?: string | null;
}

export type ProcessingMode = "drop" | "fast_forward";
