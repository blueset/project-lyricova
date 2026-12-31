import { MUSIC_FILES_PATH } from "../../../utils/secret.js";
import { writeMusicFileLyrics } from "../../../utils/embeddedTags.js";
import fs from "fs";
import pLimit from "p-limit";
import { hashFile } from "hasha";
import { desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { db } from "../../../drizzle/client.js";
import {
  MusicFiles,
  Playlists,
  FileInPlaylists,
} from "../../../drizzle/schema.js";
import { updatePlaylistsOfFileAsTags } from "../../../utils/musicFileTags.js";
import {
  buildSongEntry,
  updateSongEntry,
  writeMetadataToFile,
  replaceFilePlaylists,
  fullPathOf,
  isDuplicateEntry,
  planMusicFileScan,
  runMusicFileScan,
} from "../../../utils/musicFileScan.js";
import Path from "path";
import { GraphQLError } from "graphql";
import {
  hasLyricSidecar,
  writeLyricSidecar,
} from "../../../utils/lyricSidecars.js";
import { builder } from "../builder.js";
import { MusicFileRef } from "../types/refs.js";
import type {
  MusicFilesScanOutcomeShape,
  MusicFilesPaginationEdgeShape,
} from "../types/pagination.js";
import {
  MusicFilesPaginationRef,
  MusicFilesScanOutcomeRef,
} from "../types/pagination.js";
import type { PubSubSessionPayload } from "../pubsub.js";
import { pubsub, TOPIC_MUSIC_FILE_SCAN_PROGRESS } from "../pubsub.js";

function musicFilePath(path: string | null): string {
  if (path === null) {
    throw new GraphQLError("Music file path is missing.");
  }
  return path;
}

const MusicFileInput = builder.inputType("MusicFileInput", {
  description: "Write metadata to music file.",
  fields: (t) => ({
    songId: t.int({
      required: false,
      description: "ID of corresponding song in database.",
    }),
    albumId: t.int({
      required: false,
      description: "ID of corresponding album in database.",
    }),
    trackName: t.string({
      required: false,
      description: "Name of the track stored in file.",
    }),
    trackSortOrder: t.string({
      required: false,
      description: "Sort order key of name of the track stored in file.",
    }),
    albumName: t.string({
      required: false,
      description: "Album of the track stored in file.",
    }),
    albumSortOrder: t.string({
      required: false,
      description: "Sort order key of album of the track stored in file.",
    }),
    artistName: t.string({
      required: false,
      description: "Artist of the track stored in file.",
    }),
    artistSortOrder: t.string({
      required: false,
      description: "Sort order key of artist of the track stored in file.",
    }),
  }),
});

const MusicFilesQueryOptions = builder.inputType("MusicFilesQueryOptions", {
  description: "Music files query options",
  fields: (t) => ({
    needReview: t.boolean({
      required: false,
      description: "Filter by review status of files",
    }),
  }),
});

async function writeLyricsToMusicFileImpl(
  fileId: number,
  lyrics: string | null,
): Promise<boolean> {
  const file = await db.query.MusicFiles.findFirst({
    where: eq(MusicFiles.id, fileId),
  });
  if (!file) return false;
  const fullPath = fullPathOf(musicFilePath(file.path));

  try {
    await writeMusicFileLyrics(fullPath, lyrics);
  } catch (e) {
    console.error("Error while writing lyrics tag:", e);
    return false;
  }

  const [hash, { size }] = await Promise.all([
    hashFile(fullPath, { algorithm: "md5" }),
    fs.promises.stat(fullPath),
  ]);
  await db
    .update(MusicFiles)
    .set({
      hash,
      fileSize: size,
      ...(lyrics === null && { hasLyrics: false }),
      updatedOn: new Date(),
    })
    .where(eq(MusicFiles.id, fileId));
  return true;
}

builder.mutationField("scan", (t) =>
  t.field({
    type: MusicFilesScanOutcomeRef,
    authScopes: { admin: true },
    args: { sessionId: t.arg.string({ required: false }) },
    resolve: (_root, { sessionId }) =>
      runMusicFileScan(async () => {
        const publish = (
          payload: PubSubSessionPayload<MusicFilesScanOutcomeShape>,
        ) => pubsub.publish(TOPIC_MUSIC_FILE_SCAN_PROGRESS, payload);
        const { toAdd, toUpdate, toDelete } = await planMusicFileScan();
        const total = toAdd.size + toDelete.length + toUpdate.length;
        const progressObj: MusicFilesScanOutcomeShape = {
          added: 0,
          deleted: 0,
          updated: 0,
          unchanged: 0,
          total,
        };
        if (sessionId) await publish({ sessionId, data: progressObj });

        if (toDelete.length) {
          await db.delete(MusicFiles).where(inArray(MusicFiles.path, toDelete));
        }

        console.log("entries deleted.");
        progressObj.deleted = toDelete.length;
        if (sessionId) await publish({ sessionId, data: progressObj });

        const limit = pLimit(10);

        if (toAdd.size) {
          const entriesToAdd = await limit.map(toAdd, (filePath) =>
            buildSongEntry(fullPathOf(filePath)),
          );

          console.log("entries_to_add done.");

          const now = new Date();
          const insertionResults = await limit.map(
            entriesToAdd,
            async (built) => {
              const filePath = built.values.path;
              if (typeof filePath !== "string") {
                throw new Error("Scanned music file path is missing.");
              }
              let fileId: number;
              try {
                const inserted = await db.insert(MusicFiles).values({
                  ...built.values,
                  creationDate: now,
                  updatedOn: now,
                });
                fileId = inserted[0].insertId;
              } catch (error) {
                if (!isDuplicateEntry(error)) throw error;
                const existing = await db.query.MusicFiles.findFirst({
                  columns: { path: true },
                  where: eq(MusicFiles.path, filePath),
                });
                if (existing?.path !== filePath) throw error;
                return false;
              }
              if (built.playlistSlugs.length > 0)
                await replaceFilePlaylists(fileId, built.playlistSlugs);
              return true;
            },
          );
          const added = insertionResults.filter(Boolean).length;
          progressObj.added += added;
          progressObj.unchanged += insertionResults.length - added;
        }

        console.log("entries added.");

        if (toUpdate.length) {
          await limit.map(toUpdate, async (entry) => {
            const updated = await updateSongEntry(entry);
            if (!updated) progressObj.unchanged++;
            else progressObj.updated++;
            if (
              sessionId &&
              (progressObj.updated + progressObj.unchanged) % 10 === 0
            )
              if (sessionId) await publish({ sessionId, data: progressObj });
          });
        }
        if (sessionId) await publish({ sessionId, data: progressObj });

        console.log("entries updated.");

        return progressObj;
      }),
  }),
);

builder.mutationField("scanByPath", (t) =>
  t.field({
    type: MusicFileRef,
    nullable: true,
    authScopes: { admin: true },
    description:
      "Scan a single file based on its path. This may create, update or delete an entry.",
    args: {
      path: t.arg.string({
        description: "Path to scan relative to MUSIC_DATA_PATH.",
      }),
    },
    resolve: (_root, { path }) =>
      runMusicFileScan(async () => {
        const fullPath = Path.resolve(MUSIC_FILES_PATH!, path);
        if (fs.existsSync(fullPath)) {
          const file = await db.query.MusicFiles.findFirst({
            where: eq(MusicFiles.path, path),
          });
          let fileId: number;
          if (!file) {
            const built = await buildSongEntry(fullPath);
            const now = new Date();
            const inserted = await db.insert(MusicFiles).values({
              ...built.values,
              creationDate: now,
              updatedOn: now,
            });
            fileId = inserted[0].insertId;
            if (built.playlistSlugs.length > 0)
              await replaceFilePlaylists(fileId, built.playlistSlugs);
          } else {
            fileId = file.id;
            await updateSongEntry(file);
          }
          return (await db.query.MusicFiles.findFirst({
            where: eq(MusicFiles.id, fileId),
          }))!;
        } else {
          await db.delete(MusicFiles).where(eq(MusicFiles.path, path));
          return null;
        }
      }),
  }),
);

builder.queryField("musicFiles", (t) =>
  t.field({
    type: MusicFilesPaginationRef,
    args: {
      after: t.arg.string({ required: false }),
      first: t.arg.int({ defaultValue: 25 }),
      options: t.arg({ type: MusicFilesQueryOptions, required: false }),
    },
    resolve: async (_root, { first, after, options }) => {
      if (after === null || after === undefined) {
        after = "-1";
      }

      const offset = parseInt(after) + 1;

      const whereClause =
        options &&
        options.needReview !== undefined &&
        options.needReview !== null
          ? eq(MusicFiles.needReview, options.needReview)
          : undefined;

      const count = await db.$count(MusicFiles, whereClause);
      const rows = await db.query.MusicFiles.findMany({
        offset,
        limit: first < 0 ? undefined : first,
        where: whereClause,
      });
      const edges: MusicFilesPaginationEdgeShape[] = rows.map((r, idx) => ({
        cursor: `${offset + idx}`,
        node: r,
      }));
      const endCursor =
        edges.length > 0 ? edges[edges.length - 1]!.cursor : after;
      return {
        totalCount: count,
        edges,
        pageInfo: {
          endCursor: endCursor,
          hasNextPage: offset + first < count,
        },
      };
    },
  }),
);

builder.queryField("searchMusicFiles", (t) =>
  t.field({
    type: [MusicFileRef],
    args: { keywords: t.arg.string() },
    resolve: async (_root, { keywords }) =>
      db.query.MusicFiles.findMany({
        where: sql`match (path, trackName, trackSortOrder, artistName, artistSortOrder, albumName, albumSortOrder) against (${keywords} in boolean mode)`,
      }),
  }),
);

builder.queryField("musicFile", (t) =>
  t.field({
    type: MusicFileRef,
    nullable: true,
    args: { id: t.arg.int() },
    resolve: async (_root, { id }) =>
      (await db.query.MusicFiles.findFirst({ where: eq(MusicFiles.id, id) })) ??
      null,
  }),
);

builder.mutationField("writeTagsToMusicFile", (t) =>
  t.field({
    type: MusicFileRef,
    authScopes: { admin: true },
    args: { id: t.arg.int(), data: t.arg({ type: MusicFileInput }) },
    resolve: async (_root, { id, data }) => {
      const song = await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, id),
      });
      if (!song) {
        throw new GraphQLError(`Music file with id ${id} is not found.`);
      }

      await writeMetadataToFile(song, data);

      const hash = await hashFile(fullPathOf(musicFilePath(song.path)), {
        algorithm: "md5",
      });
      await db
        .update(MusicFiles)
        .set({ ...data, hash, updatedOn: new Date() })
        .where(eq(MusicFiles.id, id));

      return (await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, id),
      }))!;
    },
  }),
);

