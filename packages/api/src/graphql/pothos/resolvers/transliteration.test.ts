import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphql } from "graphql";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildPothosSchema } from "../schema.js";

const state = vi.hoisted(() => ({
  library: "",
  musicFiles: [] as unknown[][],
  written: [] as { sql: string; params: unknown[] }[],
}));

vi.mock("../../../utils/secret.js", () => ({
  get MUSIC_FILES_PATH() {
    return state.library;
  },
  YTDLP_PATH: "yt-dlp",
}));
vi.mock("../../../auth/config.js", () => ({ authConfig: {} }));
vi.mock("../../../auth/session.js", () => ({}));
// Whether it is installed depends on the machine.
vi.mock("../../../utils/furigana/jaFurigana.js", () => ({
  readWithJaFurigana: async (lines: string[]) =>
    lines.map((text) =>
      text === "また明日"
        ? [{ text: "また" }, { text: "明日", reading: "みょうにち" }]
        : null,
    ),
}));
// The real query builder, with stored rows instead of a server.
vi.mock("../../../drizzle/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/mysql-proxy");
  const schema = {
    ...(await import("../../../drizzle/schema.js")),
    ...(await import("../../../drizzle/relations.js")),
  };
  return {
    db: drizzle(
      async (sql, params) => {
        if (sql.startsWith("select")) {
          if (!sql.includes("`MusicFiles`")) return { rows: [] };
          // The first music file has 1 as its ID, and so on.
          return {
            rows: sql.includes("`id` = ?")
              ? state.musicFiles.slice(Number(params[0]) - 1, Number(params[0]))
              : state.musicFiles,
          };
        }
        state.written.push({ sql, params });
        return { rows: [{ insertId: 0, affectedRows: 1 }] };
      },
      { schema },
    ),
  };
});

const schema = buildPothosSchema();
const admin = { user: { role: "admin" } };
const request = (
  source: string,
  variableValues = {},
  contextValue: object = admin,
) => graphql({ schema, source, variableValues, contextValue });

async function karaoke(text: string) {
  const { data, errors } = await request(
    `query ($text: String!) {
      transliterate(text: $text) { karaoke(language: "ja") }
    }`,
    { text },
    {},
  );
  expect(errors).toBeUndefined();
  return (data!.transliterate as { karaoke: string[][][] }).karaoke;
}

beforeEach(async () => {
  state.library = await mkdtemp(join(tmpdir(), "lyricova-furigana-"));
  state.musicFiles = [["a.flac"], ["b.flac"]];
  state.written = [];
});

afterEach(async () => {
  await rm(state.library, { recursive: true });
});

it("divides generated furigana between kanji", async () => {
  await expect(karaoke("青空")).resolves.toEqual([
    [
      ["青", "あお"],
      ["空", "ぞら"],
    ],
  ]);
});

it("offers readings for each word, but only to admins", async () => {
  await writeFile(
    join(state.library, "a.lrcx"),
    "[00:00.000]明日は\n[00:00.000][fu]<あす,0,2>",
  );
  const words = `query ($fileId: Int) {
    transliterate(text: "また明日") {
      furiganaWords(fileId: $fileId) {
        leftIndex rightIndex
        readings { segments songs share disputed }
      }
    }
  }`;
  await expect(request(words, {}, {})).resolves.toMatchObject({
    errors: [{ message: expect.stringContaining("Not authorized") }],
  });
  const readings = [
    { segments: [["明日", "あす"]], songs: 1, share: 1, disputed: false },
    {
      segments: [
        ["明", "みょう"],
        ["日", "にち"],
      ],
      songs: 0,
      share: 0,
      disputed: true,
    },
    { segments: [["明日", "あした"]], songs: 0, share: 0, disputed: false },
  ];
  await expect(request(words, { fileId: 2 })).resolves.toEqual({
    data: {
      transliterate: {
        furiganaWords: [[{ leftIndex: 2, rightIndex: 4, readings }]],
      },
    },
  });
  const { data } = await request(words, { fileId: 1 });
  expect(JSON.stringify(data)).not.toContain('"songs":1');
});

it("remembers which splits were chosen by hand", async () => {
  const save = (split: object) =>
    request(
      `mutation ($mappings: [FuriganaMappingInput!]!) {
        updateFuriganaMappings(mappings: $mappings)
      }`,
      { mappings: [{ text: "青空", furigana: "あおぞら", ...split }] },
    );
  await save({ segmentedText: "青空", segmentedFurigana: "あおぞら" });
  await save({});
  expect(state.written.map(({ params }) => params)).toEqual([
    // The values to insert, then those to change when the word exists.
    [
      ...["青空", "あおぞら", "青空", "あおぞら", "manual"],
      ...["青空", "あおぞら", "manual"],
    ],
    [
      ...["青空", "あおぞら", null, null, "automatic"],
      ...[null, null, "automatic"],
    ],
  ]);
});

it("lets only admins list words, and see or change reading fixes", async () => {
  const list = `{
    furiganaFixes {
      text engineReading reading contexts songs totalSongs listed enabled
    }
  }`;
  const change = `mutation {
    setFuriganaFix(
      text: "空", engineReading: "そら", reading: "から", enabled: false
    )
  }`;
  for (const source of ["{ furiganaMappings { text } }", list, change]) {
    await expect(request(source, {}, {})).resolves.toMatchObject({
      errors: [{ message: expect.stringContaining("Not authorized") }],
    });
  }
  expect(state.written).toEqual([]);

  await writeFile(
    join(state.library, "a.lrcx"),
    "[00:00.000]空と海\n[00:00.000][fu]<から,0,1><うみ,2,3>",
  );
  await writeFile(
    join(state.library, "b.lrcx"),
    "[00:00.000]空の星\n[00:00.000][fu]<から,0,1><ほし,2,3>",
  );
  await expect(request(list)).resolves.toEqual({
    data: {
      furiganaFixes: [
        {
          text: "空",
          engineReading: "そら",
          reading: "から",
          contexts: [],
          songs: 2,
          totalSongs: 2,
          listed: true,
          enabled: true,
        },
      ],
    },
  });
  await expect(request(change)).resolves.toEqual({
    data: { setFuriganaFix: true },
  });
  expect(state.written).toMatchObject([
    { params: ["空", "そら", "から", false, false] },
  ]);
});
