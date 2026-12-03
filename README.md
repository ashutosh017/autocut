# AutoCut 🎬

> A dedicated, high-performance macOS desktop video editor designed to automatically detect, eliminate, or fast-forward silence in videos with instant preview and hardware-accelerated lossless export.

---

## Features

- **⚡ Instant Non-Destructive Preview**: Evaluates an in-memory **Edit Decision List (EDL)** directly against the source file. No pre-rendering delay.
- **✂️ Drop Silence Mode (Jump Cuts)**: Automatically removes dead air and pauses, stitching spoken segments contiguously.
- **⏩ Fast-Forward Mode (8x Timelapse)**: Accelerates silent passages by 8x (or 2x, 4x, 8x, 16x) with audio muted during silence, creating smooth timelapses of non-vocal action.
- **🌊 Interactive Timeline & Waveform**: Color-coded segments showing Speech (green) and Silence (red/purple). Click on any interval to toggle and manually override automatic detection.
- **🚀 macOS VideoToolbox Hardware Acceleration**: High-speed export using Apple Silicon GPU matching the source video container, resolution, framerate, and audio track configuration.
- **🎛️ Sensitivity Sliders**: Fine-tune Silence Threshold (`-50 dB` to `-15 dB`), Min Silence Duration (`0.1s` to `2.0s`), and Speech Padding (`50ms` to `500ms`).
- **💾 Preference Persistence**: Remembers your preferred sensitivity settings and mode across launches.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause instant preview |
| `←` / `→` | Seek backward / forward by 1 second |
| `Shift + ←` / `Shift + →` | Jump to previous / next interval boundary |
| `M` | Toggle between **Drop Mode** and **Fast-Forward Mode** |
| `⌘E` | Open Export Dialog |

---

## Getting Started

### Prerequisites
- macOS (Apple Silicon or Intel)
- Node.js (v18+) & Bun or npm
- Rust (`rustc` & `cargo`)
- FFmpeg (installed via `brew install ffmpeg`)

### Running in Development

```bash
# Install dependencies
bun install   # or: npm install

# Launch Tauri macOS desktop app
bun run tauri dev
```

### Building Release App Bundle

```bash
bun run tauri build
```
The compiled macOS `.app` bundle will be created in `src-tauri/target/release/bundle/macos/AutoCut.app`.

---

## Project Structure & Architecture

```
autocut/
├── GLOSSARY.md                    # Canonical project domain vocabulary
├── docs/adr/                      # Architectural Decision Records
│   ├── 0001-tauri-and-ffmpeg-architecture.md
│   ├── 0002-edl-virtual-preview-engine.md
│   └── 0003-ephemeral-audio-proxy-analysis.md
├── spec/                          # Specifications and requirements
│   ├── 001.md
│   ├── 002.md
│   └── 003-specification.md
├── src/                           # React + TypeScript frontend
│   ├── App.tsx                    # Main state, timeline sync & keyboard routing
│   ├── types.ts                   # Domain data interfaces
│   └── components/
│       ├── DropZone.tsx           # Drag & drop / file picker
│       ├── VideoPlayer.tsx        # Non-destructive EDL playback engine
│       ├── WaveformTimeline.tsx   # Audio waveform with interactive intervals
│       ├── ControlBar.tsx         # Sensitivity sliders, mode switch & metrics
│       └── ExportModal.tsx        # VideoToolbox render progress & save dialog
└── src-tauri/                     # Rust native backend
    ├── Cargo.toml
    ├── tauri.conf.json
    └── src/
        ├── lib.rs                 # Tauri commands registration
        ├── main.rs                # App entrypoint
        ├── models.rs              # MediaInfo, Interval & Export data structures
        ├── silence.rs             # FFmpeg silencedetect, padding & waveform extraction
        └── export.rs              # VideoToolbox hardware-accelerated render pipeline
```
