import { getJson, getText, HttpError } from "../../../utils/httpFetch.js";
import { parseHmikuPage, parseHmikuSearch } from "../../../utils/hmiku.js";
import {
  fetchVocaloidLyrics,
  searchVocaloidLyrics,
  type VocaloidLyricsEntry,
  type VocaloidLyricsSearchResult,
} from "../../../utils/vocaloidLyricsWiki.js";
import { eq } from "drizzle-orm";
import { db } from "../../../drizzle/client.js";
import { Songs } from "../../../drizzle/schema.js";
import type {
  SongForApiContract,
  LyricsForSongContract,
} from "../../../types/vocadb.js";
import { LyricsProviderManager, LyricsSearchRequest } from "lyrics-kit/service";
import type { Lyrics, LyricsMetadata } from "lyrics-kit/core";
import { GraphQLError } from "graphql";
import {
  providerLyrics,
  type ProviderSnapshot,
} from "../../../utils/vocaDbLyrics.js";
import _ from "lodash";
import { builder } from "../builder.js";
import { pubsub, TOPIC_LYRICS_KIT_RESULT } from "../pubsub.js";

interface HmikuAtWikiSearchResultEntry {
  id: string;
  name: string;
  desc: string;
}

const HmikuAtWikiSearchResultEntryRef =
  builder.objectRef<HmikuAtWikiSearchResultEntry>(
    "HmikuAtWikiSearchResultEntry",
  );

HmikuAtWikiSearchResultEntryRef.implement({
  description: "A search result from 初音ミク@wiki.",
  fields: (t) => ({
    id: t.exposeString("id", { description: "Entry ID." }),
    name: t.exposeString("name", { description: "Entry name." }),
    desc: t.exposeString("desc", {
      description: "A short summary of contents in the entry.",
    }),
  }),
});

interface HmikuAtWikiEntry {
  id: string;
  name: string;
  furigana: string;
  lyrics: string;
}

const HmikuAtWikiEntryRef =
  builder.objectRef<HmikuAtWikiEntry>("HmikuAtWikiEntry");

HmikuAtWikiEntryRef.implement({
  description: "A lyrics entry from 初音ミク@wiki.",
  fields: (t) => ({
    id: t.exposeString("id", { description: "Entry ID." }),
    name: t.exposeString("name", { description: "Entry name." }),
    furigana: t.exposeString("furigana", {
      description: "Furigana of the entry name.",
    }),
    lyrics: t.exposeString("lyrics", { description: "Lyrics content." }),
  }),
});

const VocaDBLyricsEntryRef =
  builder.objectRef<LyricsForSongContract>("VocaDBLyricsEntry");

VocaDBLyricsEntryRef.implement({
  description: "A lyrics entry from VocaDB.",
  fields: (t) => ({
    id: t.exposeInt("id", { description: "Lyrics entry ID." }),
    cultureCodes: t.exposeStringList("cultureCodes", {
      description: "Language/culture codes.",
      nullable: true,
    }),
    source: t.exposeString("source", {
      description: "Source of lyrics.",
      nullable: true,
    }),
    translationType: t.string({
      description: "Type of translation.",
      nullable: true,
      resolve: (e) => e.translationType,
    }),
    url: t.exposeString("url", {
      description: "URL of the source.",
      nullable: true,
    }),
    value: t.exposeString("value", {
      description: "Lyrics content.",
      nullable: true,
    }),
  }),
});

const snapshotRef = builder.objectRef<ProviderSnapshot>("VocaDBLyricsSnapshot");
snapshotRef.implement({
  fields: (t) => ({
    requestedId: t.exposeInt("requestedId"),
    provider: t.exposeString("provider"),
    sourceId: t.exposeInt("sourceId"),
    fromOriginal: t.exposeBoolean("fromOriginal"),
    checkedAt: t.field({
      type: "Timestamp",
      nullable: true,
      resolve: (s) => s.checkedAt,
    }),
    entries: t.field({
      type: [VocaDBLyricsEntryRef],
      resolve: (s) => s.entries,
    }),
  }),
});
builder.queryField("vocaDBLyricsSnapshot", (t) =>
  t.field({
    type: snapshotRef,
    authScopes: { admin: true },
    args: { id: t.arg.int() },
    resolve: (_, args) => providerLyrics(args.id, false),
  }),
);
builder.mutationField("refreshVocaDBLyrics", (t) =>
  t.field({
    type: snapshotRef,
    authScopes: { admin: true },
    args: { id: t.arg.int() },
    resolve: (_, args) => providerLyrics(args.id, true),
  }),
);

