use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaInfo {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub format_name: String,
    pub codec_name: String,
    pub audio_codec: String,
    pub audio_channels: u32,
    pub sample_rate: u32,
    pub size_bytes: u64,
    pub bitrate: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Interval {
    pub id: String,
    pub start: f64,
    pub end: f64,
    pub is_silence: bool,
    pub speed: f64,
    pub mute_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SilenceConfig {
    pub threshold_db: f64,
    pub min_silence_duration: f64,
    pub padding: f64,
}

impl Default for SilenceConfig {
    fn default() -> Self {
        Self {
            threshold_db: -30.0,
            min_silence_duration: 0.5,
            padding: 0.2,
        }
    }
}

fn default_waveform_peak_level() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisResult {
    pub media_info: MediaInfo,
    pub intervals: Vec<Interval>,
    pub waveform: Vec<f32>,
    #[serde(default = "default_waveform_peak_level")]
    pub waveform_peak_level: f32,
    pub total_duration: f64,
    pub silence_duration: f64,
    pub speech_duration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportOptions {
    pub input_path: String,
    pub output_path: String,
    pub mode: String, // "drop" or "fast_forward"
    pub speed_multiplier: f64, // e.g. 8.0
    pub intervals: Vec<Interval>,
    #[serde(default)]
    pub quality: Option<String>, // "fast" | "balanced" | "high" | "source"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportProgress {
    pub percent: f64,
    pub current_time: f64,
    pub total_time: f64,
    pub fps: f64,
    pub speed: String,
    pub finished: bool,
    #[serde(default)]
    pub cancelled: bool,
    pub error: Option<String>,
}