const LyricFormat = builder.enumType("LyricFormat", {
  values: {
    LRC: { value: "lrc" },
    LRCX: { value: "lrcx" },
  },
});

async function updateLyricSidecar(
  fileId: number,
  ext: string,
  lyrics: string | null,
) {
  const file = await db.query.MusicFiles.findFirst({
    where: eq(MusicFiles.id, fileId),
  });
  if (!file)
    throw new GraphQLError(`Music file with id ${fileId} is not found.`);
  const audioPath = fullPathOf(musicFilePath(file.path));
  try {
    await writeLyricSidecar(audioPath, ext, lyrics);
  } catch (cause) {
    const action = lyrics === null ? "remove" : "write";
    throw new Error(`Failed to ${action} lyric sidecar.`, { cause });
  }
  try {
    const [result] = await db
      .update(MusicFiles)
      .set({ hasLyrics: hasLyricSidecar(audioPath), updatedOn: new Date() })
      .where(eq(MusicFiles.id, fileId));
    if (!result.affectedRows) throw new Error("Music file no longer exists.");
  } catch (cause) {
    const action = lyrics === null ? "removed" : "saved";
    throw new Error(`Lyric sidecar ${action} but metadata update failed.`, {
      cause,
    });
  }
  return true;
}

builder.mutationField("writeLyrics", (t) =>
  t.boolean({
    authScopes: { admin: true },
    description: "Write lyrics to a separate file",
    args: {
      fileId: t.arg.int({ description: "Music file ID" }),
      lyrics: t.arg.string({ description: "Lyrics file content" }),
      ext: t.arg.string({
        description: "Lyrics file extension",
        defaultValue: "lrc",
      }),
    },
    resolve: (_root, { fileId, lyrics, ext }) =>
      updateLyricSidecar(fileId, ext, lyrics),
  }),
);

