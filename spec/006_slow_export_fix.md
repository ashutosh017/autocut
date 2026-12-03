Let's resolve the slow export bottlenecks in src-tauri/src/export.rs while keeping the pipeline YouTube-ready. Here is the implementation plan:

1. Hardware Decode & VideoToolbox Fix:
   - Add `-hwaccel videotoolbox` before the input flag (`-i`) on macOS to enable hardware-accelerated video decoding.
   - Fix the `h264_videotoolbox` session initialization failure (error -12908): ensure a hardware-compatible pixel format is passed (such as `-pix_fmt nv12` or `-pix_fmt yuv420p`) so VideoToolbox creates the compression session without rejecting the format.
   - Update the software fallback: if VideoToolbox ever fails, do not use slow CPU presets. Fall back to `libx264 -preset veryfast` or `-preset ultrafast` with a reasonable CRF (e.g., 22–24) instead of `-preset fast -crf 18`.

2. Single-Pass Filter Graph (Drop Mode):
   - In `build_filter_script`, eliminate the multi-branch `trim` + `concat` pipeline.
   - Replace it with a single-pass `select` (video) and `aselect` (audio) filter expression chaining timestamp intervals:
     * Video: `select='between(t,start1,end1)+between(t,start2,end2)+...',setpts=N/FRAME_RATE/TB`
     * Audio: `aselect='between(t,start1,end1)+between(t,start2,end2)+...',asetpts=N/SR/TB`

3. Keep Faststart for YouTube:
   - Retain `-movflags +faststart` on the output MP4/MOV files so the moov atom stays at the front for seamless YouTube ingestion and playback.

4. Multi-Quality Presets & Cancellation:
   - Wire the export quality selector so users can pick between:
     * Fast / Draft: Hardware-accelerated 720p or 1080p with faster bitrate tuning.
     * High / Production: Native resolution matching source parameters.
   - Ensure the spawned FFmpeg child process handle in Rust supports clean, immediate SIGINT/SIGKILL termination when the user triggers the "Cancel" action from the UI.