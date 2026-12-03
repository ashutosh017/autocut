# 008 — UI Layout & Craft Redesign

Specification and summary of the frontend cleanup removing decorative AI-template patterns ("AI slop") in favor of a calm, native macOS-style desktop editor layout guided by the `stageshow` design principles.

## 1. Visual Token System

Defined in `src/index.css`, `tailwind.config.js`, and `index.html`:

- **Neutral cool-charcoal surface hierarchy** (depth via surface step rather than drop-shadow boxes):
  - `--ac-well`: `#09090b` (video stage & timeline track background)
  - `--ac-canvas`: `#101012` (transport bar, inspector sidebar, timeline header, modal footer)
  - `--ac-chrome`: `#131316` (top toolbar, time ruler, export modal surface)
  - `--ac-surface`: `#17171b` (import sheet, secondary buttons, quality option cards)
  - `--ac-raised`: `#222228` (active segmented control thumb, raised buttons)
- **Hairline borders & opaque icons**:
  - `--ac-line`: `rgba(255, 255, 255, 0.08)`
  - `--ac-line-faint`: `rgba(255, 255, 255, 0.05)`
  - `--ac-line-strong`: `rgba(255, 255, 255, 0.14)`
  - `--ac-icon`: `#9d9da6`, `--ac-icon-faint`: `#585860`
- **Restrained accent & semantic status tokens**:
  - Single interactive accent `--ac-accent`: `#3b82f6` (`--ac-accent-hover`: `#2563eb`, `--ac-accent-soft`: `rgba(59, 130, 246, 0.14)`)
  - Speech waveform (`--ac-speech`: `#34b888`, `--ac-speech-dim`: `#258764`)
  - Cut silence (`--ac-cut`: `#d9534f`, `--ac-cut-soft`: `rgba(217, 83, 79, 0.09)`, `.ac-cut-hatch` diagonal hatch)
  - Fast-forward silence (`--ac-ff`: `#e5a93b`, `--ac-ff-soft`: `rgba(229, 169, 59, 0.08)`)
  - Removed the `indigo`/`purple` `brand` palette from `tailwind.config.js`.

## 2. Workspace Architecture & Components

### App Shell (`src/App.tsx`)
- Replaced the gradient purple/indigo scissors square, `macOS` pill badge, and boxed `max-w-6xl` margins with a full-viewport (`h-screen w-screen`) layout and a unified `44px` (`h-11`) top toolbar (`AutoCut` wordmark with monochrome `AudioLines` icon, inline filename + source resolution/fps + close control, `Open`, and `Export`).
- Hides the toolbar `Export` button while `MinimizedExportPill` displays active background export progress (`isExporting && !isModalOpen`) so progress is only shown once.

### Import Flow (`src/components/DropZone.tsx`)
- Replaced the oversized dashed card, hover scale transforms, SaaS marketing copy, and spinning `Sparkles` icon with a `440px` grounded import sheet (`Import video`), concise format metadata (`MP4 · MOV · MKV · WebM · M4V`), a static-bounds dashed drag highlight that fades opacity only, and a thin CSS ring spinner (`.ac-spinner`) during analysis.

### Video Viewport & Transport (`src/components/VideoPlayer.tsx`)
- Removed the giant centered indigo play circle, `rounded-2xl` floating frame border, and pulsing purple `FAST-FORWARD` pill.
- Added an integrated `40px` (`h-10`) transport bar below the unobstructed video canvas containing mute toggle, tabular timecode, active interval indicator, `SkipBack` (`⇧←`), `Play`/`Pause` (`Space`), `SkipForward` (`⇧→`), playback speed readout, and fullscreen toggle.

### Right Inspector Sidebar (`src/components/InspectorPanel.tsx`)
- Replaced the horizontal bottom `ControlBar` card (and layout-shifting expandable drawer, `Zap` pill, and red/purple tinted mode boxes) with a `272px` flush-sectioned right inspector sidebar (`divide-y divide-[var(--ac-line)]`):
  - **Silence mode**: Sliding-thumb segmented control (`Drop` | `Fast-forward`) and conditional `Playback speed` selector (`2×` | `4×` | `8×` | `16×`).
  - **Detection**: `Threshold` (`-55` to `-15 dB`), `Min silence` (`0.1` to `2.0 s`), and `Speech padding` (`50` to `500 ms`) `.ac-range` sliders with `Reset` and `Rescan` actions.
  - **Output**: Clean key-value summary (`Original`, `Edited`, `Time saved`, `Segments`), tuned to fit within the `960×680` minimum window dimensions without clipping even when `Fast-forward` speed options are visible.
- Removed obsolete `src/components/ControlBar.tsx`.

### Docked Waveform Timeline (`src/components/WaveformTimeline.tsx`)
- Docked full-width across the bottom of the workspace with a `36px` (`h-9`) toolbar and `24px` time ruler (`10px` tabular labels).
- Replaced bordered `Keep`/`Cut`/`8x` segment pill overlays and neon glowing playhead with muted speech bars, hatched cut regions, quiet plain text segment markers (`Cut` / `${speedMultiplier}×` + duration), and a crisp `1.5px` `--ac-accent` playhead.

### Export Dialog & Background Pill (`src/components/ExportModal.tsx`, `src/components/MinimizedExportPill.tsx`, `src/utils/exportPresets.ts`)
- Replaced nested card-in-card borders, indigo-to-purple progress gradients, `hover:scale-[1.02]` button scaling, and duplicate `Hide` text buttons with a `540px` flush-sectioned dialog, solid `--ac-accent` progress bar, non-overlapping quality preset metadata (`gap-3` with concise descriptions in `src/utils/exportPresets.ts`), and calm completion copy (`Export Complete`).
- Preserved all existing `data-testid` attributes and keyboard shortcuts (`Space`, `ArrowLeft`/`ArrowRight`, `Shift+ArrowLeft`/`Shift+ArrowRight`, `M`, `⌘O`, `⌘E`, `Escape`).

## 3. Verification

- `npm run build` (`tsc && vite build`) passed cleanly after all edits.
- Audited rendered builds at `1280×840` and `960×680` in headless Chrome (with mocked Tauri IPC) across Import, Editor (`Drop` and `Fast-forward`), Export Configure, Export Progress, and Minimized Pill states (`findings=0` via `stageshow` `layout-core.mjs`).
- Live Tauri IPC (`analyze_media`, `export_video`, and native media decoding) remains to be verified inside the Tauri desktop shell.