interface LyricsKitLyricsEntry {
  lyrics: string;
  quality?: number;
  isMatched: boolean;
  metadata: LyricsMetadata;
  tags: Record<string, unknown>;
}

export const LyricsKitLyricsEntryRef = builder.objectRef<LyricsKitLyricsEntry>(
  "LyricsKitLyricsEntry",
);

LyricsKitLyricsEntryRef.implement({
  description: "A lyrics entry from lyrics-kit search engine.",
  fields: (t) => ({
    lyrics: t.exposeString("lyrics"),
    quality: t.exposeFloat("quality", {
      description: "Quality of the matching.",
      nullable: true,
    }),
    isMatched: t.exposeBoolean("isMatched", {
      description: "If the query is matched in this entry.",
    }),
    metadata: t.field({ type: "JSONObject", resolve: (e) => e.metadata }),
    tags: t.field({ type: "JSONObject", resolve: (e) => e.tags }),
  }),
});

const LyricsKitSearchOptions = builder.inputType("LyricsKitSearchOptions", {
  fields: (t) => ({
    useLRCX: t.boolean({
      description: "Whether to output LRCX syntax.",
      defaultValue: false,
    }),
    duration: t.float({
      description: "Duration of the song (if known).",
      defaultValue: 0,
    }),
  }),
});

const lyricsProvider = new LyricsProviderManager();

function timeoutPromise<T>(promise: Promise<T>, name: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`Timeout in ${name}`)), 10000),
    ),
  ]);
}

async function vocaDBLyrics(id: number): Promise<LyricsForSongContract[]> {
  try {
    const elm = await db.query.Songs.findFirst({ where: eq(Songs.id, id) });
    if (elm) {
      const vocaDbJson = elm.vocaDbJson as SongForApiContract | null;
      if (vocaDbJson?.lyrics && vocaDbJson.lyrics.length) {
        return vocaDbJson.lyrics;
      } else {
        if (elm.originalId) {
          const original = await vocaDBLyrics(elm.originalId);
          if (original?.length) {
            return original;
          }
        }
      }
    }

    if (id > 0) {
      const resp = await getJson<SongForApiContract>(
        `https://vocadb.net/api/songs/${id}`,
        { fields: "Lyrics" },
      );
      if (resp?.lyrics && resp.lyrics.length) {
        return resp.lyrics;
      } else {
        if (resp.originalVersionId) {
          return vocaDBLyrics(resp.originalVersionId);
        }
        return [];
      }
    } else if (elm?.utaiteDbId) {
      const resp = await getJson<SongForApiContract>(
        `https://utaitedb.net/api/songs/${elm.utaiteDbId}`,
        { fields: "Lyrics" },
      );
      if (resp?.lyrics && resp.lyrics.length) {
        return resp.lyrics;
      }
    }
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) {
      return [];
    }
    throw e;
  }
  return [];
}

builder.queryField("hmikuLyricsSearch", (t) =>
  t.field({
    type: [HmikuAtWikiSearchResultEntryRef],
    args: { keyword: t.arg.string() },
    resolve: async (_root, { keyword }) => {
      const response = await getText("https://w.atwiki.jp/hmiku/", {
        cmd: "wikisearch",
        keyword,
      });
      if (response.status !== 200) {
        throw new GraphQLError(`${response.status}: ${response.data}`);
      }
      return parseHmikuSearch(response.data);
    },
  }),
);

