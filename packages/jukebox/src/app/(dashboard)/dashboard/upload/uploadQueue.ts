import {
  filePickerAccept,
  matchesFileFormat,
} from "@/frontendUtils/uploadFiles";

export const MAX_UPLOAD_FILE_SIZE = 500 * 1024 * 1024;
export const MAX_UPLOAD_BATCH_FILES = 50;
const musicFormats = {
  ".mp3": [
    "audio/mpeg",
    "audio/mp3",
    "audio/x-mp3",
    "audio/x-mpeg",
    "audio/mpeg3",
  ],
  ".flac": ["audio/flac", "audio/x-flac", "application/x-flac"],
  ".aiff": ["audio/aiff", "audio/x-aiff", "audio/aif", "audio/x-aif"],
};
export const MUSIC_FILE_ACCEPT = filePickerAccept(musicFormats);

export function uploadFileKey(
  file: Pick<File, "name" | "size" | "lastModified">,
): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

export function validateUploadFile(
  file: Pick<File, "name" | "size"> & { type?: string },
): string | null {
  if (!matchesFileFormat(file, musicFormats)) {
    return "Only MP3, FLAC, and AIFF files are supported.";
  }
  if (file.size === 0) {
    return "The file is empty.";
  }
  if (file.size > MAX_UPLOAD_FILE_SIZE) {
    return "File exceeds the 500 MiB limit.";
  }
  return null;
}
