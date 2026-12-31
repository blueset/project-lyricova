import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { swapExt } from "./path.js";

function sidecarPath(audioPath: string, ext: string): string {
  if (ext !== "lrc" && ext !== "lrcx") {
    throw new Error("Lyrics extension must be lrc or lrcx.");
  }
  return swapExt(audioPath, ext);
}

export function hasLyricSidecar(audioPath: string): boolean {
  return ["lrc", "lrcx"].some((ext) =>
    statSync(sidecarPath(audioPath, ext), { throwIfNoEntry: false })?.isFile(),
  );
}

export async function readLyricSidecar(audioPath: string, ext: string) {
  const path = sidecarPath(audioPath, ext);
  try {
    return await fs.readFile(path, "utf8");
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
      return null;
    }
    throw new Error(`Failed to read .${ext} lyrics.`, { cause });
  }
}

/** Only an explicit null removes a sidecar; empty text is a valid file. */
export async function writeLyricSidecar(
  audioPath: string,
  ext: string,
  lyrics: string | null,
): Promise<void> {
  const path = sidecarPath(audioPath, ext);
  if (lyrics === null) {
    await fs.rm(path, { force: true });
    return;
  }

  const temp = join(dirname(path), `.lyrics-${randomUUID()}.tmp`);
  const previous = statSync(path, { throwIfNoEntry: false });
  try {
    await fs.writeFile(temp, lyrics, { flag: "wx", mode: previous?.mode });
    await fs.rename(temp, path);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