builder.queryField("hmikuLyrics", (t) =>
  t.field({
    type: HmikuAtWikiEntryRef,
    nullable: true,
    args: { id: t.arg.string() },
    resolve: async (_root, { id }) => {
      const response = await getText(
        `https://w.atwiki.jp/hmiku/pages/${id}.html`,
      );
      if (response.status === 404) {
        return null;
      }
      if (response.status !== 200) {
        throw new GraphQLError(`${response.status}: ${response.data}`);
      }
      const { title, bodyText, lyrics } = parseHmikuPage(response.data);
      const furigana =
        /(?:【検索用:)?([^:【\n]+?)[\u00a0\s]*【?登録タグ/.exec(
          bodyText,
        )?.[1] ?? title;
      return { id, name: title, furigana, lyrics };
    },
  }),
);

const vocaloidLyricsKind = builder.enumType("VocaloidLyricsKind", {
  values: {
    ORIGINAL: { value: "original" },
    ROMANIZATION: { value: "romanization" },
    TRANSLATION: { value: "translation" },
    UNKNOWN: { value: "unknown" },
  },
});

const vocaloidLyricsSearchResult = builder
  .objectRef<VocaloidLyricsSearchResult>("VocaloidLyricsWikiSearchResult")
  .implement({
    fields: (t) => ({
      id: t.exposeInt("id"),
      title: t.exposeString("title"),
      url: t.exposeString("url"),
    }),
  });

const vocaloidLyricsEntry = builder
  .objectRef<VocaloidLyricsEntry>("VocaloidLyricsWikiEntry")
  .implement({
    fields: (t) => ({
      kind: t.field({
        type: vocaloidLyricsKind,
        resolve: (entry) => entry.kind,
      }),
      label: t.exposeString("label"),
      version: t.exposeString("version", { nullable: true }),
      text: t.exposeString("text"),
      credits: t.exposeStringList("credits"),
      terms: t.exposeStringList("terms"),
    }),
  });

builder.queryField("vocaloidLyricsWikiSearch", (t) =>
  t.field({
    type: [vocaloidLyricsSearchResult],
    authScopes: { admin: true },
    args: { keyword: t.arg.string() },
    resolve: (_root, { keyword }) => searchVocaloidLyrics(keyword),
  }),
);

builder.queryField("vocaloidLyricsWikiArticle", (t) =>
  t.field({
    type: [vocaloidLyricsEntry],
    nullable: { list: true, items: false },
    authScopes: { admin: true },
    args: { id: t.arg.int() },
    resolve: (_root, { id }) => fetchVocaloidLyrics(id),
  }),
);

builder.queryField("vocaDBLyrics", (t) =>
  t.field({
    type: [VocaDBLyricsEntryRef],
    args: { id: t.arg.int() },
    resolve: (_root, { id }) => vocaDBLyrics(id),
  }),
);

builder.queryField("lyricsKitSearch", (t) =>
  t.field({
    type: [LyricsKitLyricsEntryRef],
    args: {
      artists: t.arg.string(),
      title: t.arg.string(),
      options: t.arg({ type: LyricsKitSearchOptions }),
      sessionId: t.arg.string({
        required: false,
        description:
          "Session ID for subscribing to incremental search results with `lyricsKitSearchIncremental`.",
      }),
    },
    resolve: async (_root, { artists, title, options, sessionId }) => {
      const { useLRCX, duration } = options;
      const request = LyricsSearchRequest.fromInfo(title, artists, duration);
      const failed: string[] = [];

      const results = await Promise.all(
        lyricsProvider.providers.map(async (v) => {
          try {
            const result = await timeoutPromise(
              v.getLyrics(request),
              v.constructor.name,
            );

            const converted = result.map((lrc: Lyrics) => ({
              lyrics: useLRCX ? lrc.toString() : lrc.toPlainLRC(),
              quality: lrc.quality,
              isMatched: lrc.isMatched(),
              metadata: lrc.metadata,
              tags: lrc.idTags,
            }));
            if (sessionId) {
              for (const data of converted)
                await pubsub.publish(TOPIC_LYRICS_KIT_RESULT, {
                  sessionId,
                  data,
                });
            }
            return converted;
          } catch (e) {
            failed.push(e instanceof Error ? e.message : String(e));
            return [];
          }
        }),
      );

      await pubsub.publish(TOPIC_LYRICS_KIT_RESULT, { sessionId, data: null });

      if (failed.length) {
        throw new GraphQLError(failed.join("\n"));
      }
      return _.flatten(results);
    },
  }),
);
