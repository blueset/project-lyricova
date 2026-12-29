import fs from "fs";
import Path from "path";
import { hashFile } from "hasha";
import pLimit from "p-limit";
import { SUPPORTED_MUSIC_FILE_GLOB } from "./musicFileTypes.js";
import { eq } from "drizzle-orm";
import { db } from "../drizzle/client.js";
import { MusicFiles, FileInPlaylists } from "../drizzle/schema.js";
import { ID3_LYRICS_LANGUAGE } from "../models/MusicFile.js";
import { MUSIC_FILES_PATH } from "./secret.js";
import { writeAsync as ffMetadataWrite } from "./ffmetadata.js";
import { probeMediaFile } from "./mp3Normalization.js";

/**
 * Drizzle port of the filesystem/audio-coupled `MusicFile` model methods
 * (getSongMetadata / buildSongEntry / updateSongEntry / writeToFile).
 * Audio parsing (ffprobe), hashing (hasha) and ID3 writing (ffMetadataWrite) are
 * unchanged; all persistence goes through the Drizzle client.
 */

const SONG_ID_TAG = "LyricovaSongID";
const ALBUM_ID_TAG = "LyricovaAlbumID";
const PLAYLIST_IDS_TAG = "LyricovaPlaylistIDs";

interface GenericMetadata {
  trackName?: string;
  trackSortOrder?: string;
  artistName?: string;
  artistSortOrder?: string;
  albumName?: string;
  albumSortOrder?: string;
  hasCover: boolean;
  duration: number;
  fileSize?: number;
  songId?: string;
  albumId?: string;
  playlists: string[];
  lyrics?: string;
}

type MusicFileRow = typeof MusicFiles.$inferSelect;

export function fullPathOf(relPath: string): string {
  return Path.resolve(MUSIC_FILES_PATH!, relPath);
}

// Serialize REST and GraphQL scans from the initial snapshot through the writes.
export const runMusicFileScan = pLimit(1);

export async function planMusicFileScan() {
  const entries = await db.query.MusicFiles.findMany({
    columns: { id: true, path: true, hash: true, hasLyrics: true },
  });
  const toAdd = new Set(
    fs.globSync(`**/*.${SUPPORTED_MUSIC_FILE_GLOB}`, { cwd: MUSIC_FILES_PATH }),
  );
  const toDelete: string[] = [];
  const toUpdate: typeof entries = [];
  for (const entry of entries) {
    if (entry.path === null) continue;
    if (toAdd.delete(entry.path)) toUpdate.push(entry);
    else toDelete.push(entry.path);
  }
  return { toAdd, toDelete, toUpdate };
}

export function isDuplicateEntry(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause = error.cause ?? error;
  return (
    typeof cause === "object" && "code" in cause && cause.code === "ER_DUP_ENTRY"
  );
}

async function getSongMetadata(
  fullPath: string,
  signal?: AbortSignal,
): Promise<GenericMetadata> {
  const metadata = await probeMediaFile(fullPath, signal);
  const tags = metadata.format?.tags ?? {};
  const duration = parseFloat(metadata.format?.duration ?? "");
  let playlists: string[] = [];

  if (tags[PLAYLIST_IDS_TAG]) {
    playlists = tags[PLAYLIST_IDS_TAG].split(",");
  }

  const columns: GenericMetadata = {
    trackName: tags.title || tags.TITLE || undefined,
    trackSortOrder: tags["title-sort"] || tags.TITLESORT || undefined,
    artistName: tags.artist || tags.ARTIST || undefined,
    artistSortOrder: tags["artist-sort"] || tags.ARTISTSORT || undefined,
    albumName: tags.album || tags.ALBUM || undefined,
    albumSortOrder: tags["album-sort"] || tags.ALBUMSORT || undefined,
    hasCover: metadata.streams.some((val) => val.codec_type === "video"),
    duration: isNaN(duration) ? -1 : duration,
    fileSize: parseInt(metadata.format?.size ?? ""),
    playlists,
  };

  const songId = tags[SONG_ID_TAG] || undefined;
  if (songId !== undefined) columns.songId = songId;
  const albumId = tags[ALBUM_ID_TAG] || undefined;
  if (albumId !== undefined) columns.albumId = albumId;
  const lyrics =
    tags[`lyrics-${ID3_LYRICS_LANGUAGE}`] || tags.LYRICS || undefined;
  if (lyrics !== undefined) columns.lyrics = lyrics;

  return columns;
}

export interface BuiltSongEntry {
  values: Record<string, unknown>;
  playlistSlugs: string[];
}

