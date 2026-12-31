import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../drizzle/client.js";
import { Songs } from "../drizzle/schema.js";
import type {
  LyricsForSongContract,
  SongForApiContract,
} from "../types/vocadb.js";
import { getJson } from "./httpFetch.js";
import { isDeepStrictEqual } from "node:util";

export interface ProviderSnapshot {
  requestedId: number;
  provider: "VocaDB" | "UtaiteDB";
  sourceId: number;
  fromOriginal: boolean;
  checkedAt: number | null;
  entries: LyricsForSongContract[];
}

export async function providerLyrics(
  requestedId: number,
  refresh: boolean,
): Promise<ProviderSnapshot> {
  const visited = new Set<string>();
  const updates: {
    id: number;
    old: unknown;
    lyrics: LyricsForSongContract[];
  }[] = [];
  async function resolve(
    id: number,
    utaite = false,
  ): Promise<ProviderSnapshot> {
    const song = await db.query.Songs.findFirst({
      where: and(
        utaite ? eq(Songs.utaiteDbId, id) : eq(Songs.id, id),
        isNull(Songs.deletionDate),
      ),
    });
    if (refresh && !visited.size && !song) throw new Error("Song not found.");
    const provider = utaite || id < 0 ? "UtaiteDB" : "VocaDB";
    const sourceId = id < 0 ? song?.utaiteDbId : id;
    if (!sourceId) throw new Error("No linked lyrics provider.");
    const key = `${provider}:${sourceId}`;
    if (visited.has(key) || visited.size >= 12)
      throw new Error("Invalid original song chain.");
    const fromOriginal = visited.size > 0;
    visited.add(key);
    const cached = song?.vocaDbJson as SongForApiContract | null;
    const base = { requestedId, provider, sourceId, fromOriginal } as const;
    if (!refresh && cached?.lyrics?.length)
      return { ...base, entries: cached.lyrics, checkedAt: null };
    if (!refresh && song?.originalId) {
      const original = await resolve(song.originalId);
      if (original.entries.length) return original;
    }
    const host = provider === "VocaDB" ? "vocadb.net" : "utaitedb.net";
    const data = await getJson<SongForApiContract>(
      `https://${host}/api/songs/${sourceId}`,
      { fields: "Lyrics" },
    );
    if (
      data.id !== sourceId ||
      !Array.isArray(data.lyrics) ||
      data.lyrics.some(
        (l) => !Number.isInteger(l.id) || typeof l.value !== "string",
      )
    )
      throw new Error("Invalid song lyrics response.");
    if (refresh && song)
      updates.push({ id: song.id, old: song.vocaDbJson, lyrics: data.lyrics });
    if (!data.lyrics.length) {
      if (data.originalVersionId && (!song?.originalId || refresh))
        return resolve(data.originalVersionId, provider === "UtaiteDB");
      if (refresh && song?.originalId) return resolve(song.originalId);
    }
    return { ...base, entries: data.lyrics, checkedAt: Date.now() };
  }
  const snapshot = await resolve(requestedId);
  // Resolve the entire fallback chain before touching any stored copy.
  if (updates.length)
    await db.transaction(async (tx) => {
      for (const update of updates) {
        const [result] = await tx
          .update(Songs)
          .set({
            vocaDbJson: sql`JSON_SET(COALESCE(${Songs.vocaDbJson}, JSON_OBJECT()), '$.lyrics', CAST(${JSON.stringify(update.lyrics)} AS JSON))`,
          })
          .where(
            and(
              eq(Songs.id, update.id),
              isNull(Songs.deletionDate),
              sql`${Songs.vocaDbJson} <=> CAST(${update.old == null ? null : JSON.stringify(update.old)} AS JSON)`,
            ),
          );
        if (!result.affectedRows) {
          const current = await tx.query.Songs.findFirst({
            where: eq(Songs.id, update.id),
          });
          const stored = current?.vocaDbJson as SongForApiContract | null;
          if (!isDeepStrictEqual(stored?.lyrics, update.lyrics))
            throw new Error("Song changed during refresh. Try again.");
        }
      }
    });
  return snapshot;
}
