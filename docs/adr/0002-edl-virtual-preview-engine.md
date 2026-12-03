# Non-Destructive Edit Decision List Playback for Instant Preview

We decided to execute timeline previews non-destructively in the frontend using an in-memory Edit Decision List (EDL) rather than rendering proxy videos or temporary files. The player monitors playback timestamps against the EDL, instantly seeking past dropped intervals or ramping playback rate to 8x and muting audio across silent passages. This eliminates render latency and gives the user instantaneous feedback upon video import and threshold adjustments.
