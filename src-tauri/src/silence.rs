use regex::Regex;
use serde_json::Value;
use crate::models::{MediaInfo, Interval, SilenceConfig, AnalysisResult};

/// Extracts media metadata from a video file using `ffprobe`.
pub fn probe_video(path: &str) -> Result<MediaInfo, String> {
    let output = crate::media_command("ffprobe")
        .args([
            "-v", "quiet",
            "-print_format", "json",
            "-show_format",
            "-show_streams",
            path,
        ])
        .output()
        .map_err(|e| format!("Failed to execute ffprobe: {}. Make sure ffprobe is installed.", e))?;

    if !output.status.success() {
        return Err(format!("ffprobe exited with error: {}", String::from_utf8_lossy(&output.stderr)));
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON output: {}", e))?;

    let format = json.get("format").ok_or("Missing format section in ffprobe output")?;
    let duration: f64 = format.get("duration")
        .and_then(|d| d.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);

    let format_name = format.get("format_name")
        .and_then(|f| f.as_str())
        .unwrap_or("unknown")
        .to_string();

    let size_bytes: u64 = format.get("size")
        .and_then(|s| s.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);

    let bitrate: u64 = format.get("bit_rate")
        .and_then(|b| b.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);

    let streams = json.get("streams")
        .and_then(|s| s.as_array())
        .ok_or("Missing streams array in ffprobe output")?;

    let mut width = 1920;
    let mut height = 1080;
    let mut fps = 30.0;
    let mut codec_name = "h264".to_string();
    let mut audio_codec = "none".to_string();
    let mut audio_channels = 0;
    let mut sample_rate = 0;
    let mut found_video = false;
    let mut found_audio = false;

    for stream in streams {
        let codec_type = stream.get("codec_type").and_then(|c| c.as_str()).unwrap_or("");
        if codec_type == "video" && !found_video {
            found_video = true;
            width = stream.get("width").and_then(|w| w.as_u64()).unwrap_or(1920) as u32;
            height = stream.get("height").and_then(|h| h.as_u64()).unwrap_or(1080) as u32;
            codec_name = stream.get("codec_name").and_then(|c| c.as_str()).unwrap_or("h264").to_string();
            
            if let Some(r_frame_rate) = stream.get("r_frame_rate").and_then(|r| r.as_str()) {
                let parts: Vec<&str> = r_frame_rate.split('/').collect();
                if parts.len() == 2 {
                    if let (Ok(num), Ok(den)) = (parts[0].parse::<f64>(), parts[1].parse::<f64>()) {
                        if den > 0.0 {
                            fps = num / den;
                        }
                    }
                }
            }
        } else if codec_type == "audio" && !found_audio {
            found_audio = true;
            audio_codec = stream.get("codec_name").and_then(|c| c.as_str()).unwrap_or("aac").to_string();
            audio_channels = stream.get("channels").and_then(|c| c.as_u64()).unwrap_or(2) as u32;
            sample_rate = stream.get("sample_rate")
                .and_then(|s| s.as_str())
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(44100);
        }
    }

    Ok(MediaInfo {
        duration,
        width,
        height,
        fps,
        format_name,
        codec_name,
        audio_codec,
        audio_channels,
        sample_rate,
        size_bytes,
        bitrate,
    })
}

/// Analyzes a video file to detect silence intervals, speech intervals, and waveform peaks.
pub fn analyze_media(path: &str, config: &SilenceConfig) -> Result<AnalysisResult, String> {
    let media_info = probe_video(path)?;
    let total_duration = media_info.duration;

    if total_duration <= 0.0 {
        return Err("Invalid video duration: 0 seconds".to_string());
    }

    let target_points = (total_duration * 50.0).round().clamp(1000.0, 12000.0) as usize;

    if media_info.audio_channels == 0 {
        let intervals = build_contiguous_intervals(&[], total_duration);
        return Ok(AnalysisResult {
            media_info,
            intervals,
            waveform: vec![0.02; target_points],
            waveform_peak_level: 1.0,
            total_duration,
            silence_duration: 0.0,
            speech_duration: total_duration,
        });
    }

    // 1. Run silencedetect filter via ffmpeg
    // Downmix channels (-ac 1) to evaluate combined energy across all channels
    let output = crate::media_command("ffmpeg")
        .args([
            "-i", path,
            "-vn",
            "-ac", "1",
            "-af", &format!("silencedetect=noise={}dB:d={}", config.threshold_db, config.min_silence_duration),
            "-f", "null",
            "-",
        ])
        .output()
        .map_err(|e| format!("Failed to run ffmpeg silence detection: {}", e))?;

    if !output.status.success() {
        return Err(format!(
            "FFmpeg silence detection failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let raw_silences = parse_silence_output(&stderr, total_duration);

    // 2. Apply speech padding to silence intervals
    let padded_silences = apply_padding(&raw_silences, config.padding, total_duration);

    // 3. Segment entire duration into contiguous Speech and Silence intervals
    let intervals = build_contiguous_intervals(&padded_silences, total_duration);

    // 4. Calculate total speech and silence durations
    let mut silence_duration = 0.0;
    let mut speech_duration = 0.0;
    for interval in &intervals {
        let dur = interval.end - interval.start;
        if interval.is_silence {
            silence_duration += dur;
        } else {
            speech_duration += dur;
        }
    }

    // 5. Generate duration-scaled audio waveform proxy data
    let (waveform, waveform_peak_level) = generate_waveform_peaks(path, target_points)
        .unwrap_or_else(|_| (vec![0.02; target_points], 1.0));

    Ok(AnalysisResult {
        media_info,
        intervals,
        waveform,
        waveform_peak_level,
        total_duration,
        silence_duration,
        speech_duration,
    })
}

struct RawSilence {
    start: f64,
    end: f64,
}

fn parse_silence_output(stderr: &str, total_duration: f64) -> Vec<RawSilence> {
    let re_start = Regex::new(r"silence_start:\s*([0-9.]+)").unwrap();
    let re_end = Regex::new(r"silence_end:\s*([0-9.]+)").unwrap();

    let mut silences = Vec::new();
    let mut current_start: Option<f64> = None;

    for line in stderr.lines() {
        if let Some(caps) = re_start.captures(line) {
            if let Ok(start) = caps[1].parse::<f64>() {
                current_start = Some(start);
            }
        }
        if let Some(caps) = re_end.captures(line) {
            if let Ok(end) = caps[1].parse::<f64>() {
                if let Some(start) = current_start.take() {
                    let clamped_end = end.min(total_duration);
                    if clamped_end > start {
                        silences.push(RawSilence { start, end: clamped_end });
                    }
                }
            }
        }
    }

    // If silence was detected until end of file without explicit silence_end
    if let Some(start) = current_start {
        if total_duration > start {
            silences.push(RawSilence { start, end: total_duration });
        }
    }

    silences
}

fn apply_padding(raw_silences: &[RawSilence], padding: f64, total_duration: f64) -> Vec<RawSilence> {
    let mut result = Vec::new();

    for s in raw_silences {
        // Speech before silence is extended by padding into silence.
        // Speech after silence starts padding seconds before silence ends.
        let new_start = if s.start <= 0.001 { 0.0 } else { s.start + padding };
        let new_end = if (s.end - total_duration).abs() <= 0.001 { total_duration } else { s.end - padding };

        if new_end > new_start {
            result.push(RawSilence {
                start: new_start.max(0.0),
                end: new_end.min(total_duration),
            });
        }
    }

    result
}

fn build_contiguous_intervals(silences: &[RawSilence], total_duration: f64) -> Vec<Interval> {
    let mut intervals = Vec::new();
    let mut current_pos = 0.0;
    let mut counter = 0;

    for s in silences {
        if s.start > current_pos + 0.01 {
            intervals.push(Interval {
                id: format!("interval_{}", counter),
                start: current_pos,
                end: s.start,
                is_silence: false,
                speed: 1.0,
                mute_audio: false,
            });
            counter += 1;
        }

        intervals.push(Interval {
            id: format!("interval_{}", counter),
            start: s.start,
            end: s.end,
            is_silence: true,
            speed: 8.0,
            mute_audio: true,
        });
        counter += 1;
        current_pos = s.end;
    }

    if current_pos < total_duration - 0.01 {
        intervals.push(Interval {
            id: format!("interval_{}", counter),
            start: current_pos,
            end: total_duration,
            is_silence: false,
            speed: 1.0,
            mute_audio: false,
        });
    }

    // Fallback: If no silence intervals were detected at all, the whole file is one speech interval
    if intervals.is_empty() && total_duration > 0.0 {
        intervals.push(Interval {
            id: "interval_0".to_string(),
            start: 0.0,
            end: total_duration,
            is_silence: false,
            speed: 1.0,
            mute_audio: false,
        });
    }

    intervals
}

fn generate_waveform_peaks(path: &str, target_points: usize) -> Result<(Vec<f32>, f32), String> {
    // Extract 16kHz 32-bit float mono PCM to pipe (matching ADR-0003 audio proxy)
    let output = crate::media_command("ffmpeg")
        .args([
            "-i", path,
            "-vn",
            "-ac", "1",
            "-ar", "16000",
            "-f", "f32le",
            "-",
        ])
        .output()
        .map_err(|e| format!("Failed to extract audio proxy for waveform: {}", e))?;

    if !output.status.success() {
        return Err("ffmpeg audio extraction failed".to_string());
    }

    let bytes = output.stdout;
    let total_samples = bytes.len() / 4;
    if total_samples == 0 || target_points == 0 {
        return Ok((vec![0.02; target_points], 1.0));
    }

    let mut levels = Vec::with_capacity(target_points);
    let mut max_level: f32 = 0.0;

    for i in 0..target_points {
        let start_sample = (i * total_samples) / target_points;
        let end_sample = (((i + 1) * total_samples) / target_points)
            .max(start_sample + 1)
            .min(total_samples);
        let mut sum_sq: f32 = 0.0;
        let mut abs_peak: f32 = 0.0;
        let mut count = 0;

        for s in start_sample..end_sample {
            let byte_idx = s * 4;
            if byte_idx + 4 <= bytes.len() {
                let sample_bytes: [u8; 4] = [
                    bytes[byte_idx],
                    bytes[byte_idx + 1],
                    bytes[byte_idx + 2],
                    bytes[byte_idx + 3],
                ];
                let val = f32::from_le_bytes(sample_bytes);
                let abs_val = val.abs();
                if abs_val > abs_peak {
                    abs_peak = abs_val;
                }
                sum_sq += val * val;
                count += 1;
            }
        }

        let rms = if count > 0 { (sum_sq / count as f32).sqrt() } else { 0.0 };
        let blended = 0.85 * rms + 0.15 * abs_peak;
        if blended > max_level {
            max_level = blended;
        }
        levels.push(blended);
    }

    if max_level <= 1e-6 {
        return Ok((vec![0.02; target_points], 1.0));
    }

    // Soft noise-floor suppression keeps silent gaps flat so speech bursts separate cleanly
    for p in &mut levels {
        let norm = (*p / max_level).clamp(0.0, 1.0);
        *p = if norm < 0.015 {
            0.02
        } else {
            (0.02 + 0.98 * ((norm - 0.015) / 0.985).powf(0.68)).clamp(0.02, 1.0)
        };
    }

    Ok((levels, max_level))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_silence_detection_on_sample() {
        let sample_path = "../test_sample.mp4";
        if std::path::Path::new(sample_path).exists() {
            let config = SilenceConfig::default();
            let result = analyze_media(sample_path, &config).expect("Analysis failed");
            assert!(result.total_duration > 9.5 && result.total_duration < 10.5);
            assert!(!result.intervals.is_empty());
            
            // Should have at least one silence interval
            let has_silence = result.intervals.iter().any(|i| i.is_silence);
            assert!(has_silence, "Expected silence interval to be detected in test_sample.mp4");
            println!("Detected {} intervals:", result.intervals.len());
            for i in &result.intervals {
                println!("  [{} - {}] silence: {}", i.start, i.end, i.is_silence);
            }
        }
    }

    #[test]
    fn analyze_media_on_modulated_sample() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("sample.mp4");
        let output = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=6:size=640x360:rate=30",
                "-f", "lavfi", "-i", "aevalsrc='0.7*sin(2*PI*300*t)*abs(sin(2*PI*2.2*t))*sin(2*PI*0.7*t)':s=48000:c=stereo:d=1.5",
                "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1.5",
                "-filter_complex", "[2:a][1:a][2:a][1:a]concat=n=4:v=0:a=1[aout]",
                "-map", "0:v", "-map", "[aout]",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(output.status.success());

        let result = analyze_media(input.to_str().unwrap(), &SilenceConfig::default())
            .expect("analyze_media failed");

        let min_peak = result.waveform.iter().copied().fold(f32::INFINITY, f32::min);
        let max_peak = result.waveform.iter().copied().fold(0.0_f32, f32::max);
        let speech_slice = &result.waveform[300..450];
        let distinct_speech_levels = speech_slice
            .iter()
            .map(|v| (v * 20.0).round() as i32)
            .collect::<std::collections::HashSet<_>>()
            .len();

        assert_eq!(result.waveform.len(), 1000);
        assert!(max_peak > 0.5, "waveform should show strong speech peaks, got {}", max_peak);
        assert!(min_peak <= 0.05, "waveform should show silent baseline, got {}", min_peak);
        assert!(distinct_speech_levels >= 4, "waveform should show modulated voice waves, got {} levels", distinct_speech_levels);
        assert!(result.intervals.iter().any(|i| i.is_silence), "should detect silence intervals");
        assert!(result.intervals.iter().any(|i| !i.is_silence), "should detect speech intervals");
    }

    #[test]
    fn analyze_media_handles_video_without_audio() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("silent_no_audio.mp4");
        let output = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=30",
                "-c:v", "libx264", "-pix_fmt", "yuv420p",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(output.status.success());

        let result = analyze_media(input.to_str().unwrap(), &SilenceConfig::default())
            .expect("analyze_media failed on video without audio");
        assert_eq!(result.media_info.audio_channels, 0);
        assert_eq!(result.intervals.len(), 1);
        assert!(!result.intervals[0].is_silence);
    }
}

