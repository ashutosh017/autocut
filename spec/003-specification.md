# AutoCut — System Architecture & Product Specification

## 1. Overview
AutoCut is a dedicated macOS desktop application designed to eliminate dead air and pauses in video recordings. It provides automatic silence detection with customizable sensitivity, instant non-destructive timeline preview, manual interval overrides, and hardware-accelerated video export matching the source quality and container format.

## 2. Core Capabilities & Modes
- **Drop Mode (Jump-cut)**: Detects all silent passages and completely eliminates them from the playback and exported video, stitching spoken content contiguously.
- **Fast-Forward Mode (8x Timelapse)**: Accelerates silent intervals by an 8x multiplier (or customizable 2x, 4x, 8x, 16x) with audio completely muted during silent sections to maintain a smooth, high-speed timelapse of non-vocal action without audio distortion.
- **Instant Preview**: Zero-latency playback of the edited result immediately following brief audio analysis, using an in-memory Edit Decision List (EDL) that dynamically seeks or speeds up playback on the raw file without pre-rendering.
- **Lossless Quality Export**: Uses macOS VideoToolbox hardware acceleration (`videotoolbox` H.264/HEVC/ProRes) matching the container format, resolution, framerate, and audio track configuration of the original video file.

## 3. Silence Detection Engine
- **Volume Threshold**: Default `-30 dB` (adjustable via UI slider).
- **Minimum Silence Duration**: Default `500 ms` (adjustable via UI slider).
- **Speech Padding**: Default `200 ms` buffer added before and after each detected speech segment to protect word boundaries and consonant tails.
- **Channel Downmixing**: Audio from all channels is downmixed into a temporary single mono stream for silence classification so sound on any track prevents accidental truncation.
- **Audio Proxy**: Extracts a temporary 16 kHz mono PCM stream via FFmpeg for sub-10-second analysis times across files of arbitrary size and resolution.

## 4. User Interface & Workflow
1. **Import**: Drag-and-drop or file picker for MP4, MOV, MKV, WebM, M4V.
2. **Analysis**: Immediate background extraction and detection with a visual loading indicator (<5s for typical clips).
3. **Timeline & Waveform**: Interactive visual waveform showing color-coded segments:
   - Green: Active speech intervals.
   - Grey / Striped: Silence intervals (marked for drop or 8x speedup).
4. **Manual Override**: Single-click on any interval in the timeline to toggle between Keep and Cut/Speedup.
5. **Playback Controls**:
   - `Space`: Play/Pause
   - `Left` / `Right` Arrow keys: Seek 1 second backward/forward
   - `Shift + Left / Right`: Jump to previous/next interval boundary
   - `M`: Toggle between Drop Mode and Fast-Forward Mode
6. **Export**: Native macOS Save Dialog (defaults to `[filename]_autocut.[ext]`), accompanied by an export progress modal displaying percentage, estimated time remaining, and a cancel button.

## 5. Technology Stack
- **Framework**: Tauri 2.0 (Rust native backend + React / TypeScript frontend).
- **Media Engine**: Bundled static macOS `ffmpeg` and `ffprobe` binaries.
- **Hardware Acceleration**: VideoToolbox on Apple Silicon and Intel macOS.
- **Settings Persistence**: User preferences persisted locally across app launches.
