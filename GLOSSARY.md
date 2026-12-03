# AutoCut

Desktop video editor for automatically eliminating or accelerating silent portions of videos with instant preview and lossless-quality export.

## Language

**Video Source**:
The original media file imported into the application for processing.
_Avoid_: Raw video, input file, source clip

**Silence Interval**:
A contiguous time range where audio levels remain below the **Silence Threshold** for at least the **Minimum Silence Duration**.
_Avoid_: Dead air, gap, quiet part, silent segment

**Speech Interval**:
A contiguous time range of active audio, extended at both ends by **Speech Padding**.
_Avoid_: Voice chunk, talking part, keep segment

**Silence Threshold**:
The volume level in decibels below which audio is classified as silence.
_Avoid_: Noise gate, cutoff level, db threshold

**Minimum Silence Duration**:
The shortest continuous duration required for a quiet passage to be treated as a **Silence Interval**.
_Avoid_: Pause length, silence timeout, min gap

**Speech Padding**:
A safety duration added immediately before and after each **Speech Interval** to preserve word boundaries and natural cadence.
_Avoid_: Margin, buffer, lead-in/lead-out

**Edit Decision List**:
An ordered sequence of playback and render instructions mapping time spans from the **Video Source** to target playback rates and audio levels.
_Avoid_: Cut list, timeline recipe, clip map, EDL

**Drop Mode**:
A processing mode that deletes all **Silence Intervals** from the **Edit Decision List**, joining **Speech Intervals** contiguously.
_Avoid_: Jump cut mode, strip silence, delete gaps

**Fast-Forward Mode**:
A processing mode that plays and exports **Silence Intervals** at an accelerated rate while muting their audio.
_Avoid_: Timelapse mode, speedup mode, 8x mode

**Speed Multiplier**:
The acceleration factor applied to **Silence Intervals** during **Fast-Forward Mode** (default 8x, selectable from 2x, 4x, 8x, 16x).
_Avoid_: Fast-forward rate, timelapse speed

**Timeline Waveform**:
The visual representation of audio amplitude across the entire duration of the **Video Source**, displaying color-coded intervals.
_Avoid_: Audio graph, sound track

**Interval Override**:
A manual adjustment allowing a user to toggle a detected **Silence Interval** into a **Speech Interval** (or vice versa).
_Avoid_: Manual cut, force keep, undo cut

**Downmixed Mono Stream**:
A unified single-channel audio stream synthesized temporarily from all audio tracks of the **Video Source** to prevent cutting when audio exists on only one channel.
_Avoid_: Mono mix, combined audio

**Audio Proxy**:
An ephemeral lightweight audio extraction (16 kHz mono PCM) generated strictly to accelerate silence detection and waveform rendering without loading the full video into memory.
_Avoid_: Temp audio, wave file, preview sound

**User Preferences**:
Locally saved user configurations for default **Silence Threshold**, **Minimum Silence Duration**, **Speech Padding**, and processing mode persisted across application launches.
_Avoid_: Config file, app settings
