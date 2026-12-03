# Ephemeral Low-Sample-Rate Audio Proxy for Rapid Silence Analysis

We decided to extract an ephemeral 16 kHz mono PCM audio stream (`Audio Proxy`) via FFmpeg to perform silence detection and waveform calculations, rather than decoding full-fidelity multi-channel audio or loading video frames into memory. This ensures sub-10-second analysis times even for multi-hour 4K/60fps video files while keeping memory usage under 50MB and leaving the original video file on disk untouched.