builder.mutationField("removeLyricSidecar", (t) =>
  t.boolean({
    authScopes: { admin: true },
    description: "Remove one lyric sidecar without modifying the audio file.",
    args: {
      fileId: t.arg.int(),
      format: t.arg({ type: LyricFormat }),
    },
    resolve: (_root, { fileId, format }) =>
      updateLyricSidecar(fileId, format, null),
  }),
);

builder.mutationField("writeLyricsToMusicFile", (t) =>
  t.boolean({
    authScopes: { admin: true },
    description: "Write lyrics to music file as a tag",
    args: {
      fileId: t.arg.int({ description: "Music file ID" }),
      lyrics: t.arg.string({ description: "Lyrics content" }),
    },
    resolve: (_root, { fileId, lyrics }) =>
      writeLyricsToMusicFileImpl(fileId, lyrics),
  }),
);

builder.mutationField("removeLyrics", (t) =>
  t.boolean({
    authScopes: { admin: true },
    description: "Remove lyrics of a file",
    args: { fileId: t.arg.int({ description: "Music file ID" }) },
    resolve: (_root, { fileId }) => writeLyricsToMusicFileImpl(fileId, null),
  }),
);

builder.mutationField("setPlaylistsOfFile", (t) =>
  t.field({
    type: MusicFileRef,
    authScopes: { admin: true },
    description:
      "Set which playlist a file belong to, this replaces existing values.",
    args: {
      fileId: t.arg.int({ description: "Music file ID" }),
      playlistSlugs: t.arg.stringList({ description: "Playlists to set" }),
    },
    resolve: async (_root, { fileId, playlistSlugs }) => {
      const file = await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      });
      if (!file) {
        throw new Error("Music file is not found.");
      }
      const playlists = await db.query.Playlists.findMany({
        where: inArray(Playlists.slug, playlistSlugs),
      });
      if (playlists.length !== playlistSlugs.length) {
        throw new Error(
          "Some or all playlist slugs are not found in database.",
        );
      }

      // Replace the file's playlist memberships (mirrors Sequelize $set).
      const now = new Date();
      await db
        .delete(FileInPlaylists)
        .where(eq(FileInPlaylists.fileId, fileId));
      for (const slug of playlistSlugs) {
        await db.insert(FileInPlaylists).values({
          fileId,
          playlistId: slug,
          sortOrder: 0,
          creationDate: now,
          updatedOn: now,
        });
      }
      await updatePlaylistsOfFileAsTags(fileId);
      return (await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      }))!;
    },
  }),
);

