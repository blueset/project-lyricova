import type { Format, SavedLyrics } from "./state/sliceTypes";

export interface FileChange {
  format: Format;
  action: "keep" | "create" | "update" | "remove";
  text: string | null;
}

export function planSave(
  saved: SavedLyrics,
  edited: Partial<SavedLyrics>,
): FileChange[] {
  return (["lrc", "lrcx"] as const).map((format): FileChange => {
    const previous = saved[format];
    const text = edited[format];
    if (text === undefined || text === previous)
      return { format, action: "keep", text: previous };
    return {
      format,
      text,
      action:
        text === null ? "remove" : previous === null ? "create" : "update",
    };
  });
}

export function fileChanges({ saved, lrc, lrcx, removals }: SavedBuffers) {
  const edited: Partial<SavedLyrics> = {};
  if (lrc !== (saved.lrc ?? "")) edited.lrc = lrc;
  if (lrcx !== (saved.lrcx ?? saved.lrc ?? "")) edited.lrcx = lrcx;
  for (const format of removals) edited[format] = null;
  return planSave(saved, edited);
}

interface SavedBuffers {
  saved: SavedLyrics;
  lrc: string;
  lrcx: string;
  removals: Format[];
}
