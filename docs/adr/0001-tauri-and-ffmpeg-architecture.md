# Use Tauri with Bundled FFmpeg for Desktop Video Engine

We decided to build AutoCut as a macOS desktop application using Tauri (Rust backend with React/TypeScript frontend) bundling static `ffmpeg` and `ffprobe` binaries. Tauri provides low memory consumption (<50MB vs Electron's 400MB+), direct native child-process execution for high-speed audio extraction and VideoToolbox hardware-accelerated exports, and a modern web UI for timeline interaction.