builder.mutationField("toggleMusicFileReviewStatus", (t) =>
  t.field({
    type: MusicFileRef,
    authScopes: { admin: true },
    description: "Write lyrics to music file as a tag",
    args: {
      fileId: t.arg.int({ description: "Music file ID" }),
      needReview: t.arg.boolean({
        description: "If the file still needs review",
      }),
    },
    resolve: async (_root, { fileId, needReview }) => {
      const file = await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      });
      if (!file) {
        throw new Error("Music file is not found.");
      }
      await db
        .update(MusicFiles)
        .set({ needReview, updatedOn: new Date() })
        .where(eq(MusicFiles.id, fileId));
      return (await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      }))!;
    },
  }),
);

builder.mutationField("bumpPlayCount", (t) =>
  t.int({
    authScopes: { admin: true },
    description: "Bump play count of a file",
    args: { fileId: t.arg.int({ description: "Music file ID" }) },
    resolve: async (_root, { fileId }) => {
      const file = await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      });
      if (!file) return 0;
      const playCount = file.playCount + 1;
      // silent: preserve updatedOn.
      await db
        .update(MusicFiles)
        .set({ playCount, lastPlayed: new Date() })
        .where(eq(MusicFiles.id, fileId));
      return playCount;
    },
  }),
);

builder.mutationField("updateMusicFileStats", (t) =>
  t.field({
    type: MusicFileRef,
    authScopes: { admin: true },
    args: {
      fileId: t.arg.int({ description: "Music file ID" }),
      playCount: t.arg.int({ description: "Play count" }),
      lastPlayed: t.arg({
        type: "Timestamp",
        required: false,
        description: "Last played",
      }),
    },
    resolve: async (_root, { fileId, playCount, lastPlayed }) => {
      const file = await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      });
      if (!file) throw new Error("Music file is not found.");
      await db
        .update(MusicFiles)
        .set({
          playCount,
          lastPlayed: lastPlayed ?? null,
          updatedOn: new Date(),
        })
        .where(eq(MusicFiles.id, fileId));
      return (await db.query.MusicFiles.findFirst({
        where: eq(MusicFiles.id, fileId),
      }))!;
    },
  }),
);

builder.queryField("newMusicFiles", (t) =>
  t.field({
    type: [MusicFileRef],
    description: "Get music files added in 30 days",
    resolve: async () => {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return db.query.MusicFiles.findMany({
        where: gte(MusicFiles.creationDate, thirtyDaysAgo),
        orderBy: [desc(MusicFiles.creationDate)],
      });
    },
  }),
);

builder.queryField("recentlyReviewedMusicFiles", (t) =>
  t.field({
    type: [MusicFileRef],
    description: "Get music files reviewed in 30 days",
    resolve: async () => {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return db.query.MusicFiles.findMany({
        where: gte(MusicFiles.updatedOn, thirtyDaysAgo),
        orderBy: [desc(MusicFiles.updatedOn)],
      });
    },
  }),
);

builder.queryField("recentMusicFiles", (t) =>
  t.field({
    type: [MusicFileRef],
    description: "Get music files played in 30 days",
    resolve: async () => {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return db.query.MusicFiles.findMany({
        where: gte(MusicFiles.lastPlayed, thirtyDaysAgo),
        orderBy: [desc(MusicFiles.lastPlayed)],
      });
    },
  }),
);

builder.queryField("popularMusicFiles", (t) =>
  t.field({
    type: [MusicFileRef],
    description: "Get music files played the most",
    args: { limit: t.arg.int({ description: "Limit of results" }) },
    resolve: async (_root, { limit }) =>
      db.query.MusicFiles.findMany({
        where: gt(MusicFiles.playCount, 0),
        orderBy: [desc(MusicFiles.playCount), desc(MusicFiles.lastPlayed)],
        limit,
      }),
  }),
);