/** Build the insert values for a new music file at `fullPath`. */
export async function buildSongEntry(
  fullPath: string,
  signal?: AbortSignal,
): Promise<BuiltSongEntry> {
  const md5Promise = hashFile(fullPath, { algorithm: "md5", signal });
  const metadataPromise = getSongMetadata(fullPath, signal);
  const [md5, songMetadata] = await Promise.all([
    md5Promise,
    metadataPromise,
  ]);
  const {
    songId,
    albumId,
    playlists,
    lyrics: _lyrics,
    ...metadata
  } = songMetadata;
  const lrcPath = fullPath.substr(0, fullPath.lastIndexOf(".")) + ".lrc";
  const hasLyrics = fs.existsSync(lrcPath);

  const values: Record<string, unknown> = {
    path: Path.relative(MUSIC_FILES_PATH!, fullPath),
    hasLyrics,
    hash: md5,
    needReview: true,
    ...metadata,
  };
  if (songId && parseInt(songId)) values.songId = parseInt(songId);
  // NOTE: preserves the original model behaviour (writes albumId into songId).
  if (albumId && parseInt(albumId)) values.songId = parseInt(albumId);

  return { values, playlistSlugs: playlists };
}

/** Replace the FileInPlaylist rows for a file with the given playlist slugs. */
export async function replaceFilePlaylists(
  fileId: number,
  slugs: string[],
): Promise<void> {
  await db.delete(FileInPlaylists).where(eq(FileInPlaylists.fileId, fileId));
  const now = new Date();
  let sortOrder = 0;
  for (const slug of [...new Set(slugs)]) {
    await db.insert(FileInPlaylists).values({
      fileId,
      playlistId: slug,
      sortOrder: sortOrder++,
      creationDate: now,
      updatedOn: now,
    });
  }
}

/**
 * Update an existing music file row from its file on disk. Returns true if the
 * row was updated, false if unchanged (mirrors the model's null return).
 */
export async function updateSongEntry(
  file: Pick<MusicFileRow, "id" | "path" | "hasLyrics" | "hash">,
): Promise<boolean> {
  try {
    if (file.path === null) return false;
    const fullPath = fullPathOf(file.path);
    const lrcPath = fullPath.substr(0, fullPath.lastIndexOf(".")) + ".lrc";
    const hasLyrics = fs.existsSync(lrcPath);
    let needUpdate = hasLyrics !== file.hasLyrics;
    const fileSize = fs.statSync(fullPath).size;
    const md5 = await hashFile(fullPath, { algorithm: "md5" });
    needUpdate = needUpdate || md5 !== file.hash;
    if (!needUpdate) return false;

    const {
      songId,
      albumId,
      playlists,
      lyrics: _lyrics,
      ...metadata
    } = await getSongMetadata(fullPath);
    const set: Record<string, unknown> = {
      path: Path.relative(MUSIC_FILES_PATH!, fullPath),
      hasLyrics,
      fileSize,
      hash: md5,
      needReview: true,
      updatedOn: new Date(),
      ...metadata,
    };
    if (songId !== undefined) set.songId = parseInt(songId);
    if (albumId !== undefined) set.albumId = parseInt(albumId);
    await db.update(MusicFiles).set(set).where(eq(MusicFiles.id, file.id));
    await replaceFilePlaylists(file.id, playlists);
    return true;
  } catch (e) {
    console.error("Error occurred while updating song entry", e);
    return false;
  }
}

/** Write partial metadata (ID3 tags) to the audio file. */
export async function writeMetadataToFile(
  file: Pick<MusicFileRow, "path">,
  data: Partial<MusicFileRow>,
): Promise<void> {
  if (file.path === null) {
    throw new Error("Music file path is missing.");
  }
  let mapping: {
    trackSortOrder: string;
    artistSortOrder: string;
    albumSortOrder: string;
  };
  if (file.path.toLowerCase().endsWith(".flac")) {
    mapping = {
      trackSortOrder: "TITLESORT",
      artistSortOrder: "ARTISTSORT",
      albumSortOrder: "ALBUMSORT",
    };
  } else {
    mapping = {
      trackSortOrder: "title-sort",
      artistSortOrder: "artist-sort",
      albumSortOrder: "album-sort",
    };
  }
  const forceId3v2 = file.path.toLowerCase().endsWith(".aiff");
  await ffMetadataWrite(
    fullPathOf(file.path),
    {
      title: data.trackName ?? undefined,
      [mapping.trackSortOrder]: data.trackSortOrder ?? undefined,
      album: data.albumName ?? undefined,
      [mapping.albumSortOrder]: data.albumSortOrder ?? undefined,
      artist: data.artistName ?? undefined,
      [mapping.artistSortOrder]: data.artistSortOrder ?? undefined,
      [SONG_ID_TAG]: `${data.songId}`,
      [ALBUM_ID_TAG]: `${data.albumId}`,
    },
    { preserveStreams: true, forceId3v2 },
  );
}
