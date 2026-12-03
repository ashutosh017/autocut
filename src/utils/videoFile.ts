import { open } from "@tauri-apps/plugin-dialog";

export const SUPPORTED_VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "m4v"] as const;

const SUPPORTED_EXTENSION_SET = new Set<string>(SUPPORTED_VIDEO_EXTENSIONS);

/** Checks whether a file path has a supported video container extension. */
export function isSupportedVideoPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SUPPORTED_EXTENSION_SET.has(ext);
}

/** Selects the first supported video path from a dropped path list, falling back to the first entry. */
export function pickSupportedDropPath(paths: string[]): string | null {
  if (paths.length === 0) return null;
  return paths.find(isSupportedVideoPath) ?? paths[0];
}

/** Opens the native file picker filtered to supported video formats. */
export async function pickVideoFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    filters: [
      {
        name: "Video Files",
        extensions: [...SUPPORTED_VIDEO_EXTENSIONS],
      },
    ],
  });

  return typeof selected === "string" && selected.length > 0 ? selected : null;
}
