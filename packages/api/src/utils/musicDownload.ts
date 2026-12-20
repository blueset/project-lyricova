import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { probeMediaFile } from "./mp3Normalization.js";
import {
  hasAudioStream,
  isDetectedMusicFormatSupported,
} from "./musicFileTypes.js";

async function downloadDirectory(musicDirectory: string, filename: string) {
  const parts = path.dirname(filename).split(path.sep);
  const invalid = "Choose a filename inside the music directory.";
  if (path.isAbsolute(filename) || parts.includes(".."))
    throw new Error(invalid);

  const root = await realpath(musicDirectory);
  let directory = root;
  for (const part of parts) {
    if (part === "." || !part) continue;
    const next = path.join(directory, part);
    await mkdir(next, { recursive: true });
    directory = await realpath(next);
    const relative = path.relative(root, directory);
    if (relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) {
      throw new Error(invalid);
    }
  }
  return directory;
}

export async function saveMusicDownload(
  musicDirectory: string,
  filename: string,
  overwrite: boolean,
  download: (output: string) => Promise<void>,
): Promise<void> {
  const directory = await downloadDirectory(musicDirectory, filename);
  const destination = path.join(directory, path.basename(filename));

  const conflict = `A file named "${filename}" already exists.`;
  if (!overwrite && (await stat(destination, { throwIfNoEntry: false }))) {
    throw new Error(conflict);
  }

  // yt-dlp may still rewrite metadata on a skipped file with --no-overwrites.
  // Keep its postprocessors away from the library until the MP3 is complete.
  const staging = await mkdtemp(path.join(directory, ".lyricova-download-"));
  const output = path.join(staging, "audio.mp3");
  try {
    await download(output);
    const { streams, format } = await probeMediaFile(output).catch((cause) => {
      throw new Error("Could not verify the downloaded MP3.", { cause });
    });
    if (
      !hasAudioStream(streams) ||
      !isDetectedMusicFormatSupported(filename, format?.format_name)
    ) {
      throw new Error("The downloaded file is not MP3 audio.");
    }
    if (overwrite) {
      await rename(output, destination);
    } else {
      // Another download might have finished while this one was running.
      try {
        await copyFile(output, destination, constants.COPYFILE_EXCL);
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "EEXIST"
        ) {
          throw new Error(conflict, { cause: error });
        }
        throw error;
      }
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
