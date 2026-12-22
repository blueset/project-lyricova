import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ID3_LYRICS_LANGUAGE } from "../models/MusicFile.js";
import { swapExt } from "./path.js";

const run = promisify(execFile);
const writer = fileURLToPath(
  new URL("../../scripts/write-media-tag.py", import.meta.url),
);

export async function writeMusicFileCover(
  fullPath: string,
  coverPath: string,
): Promise<void> {
  await run(process.env.MUTAGEN_PYTHON || "python3", [
    "-I",
    writer,
    "cover",
    fullPath,
    coverPath,
  ]);
}

/** An empty string clears only the tag; null also removes the sidecar files. */
export async function writeMusicFileLyrics(
  fullPath: string,
  lyrics: string | null,
): Promise<void> {
  const task = run(process.env.MUTAGEN_PYTHON || "python3", [
    "-I",
    writer,
    "lyrics",
    fullPath,
    ID3_LYRICS_LANGUAGE,
  ]);
  const { stdin } = task.child;
  await Promise.all([
    task,
    stdin && pipeline([Buffer.from(lyrics ?? "")], stdin),
  ]);

  if (lyrics === null) {
    for (const ext of ["lrc", "lrcx"]) {
      await rm(swapExt(fullPath, ext), { force: true });
    }
  }
}
