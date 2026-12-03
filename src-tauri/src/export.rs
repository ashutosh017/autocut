use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tempfile::NamedTempFile;
use crate::models::{ExportOptions, ExportProgress, Interval, MediaInfo};
use crate::silence::probe_video;

const CANCELLED_MESSAGE: &str = "Export cancelled";
const SIGINT_GRACE_PERIOD: Duration = Duration::from_millis(150);

/// Shared cancellation handle allowing an in-flight export and its FFmpeg child process to be aborted immediately.
#[derive(Debug, Default)]
pub struct ExportControl {
    cancelled: AtomicBool,
    sigint_sent: AtomicBool,
    active_child: Mutex<Option<Child>>,
}

impl ExportControl {
    pub fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            sigint_sent: AtomicBool::new(false),
            active_child: Mutex::new(None),
        }
    }

    /// Marks the export as cancelled and sends SIGINT immediately to any active FFmpeg child process.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.signal_sigint();
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn set_child(&self, child: Child) {
        self.sigint_sent.store(false, Ordering::SeqCst);
        if let Ok(mut guard) = self.active_child.lock() {
            *guard = Some(child);
        }
    }

    fn signal_sigint(&self) {
        if let Ok(mut guard) = self.active_child.lock() {
            if let Some(child) = guard.as_mut() {
                if !self.sigint_sent.swap(true, Ordering::SeqCst) {
                    #[cfg(unix)]
                    unsafe {
                        libc::kill(child.id() as libc::pid_t, libc::SIGINT);
                    }
                    #[cfg(not(unix))]
                    {
                        let _ = child.kill();
                    }
                }
            }
        }
    }

    fn try_wait_child(&self) -> std::io::Result<Option<std::process::ExitStatus>> {
        let mut guard = self
            .active_child
            .lock()
            .map_err(|_| std::io::Error::other("Export child lock poisoned"))?;
        let Some(child) = guard.as_mut() else {
            return Ok(None);
        };
        match child.try_wait() {
            Ok(Some(status)) => {
                // Reap immediately clears the handle so the OS PID cannot be signaled after exit.
                *guard = None;
                Ok(Some(status))
            }
            Ok(None) => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn force_kill_and_wait(&self) {
        if let Ok(mut guard) = self.active_child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    fn clear_child(&self) {
        if let Ok(mut guard) = self.active_child.lock() {
            *guard = None;
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct QualityPreset {
    max_short_side: Option<u32>,
    bpp: f64,
    min_bps: u64,
    max_bps: u64,
    audio_kbps: u32,
    x264_preset: &'static str,
    x264_crf: u32,
    vp9_crf: u32,
    is_source_tier: bool,
}

fn resolve_quality_preset(quality: Option<&str>) -> QualityPreset {
    match quality.unwrap_or("high") {
        "fast" => QualityPreset {
            max_short_side: Some(720),
            bpp: 0.08,
            min_bps: 800_000,
            max_bps: 3_500_000,
            audio_kbps: 128,
            x264_preset: "ultrafast",
            x264_crf: 24,
            vp9_crf: 35,
            is_source_tier: false,
        },
        "balanced" => QualityPreset {
            max_short_side: Some(1080),
            bpp: 0.11,
            min_bps: 1_500_000,
            max_bps: 7_500_000,
            audio_kbps: 160,
            x264_preset: "veryfast",
            x264_crf: 23,
            vp9_crf: 31,
            is_source_tier: false,
        },
        "source" => QualityPreset {
            max_short_side: None,
            bpp: 0.22,
            min_bps: 4_000_000,
            max_bps: 35_000_000,
            audio_kbps: 256,
            x264_preset: "veryfast",
            x264_crf: 22,
            vp9_crf: 24,
            is_source_tier: true,
        },
        _ => QualityPreset {
            max_short_side: None,
            bpp: 0.15,
            min_bps: 2_500_000,
            max_bps: 16_000_000,
            audio_kbps: 192,
            x264_preset: "veryfast",
            x264_crf: 22,
            vp9_crf: 28,
            is_source_tier: false,
        },
    }
}

fn round_even(val: f64) -> u32 {
    (((val / 2.0).round() as u32) * 2).max(2)
}

/// Computes even target video dimensions honoring a maximum shorter-side constraint.
fn compute_output_dimensions(src_w: u32, src_h: u32, max_short_side: Option<u32>) -> (u32, u32) {
    let w = src_w.max(2);
    let h = src_h.max(2);
    let short_side = w.min(h);
    if let Some(max_s) = max_short_side {
        if short_side > max_s {
            let scale = max_s as f64 / short_side as f64;
            return (round_even(w as f64 * scale), round_even(h as f64 * scale));
        }
    }
    ((w & !1).max(2), (h & !1).max(2))
}

fn compute_target_video_bitrate(
    media_info: &MediaInfo,
    out_w: u32,
    out_h: u32,
    preset: QualityPreset,
) -> u64 {
    let fps = media_info.fps.clamp(1.0, 120.0);
    let pixel_rate = (out_w as f64) * (out_h as f64) * fps;
    let base_bps = (pixel_rate * preset.bpp).round() as u64;
    let cap = base_bps.clamp(preset.min_bps, preset.max_bps);

    let effective_src_bps = if media_info.bitrate > 0 {
        media_info.bitrate
    } else if media_info.size_bytes > 0 && media_info.duration > 0.0 {
        (((media_info.size_bytes as f64) * 8.0) / media_info.duration).round() as u64
    } else {
        0
    };

    let src_video_bps = if effective_src_bps > 0 {
        Some((effective_src_bps * 9) / 10)
    } else {
        None
    };

    if preset.is_source_tier {
        src_video_bps
            .map(|b| ((b * 110) / 100).clamp(500_000, 35_000_000))
            .unwrap_or(cap)
    } else {
        match src_video_bps {
            Some(b) => b.min(cap).max(400_000),
            None => cap,
        }
    }
}

/// Exports edited intervals using FFmpeg and emits `export-progress` events to the Tauri window.
pub fn run_export(
    app: AppHandle,
    options: ExportOptions,
    control: Arc<ExportControl>,
) -> Result<(), String> {
    run_export_with_control(options, control, |progress| {
        let _ = app.emit("export-progress", progress);
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct ExportSegment {
    start: f64,
    end: f64,
    speed: f64,
    mute: bool,
}

/// Filters active intervals for the selected export mode and merges adjacent compatible segments.
fn coalesce_segments(intervals: &[Interval], mode: &str, speed_multiplier: f64) -> Vec<ExportSegment> {
    let speed = if speed_multiplier > 0.0 { speed_multiplier } else { 8.0 };
    let mut merged: Vec<ExportSegment> = Vec::new();

    for interval in intervals {
        if (interval.end - interval.start) <= 0.005 {
            continue;
        }
        let seg = match mode {
            "drop" if interval.is_silence => continue,
            "drop" => ExportSegment {
                start: interval.start.max(0.0),
                end: interval.end,
                speed: 1.0,
                mute: false,
            },
            _ if interval.is_silence => ExportSegment {
                start: interval.start.max(0.0),
                end: interval.end,
                speed,
                mute: true,
            },
            _ => ExportSegment {
                start: interval.start.max(0.0),
                end: interval.end,
                speed: 1.0,
                mute: false,
            },
        };

        if let Some(prev) = merged.last_mut() {
            if seg.start <= prev.end + 0.001
                && (seg.speed - prev.speed).abs() < 1e-6
                && seg.mute == prev.mute
            {
                prev.end = prev.end.max(seg.end);
                continue;
            }
        }
        merged.push(seg);
    }

    merged
}

fn build_video_encoder_attempts(
    is_webm: bool,
    is_mp4_family: bool,
    target_video_bps: u64,
    preset: QualityPreset,
) -> Vec<Vec<String>> {
    let target_bitrate_str = format!("{}", target_video_bps);
    let maxrate_str = format!("{}", (target_video_bps * 13) / 10);
    let bufsize_str = format!("{}", target_video_bps * 2);

    let mut attempts = if is_webm {
        vec![vec![
            "-c:v".into(), "libvpx-vp9".into(),
            "-crf".into(), preset.vp9_crf.to_string(),
            "-b:v".into(), "0".into(),
            "-row-mt".into(), "1".into(),
        ]]
    } else {
        vec![
            vec![
                "-c:v".into(), "h264_videotoolbox".into(),
                "-allow_sw".into(), "1".into(),
                "-b:v".into(), target_bitrate_str,
                // NV12 is VideoToolbox's native 4:2:0 buffer format and avoids -12908 rejection.
                "-pix_fmt".into(), "nv12".into(),
            ],
            vec![
                "-c:v".into(), "libx264".into(),
                "-preset".into(), preset.x264_preset.into(),
                "-crf".into(), preset.x264_crf.to_string(),
                "-maxrate".into(), maxrate_str,
                "-bufsize".into(), bufsize_str,
                "-pix_fmt".into(), "yuv420p".into(),
            ],
        ]
    };

    if is_mp4_family {
        for attempt in &mut attempts {
            attempt.extend(["-movflags".into(), "+faststart".into()]);
        }
    }

    attempts
}

fn emit_cancelled<F: FnMut(ExportProgress)>(
    output_path: &str,
    total_output_duration: f64,
    on_progress: &mut F,
) {
    let _ = std::fs::remove_file(output_path);
    on_progress(ExportProgress {
        percent: 0.0,
        current_time: 0.0,
        total_time: total_output_duration,
        fps: 0.0,
        speed: "cancelled".to_string(),
        finished: true,
        cancelled: true,
        error: Some(CANCELLED_MESSAGE.to_string()),
    });
}

/// Executes an export job with cancellation support and progress callback.
pub fn run_export_with_control<F>(
    options: ExportOptions,
    control: Arc<ExportControl>,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(ExportProgress),
{
    let active_segments = coalesce_segments(
        &options.intervals,
        options.mode.as_str(),
        options.speed_multiplier,
    );

    if active_segments.is_empty() {
        return Err("No active video segments to export".to_string());
    }

    let media_info = probe_video(&options.input_path)?;
    let has_audio = media_info.audio_channels > 0;
    let sample_rate = if media_info.sample_rate > 0 { media_info.sample_rate } else { 48000 };

    let total_output_duration: f64 = active_segments
        .iter()
        .map(|seg| (seg.end - seg.start) / seg.speed)
        .sum();

    let preset = resolve_quality_preset(options.quality.as_deref());
    let (out_w, out_h) = compute_output_dimensions(
        media_info.width,
        media_info.height,
        preset.max_short_side,
    );
    let needs_scale = out_w != media_info.width || out_h != media_info.height;
    let target_video_bps = compute_target_video_bitrate(&media_info, out_w, out_h, preset);

    let filter_script = build_filter_script(
        &active_segments,
        has_audio,
        sample_rate,
        if needs_scale { Some((out_w, out_h)) } else { None },
    );

    let lower_path = options.output_path.to_ascii_lowercase();
    let is_webm = lower_path.ends_with(".webm");
    let is_mp4_family = ["mp4", "mov", "m4v"]
        .iter()
        .any(|ext| lower_path.ends_with(&format!(".{}", ext)));

    let encoder_attempts = build_video_encoder_attempts(
        is_webm,
        is_mp4_family,
        target_video_bps,
        preset,
    );

    let audio_bitrate = format!("{}k", preset.audio_kbps);
    let audio_args: Vec<String> = if !has_audio {
        vec![]
    } else if is_webm {
        vec!["-c:a".into(), "libopus".into(), "-b:a".into(), audio_bitrate]
    } else {
        vec!["-c:a".into(), "aac".into(), "-b:a".into(), audio_bitrate]
    };

    let mut last_err = String::new();
    for (idx, video_args) in encoder_attempts.iter().enumerate() {
        if control.is_cancelled() {
            emit_cancelled(&options.output_path, total_output_duration, &mut on_progress);
            return Err(CANCELLED_MESSAGE.to_string());
        }

        match run_ffmpeg_attempt(
            &options.input_path,
            &options.output_path,
            &filter_script,
            has_audio,
            video_args,
            &audio_args,
            total_output_duration,
            &control,
            &mut on_progress,
        ) {
            Ok(()) => {
                on_progress(ExportProgress {
                    percent: 100.0,
                    current_time: total_output_duration,
                    total_time: total_output_duration,
                    fps: 0.0,
                    speed: "done".to_string(),
                    finished: true,
                    cancelled: false,
                    error: None,
                });
                return Ok(());
            }
            Err(err) if control.is_cancelled() || err == CANCELLED_MESSAGE => {
                emit_cancelled(&options.output_path, total_output_duration, &mut on_progress);
                return Err(CANCELLED_MESSAGE.to_string());
            }
            Err(err) => {
                last_err = err;
                if idx + 1 < encoder_attempts.len() {
                    continue;
                }
            }
        }
    }

    on_progress(ExportProgress {
        percent: 0.0,
        current_time: 0.0,
        total_time: total_output_duration,
        fps: 0.0,
        speed: "0x".to_string(),
        finished: true,
        cancelled: false,
        error: Some(last_err.clone()),
    });
    Err(last_err)
}

/// Joins `between(t,...)` clauses as a balanced tree so FFmpeg's expression parser never overflows on long timelines.
fn build_balanced_select_expr(segments: &[ExportSegment]) -> String {
    fn join_balanced(terms: &[String], is_root: bool) -> String {
        if terms.len() <= 16 {
            let joined = terms.join("+");
            return if is_root { joined } else { format!("({})", joined) };
        }
        let mid = terms.len() / 2;
        let combined = format!(
            "{}+{}",
            join_balanced(&terms[..mid], false),
            join_balanced(&terms[mid..], false)
        );
        if is_root { combined } else { format!("({})", combined) }
    }

    let terms: Vec<String> = segments
        .iter()
        .map(|seg| format!("between(t,{:.4},{:.4})", seg.start, seg.end))
        .collect();
    join_balanced(&terms, true)
}

fn build_filter_script(
    active_segments: &[ExportSegment],
    has_audio: bool,
    sample_rate: u32,
    scale_dims: Option<(u32, u32)>,
) -> String {
    let is_single_pass_drop = active_segments
        .iter()
        .all(|seg| (seg.speed - 1.0).abs() < 1e-6 && !seg.mute);

    if is_single_pass_drop {
        let select_expr = build_balanced_select_expr(active_segments);
        let scale_suffix = scale_dims
            .map(|(w, h)| format!(",scale={}:{}:flags=bilinear", w, h))
            .unwrap_or_default();

        let mut script = format!(
            "[0:v]select='{}',setpts=N/FRAME_RATE/TB{}[outv]",
            select_expr, scale_suffix
        );
        if has_audio {
            script.push_str(&format!(
                ";\n[0:a]aselect='{}',asetpts=N/SR/TB[outa]",
                select_expr
            ));
        }
        return script;
    }

    let mut filter_script = String::new();
    let mut concat_inputs = String::new();

    for (idx, seg) in active_segments.iter().enumerate() {
        let seg_dur = (seg.end - seg.start) / seg.speed;

        if (seg.speed - 1.0).abs() < 1e-6 {
            filter_script.push_str(&format!(
                "[0:v]trim=start={:.4}:end={:.4},setpts=PTS-STARTPTS[v{}];\n",
                seg.start, seg.end, idx
            ));
            if has_audio {
                filter_script.push_str(&format!(
                    "[0:a]atrim=start={:.4}:end={:.4},asetpts=PTS-STARTPTS,aformat=sample_rates={}:channel_layouts=stereo[a{}];\n",
                    seg.start, seg.end, sample_rate, idx
                ));
            }
        } else {
            let pts_factor = 1.0 / seg.speed;
            filter_script.push_str(&format!(
                "[0:v]trim=start={:.4}:end={:.4},setpts={:.6}*(PTS-STARTPTS)[v{}];\n",
                seg.start, seg.end, pts_factor, idx
            ));

            if has_audio {
                if seg.mute {
                    filter_script.push_str(&format!(
                        "aevalsrc=0:d={:.4}:s={}:c=stereo[a{}];\n",
                        seg_dur, sample_rate, idx
                    ));
                } else {
                    filter_script.push_str(&format!(
                        "[0:a]atrim=start={:.4}:end={:.4},asetpts=PTS-STARTPTS,aformat=sample_rates={}:channel_layouts=stereo[a{}];\n",
                        seg.start, seg.end, sample_rate, idx
                    ));
                }
            }
        }

        if has_audio {
            concat_inputs.push_str(&format!("[v{}][a{}]", idx, idx));
        } else {
            concat_inputs.push_str(&format!("[v{}]", idx));
        }
    }

    let raw_video_pad = if scale_dims.is_some() { "[outv_raw]" } else { "[outv]" };
    if has_audio {
        filter_script.push_str(&format!(
            "{}concat=n={}:v=1:a=1{}[outa]",
            concat_inputs,
            active_segments.len(),
            raw_video_pad
        ));
    } else {
        filter_script.push_str(&format!(
            "{}concat=n={}:v=1:a=0{}",
            concat_inputs,
            active_segments.len(),
            raw_video_pad
        ));
    }

    if let Some((out_w, out_h)) = scale_dims {
        filter_script.push_str(&format!(
            ";\n[outv_raw]scale={}:{}:flags=bilinear[outv]",
            out_w, out_h
        ));
    }

    filter_script
}

fn supports_slash_file_option() -> bool {
    let Ok(out) = crate::media_command("ffmpeg").arg("-version").output() else {
        return true;
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    // FFmpeg 7.0+ replaced `-filter_complex_script` with `-/filter_complex`
    if let Some(rest) = stdout.split("ffmpeg version ").nth(1) {
        let major_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(major) = major_str.parse::<u32>() {
            return major >= 7;
        }
    }
    true
}

fn build_ffmpeg_input_args(input_path: &str) -> Vec<String> {
    let mut args = vec!["-y".to_string()];
    if cfg!(target_os = "macos") {
        args.extend(["-hwaccel".to_string(), "videotoolbox".to_string()]);
    }
    args.extend(["-i".to_string(), input_path.to_string()]);
    args
}

fn terminate_active_child(
    control: &ExportControl,
    stdout_handle: std::thread::JoinHandle<()>,
    stderr_handle: std::thread::JoinHandle<String>,
) {
    control.signal_sigint();
    let deadline = Instant::now() + SIGINT_GRACE_PERIOD;
    loop {
        match control.try_wait_child() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                control.force_kill_and_wait();
                break;
            }
        }
    }
    let _ = stdout_handle.join();
    let _ = stderr_handle.join();
}

#[allow(clippy::too_many_arguments)]
fn run_ffmpeg_attempt<F>(
    input_path: &str,
    output_path: &str,
    filter_script: &str,
    has_audio: bool,
    video_args: &[String],
    audio_args: &[String],
    total_output_duration: f64,
    control: &Arc<ExportControl>,
    on_progress: &mut F,
) -> Result<(), String>
where
    F: FnMut(ExportProgress),
{
    if control.is_cancelled() {
        return Err(CANCELLED_MESSAGE.to_string());
    }

    let mut cmd = crate::media_command("ffmpeg");
    cmd.args(build_ffmpeg_input_args(input_path));

    // Hold temp file guard until after ffmpeg finishes when script exceeds inline size
    let _temp_filter_guard: Option<NamedTempFile> = if filter_script.len() <= 32_768 {
        cmd.args(["-filter_complex", filter_script]);
        None
    } else {
        let mut temp_filter_file = NamedTempFile::new()
            .map_err(|e| format!("Failed to create temporary filter file: {}", e))?;
        temp_filter_file
            .write_all(filter_script.as_bytes())
            .map_err(|e| format!("Failed to write filter script: {}", e))?;
        let path_str = temp_filter_file
            .path()
            .to_str()
            .ok_or("Invalid temp filter file path")?
            .to_string();
        let flag = if supports_slash_file_option() {
            "-/filter_complex"
        } else {
            "-filter_complex_script"
        };
        cmd.args([flag, &path_str]);
        Some(temp_filter_file)
    };

    cmd.args(["-map", "[outv]"]);
    if has_audio {
        cmd.args(["-map", "[outa]"]);
    }
    cmd.args(video_args);
    cmd.args(audio_args);
    cmd.args(["-progress", "pipe:1", output_path]);

    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg: {}", e))?;

    let stderr = child.stderr.take().ok_or("Failed to capture ffmpeg stderr")?;
    let stderr_handle = std::thread::spawn(move || {
        let reader = BufReader::new(stderr);
        let mut tail = VecDeque::with_capacity(20);
        for line in reader.lines().map_while(Result::ok) {
            if tail.len() == 20 {
                tail.pop_front();
            }
            tail.push_back(line);
        }
        tail.into_iter().collect::<Vec<_>>().join("\n")
    });

    let stdout = child.stdout.take().ok_or("Failed to capture ffmpeg stdout")?;
    let (tx, rx) = mpsc::channel::<ExportProgress>();
    let stdout_handle = std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut current_time = 0.0;
        let mut current_fps = 0.0;
        let mut current_speed = "1x".to_string();

        for line in reader.lines().map_while(Result::ok) {
            if let Some((key, value)) = line.split_once('=') {
                let key = key.trim();
                let value = value.trim();
                match key {
                    "out_time_us" => {
                        if let Ok(us) = value.parse::<f64>() {
                            current_time = us / 1_000_000.0;
                        }
                    }
                    "fps" => {
                        if let Ok(f) = value.parse::<f64>() {
                            current_fps = f;
                        }
                    }
                    "speed" => {
                        current_speed = value.to_string();
                    }
                    "progress" => {
                        let percent = if total_output_duration > 0.0 {
                            ((current_time / total_output_duration) * 100.0).clamp(0.0, 99.9)
                        } else {
                            0.0
                        };
                        let _ = tx.send(ExportProgress {
                            percent,
                            current_time,
                            total_time: total_output_duration,
                            fps: current_fps,
                            speed: current_speed.clone(),
                            finished: false,
                            cancelled: false,
                            error: None,
                        });
                    }
                    _ => {}
                }
            }
        }
    });

    control.set_child(child);
    if control.is_cancelled() {
        terminate_active_child(control, stdout_handle, stderr_handle);
        return Err(CANCELLED_MESSAGE.to_string());
    }

    let status = loop {
        while let Ok(prog) = rx.try_recv() {
            on_progress(prog);
        }

        if control.is_cancelled() {
            terminate_active_child(control, stdout_handle, stderr_handle);
            return Err(CANCELLED_MESSAGE.to_string());
        }

        match control.try_wait_child() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if let Ok(prog) = rx.recv_timeout(Duration::from_millis(25)) {
                    on_progress(prog);
                }
            }
            Err(e) => {
                control.force_kill_and_wait();
                let _ = stdout_handle.join();
                let _ = stderr_handle.join();
                return Err(format!("Failed while waiting for ffmpeg: {}", e));
            }
        }
    };

    control.clear_child();
    let _ = stdout_handle.join();
    while let Ok(prog) = rx.try_recv() {
        on_progress(prog);
    }
    let stderr_tail = stderr_handle.join().unwrap_or_default();

    if control.is_cancelled() {
        return Err(CANCELLED_MESSAGE.to_string());
    }

    if status.success() {
        Ok(())
    } else {
        let detail = stderr_tail.lines().last().unwrap_or("unknown ffmpeg error");
        Err(format!(
            "FFmpeg export failed with exit code: {:?} ({})",
            status.code(),
            detail
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SilenceConfig;
    use crate::silence::{analyze_media, probe_video};

    #[test]
    fn export_modes_on_sample_video() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("sample.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=6:size=640x360:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
                "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1.5",
                "-filter_complex", "[2:a][1:a][2:a][1:a]concat=n=4:v=0:a=1[aout]",
                "-map", "0:v", "-map", "[aout]",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success(), "fixture stderr: {}", String::from_utf8_lossy(&status.stderr));

        let analysis = analyze_media(input.to_str().unwrap(), &SilenceConfig::default())
            .expect("analyze_media failed");

        let out_drop = dir.path().join("out_drop.mp4");
        let res_drop = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out_drop.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals: analysis.intervals.clone(),
                quality: Some("balanced".to_string()),
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res_drop.is_ok(), "drop export failed: {:?}", res_drop);
        let drop_info = probe_video(out_drop.to_str().unwrap()).expect("probe out_drop failed");
        assert!(drop_info.duration > 2.5 && drop_info.duration < 4.5, "unexpected drop duration: {}", drop_info.duration);
        assert!(drop_info.audio_channels > 0);

        let out_ff = dir.path().join("out_ff.mp4");
        let res_ff = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out_ff.to_str().unwrap().to_string(),
                mode: "fast_forward".to_string(),
                speed_multiplier: 8.0,
                intervals: analysis.intervals,
                quality: Some("fast".to_string()),
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res_ff.is_ok(), "fast_forward export failed: {:?}", res_ff);
        let ff_info = probe_video(out_ff.to_str().unwrap()).expect("probe out_ff failed");
        assert!(ff_info.duration > 3.0 && ff_info.duration < 4.5, "unexpected ff duration: {}", ff_info.duration);
    }

    #[test]
    fn export_handles_video_without_audio() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("no_audio.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=3:size=320x240:rate=30",
                "-c:v", "libx264", "-pix_fmt", "yuv420p",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success());

        let analysis = analyze_media(input.to_str().unwrap(), &SilenceConfig::default()).unwrap();
        let out = dir.path().join("out_no_audio.mp4");
        let res = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals: analysis.intervals,
                quality: None,
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res.is_ok(), "no-audio export failed: {:?}", res);
        let out_info = probe_video(out.to_str().unwrap()).unwrap();
        assert!(out_info.duration > 2.5 && out_info.duration < 3.5);
    }

    #[test]
    fn export_fast_quality_scales_1080p_to_720p() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("hd.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=1920x1080:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success());

        let analysis = analyze_media(input.to_str().unwrap(), &SilenceConfig::default()).unwrap();
        let out = dir.path().join("fast_720p.mp4");
        let res = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals: analysis.intervals,
                quality: Some("fast".to_string()),
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res.is_ok(), "fast export failed: {:?}", res);
        let out_info = probe_video(out.to_str().unwrap()).unwrap();
        assert_eq!(out_info.width, 1280);
        assert_eq!(out_info.height, 720);
    }

    #[test]
    fn export_can_be_cancelled_mid_flight() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("long.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc2=duration=20:size=1280x720:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=20",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success());

        let out = dir.path().join("cancelled.mp4");
        let control = Arc::new(ExportControl::new());
        let control_clone = Arc::clone(&control);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            control_clone.cancel();
        });

        let mut events = Vec::new();
        let res = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals: vec![Interval {
                    id: "interval_0".to_string(),
                    start: 0.0,
                    end: 20.0,
                    is_silence: false,
                    speed: 1.0,
                    mute_audio: false,
                }],
                quality: Some("source".to_string()),
            },
            control,
            |p| events.push(p),
        );

        assert_eq!(res, Err("Export cancelled".to_string()));
        assert!(!out.exists(), "partial output file should be cleaned up on cancel");
        assert!(events.last().map(|e| e.cancelled && e.finished).unwrap_or(false));
    }

    #[test]
    fn drop_mode_uses_single_pass_select_filter_and_coalesces() {
        let intervals = vec![
            Interval {
                id: "0".into(),
                start: 0.0,
                end: 1.5,
                is_silence: false,
                speed: 1.0,
                mute_audio: false,
            },
            Interval {
                id: "1".into(),
                start: 1.5,
                end: 3.0,
                is_silence: false,
                speed: 1.0,
                mute_audio: false,
            },
            Interval {
                id: "2".into(),
                start: 3.0,
                end: 4.5,
                is_silence: true,
                speed: 8.0,
                mute_audio: true,
            },
            Interval {
                id: "3".into(),
                start: 4.5,
                end: 6.0,
                is_silence: false,
                speed: 1.0,
                mute_audio: false,
            },
        ];

        let coalesced = coalesce_segments(&intervals, "drop", 8.0);
        assert_eq!(coalesced.len(), 2);
        assert!((coalesced[0].start - 0.0).abs() < 1e-6);
        assert!((coalesced[0].end - 3.0).abs() < 1e-6);

        let script = build_filter_script(&coalesced, true, 48000, Some((1280, 720)));
        assert!(script.contains("select='between(t,0.0000,3.0000)+between(t,4.5000,6.0000)'"));
        assert!(script.contains("setpts=N/FRAME_RATE/TB,scale=1280:720:flags=bilinear[outv]"));
        assert!(script.contains("aselect='between(t,0.0000,3.0000)+between(t,4.5000,6.0000)'"));
        assert!(script.contains("asetpts=N/SR/TB[outa]"));
        assert!(!script.contains("trim="));
        assert!(!script.contains("concat="));
    }

    #[test]
    fn encoder_and_input_args_configure_hwaccel_nv12_fast_fallback_and_faststart() {
        let input_args = build_ffmpeg_input_args("/tmp/video.mp4");
        if cfg!(target_os = "macos") {
            assert_eq!(
                input_args,
                vec!["-y", "-hwaccel", "videotoolbox", "-i", "/tmp/video.mp4"]
            );
        } else {
            assert_eq!(input_args, vec!["-y", "-i", "/tmp/video.mp4"]);
        }

        for tier in ["fast", "balanced", "high", "source"] {
            let preset = resolve_quality_preset(Some(tier));
            assert!(
                preset.x264_preset == "ultrafast" || preset.x264_preset == "veryfast",
                "tier {} used slow fallback preset {}",
                tier,
                preset.x264_preset
            );
            assert!(
                (22..=24).contains(&preset.x264_crf),
                "tier {} fallback crf {} out of fast 22..24 range",
                tier,
                preset.x264_crf
            );

            let attempts = build_video_encoder_attempts(false, true, 5_000_000, preset);
            assert_eq!(attempts.len(), 2);
            assert!(attempts[0].windows(2).any(|w| w == ["h264_videotoolbox", "-allow_sw"] || w == ["-c:v", "h264_videotoolbox"]));
            assert!(attempts[0].windows(2).any(|w| w == ["-pix_fmt", "nv12"]));
            assert!(attempts[0].windows(2).any(|w| w == ["-movflags", "+faststart"]));
            assert!(attempts[1].windows(2).any(|w| w == ["-c:v", "libx264"]));
            assert!(attempts[1].windows(2).any(|w| w == ["-movflags", "+faststart"]));
        }
    }

    #[test]
    fn drop_mode_handles_200_segments_and_writes_faststart_moov_before_mdat() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("many.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=25:size=320x240:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=25",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success());

        // 200 alternating speech/silence intervals (100 speech cuts, >150 would fail without balanced tree if unmerged;
        // let's test 200 kept segments on 25s -> 400 intervals total).
        let mut intervals = Vec::new();
        for i in 0..400 {
            let start = (i as f64) * 0.0625;
            let end = start + 0.0625;
            intervals.push(Interval {
                id: format!("i_{}", i),
                start,
                end,
                is_silence: i % 2 == 1,
                speed: 8.0,
                mute_audio: i % 2 == 1,
            });
        }

        let out = dir.path().join("many_drop.mp4");
        let res = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals,
                quality: Some("high".to_string()),
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res.is_ok(), "200-segment drop export failed: {:?}", res);

        let bytes = std::fs::read(&out).unwrap();
        let moov_pos = bytes.windows(4).position(|w| w == b"moov").expect("missing moov atom");
        let mdat_pos = bytes.windows(4).position(|w| w == b"mdat").expect("missing mdat atom");
        assert!(moov_pos < mdat_pos, "expected faststart moov ({}) before mdat ({})", moov_pos, mdat_pos);
    }

    #[test]
    fn export_high_quality_preserves_native_resolution() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("hd_native.mp4");
        let status = crate::media_command("ffmpeg")
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=duration=1.5:size=1920x1080:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                input.to_str().unwrap(),
            ])
            .output()
            .expect("ffmpeg fixture failed");
        assert!(status.status.success());

        let out = dir.path().join("high_native.mp4");
        let res = run_export_with_control(
            ExportOptions {
                input_path: input.to_str().unwrap().to_string(),
                output_path: out.to_str().unwrap().to_string(),
                mode: "drop".to_string(),
                speed_multiplier: 8.0,
                intervals: vec![Interval {
                    id: "0".into(),
                    start: 0.0,
                    end: 1.5,
                    is_silence: false,
                    speed: 1.0,
                    mute_audio: false,
                }],
                quality: Some("high".to_string()),
            },
            Arc::new(ExportControl::new()),
            |_| {},
        );
        assert!(res.is_ok(), "high export failed: {:?}", res);
        let out_info = probe_video(out.to_str().unwrap()).unwrap();
        assert_eq!(out_info.width, 1920);
        assert_eq!(out_info.height, 1080);
    }
}
