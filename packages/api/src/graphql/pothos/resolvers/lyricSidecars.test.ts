import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphql } from "graphql";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasLyricSidecar } from "../../../utils/lyricSidecars.js";
import { buildSongEntry } from "../../../utils/musicFileScan.js";
import { buildPothosSchema } from "../schema.js";

const state = vi.hoisted(() => ({
  library: "",
  hasLyrics: false,
  failUpdate: false,
}));

vi.mock("../../../utils/secret.js", () => ({
  get MUSIC_FILES_PATH() {
    return state.library;
  },
  YTDLP_PATH: "yt-dlp",
}));
vi.mock("../../../auth/config.js", () => ({ authConfig: {} }));
vi.mock("../../../auth/session.js", () => ({}));
vi.mock("../../../utils/mp3Normalization.js", () => ({
  probeMediaFile: async () => ({ format: { size: "5" }, streams: [] }),
}));
vi.mock("../../../drizzle/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/mysql-proxy");
  const { getTableColumns } = await import("drizzle-orm");
  const schema = {
    ...(await import("../../../drizzle/schema.js")),
    ...(await import("../../../drizzle/relations.js")),
  };
  return {
    db: drizzle(
      async (sql, params) => {
        if (sql.startsWith("select")) {
          const file: Record<string, unknown> = {
            id: 1,
            path: "track.demo.flac",
            hasLyrics: state.hasLyrics,
            hash: "a5ca0b5894324f8bb54bb9fffad29d1e",
          };
          const columns = Object.keys(getTableColumns(schema.MusicFiles));
          return { rows: [columns.map((key) => file[key] ?? null)] };
        }
        if (sql.startsWith("update `MusicFiles`")) {
          if (state.failUpdate) throw new Error("Database unavailable");
          const columns = Array.from(
            sql.matchAll(/`(\w+)` = \?/g),
            (m) => m[1],
          );
          state.hasLyrics = Boolean(params[columns.indexOf("hasLyrics")]);
        }
        return { rows: [{ affectedRows: 1 }] };
      },
      { schema },
    ),
  };
});

const schema = buildPothosSchema();
const admin = { user: { role: "admin" } };
const request = (source: string, contextValue: object = admin) =>
  graphql({ schema, source, contextValue });
const remove = (format: "LRC" | "LRCX", context = admin) =>
  request(
    `mutation { removeLyricSidecar(fileId: 1, format: ${format}) }`,
    context,
  );
const save = `mutation { writeLyrics(fileId: 1, lyrics: "new", ext: "lrcx") }`;
const track = (ext: string) => join(state.library, `track.demo.${ext}`);

beforeEach(async () => {
  state.library = await fs.mkdtemp(join(tmpdir(), "lyricova-sidecars-"));
  state.hasLyrics = false;
  state.failUpdate = false;
  await fs.writeFile(track("flac"), "audio");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(state.library, { recursive: true });
});

it("rescan preserves LRCX-only availability", async () => {
  await fs.writeFile(track("lrcx"), "extended");
  const { values } = await buildSongEntry(track("flac"));
  expect(values.hasLyrics).toBe(true);
  expect(hasLyricSidecar(track("flac"))).toBe(true);
  const scan = `mutation { scanByPath(path: "track.demo.flac") { hasLyrics } }`;
  await expect(request(scan)).resolves.toEqual({
    data: { scanByPath: { hasLyrics: true } },
  });
  expect(hasLyricSidecar(track("flac"))).toBe(true);
  await fs.unlink(track("lrcx"));
  await expect(request(scan)).resolves.toEqual({
    data: { scanByPath: { hasLyrics: false } },
  });
});

it("removes only the selected sidecar and tracks the last removal", async () => {
  await fs.writeFile(track("lrc"), "plain");
  await fs.writeFile(track("lrcx"), "extended\r\n");
  await expect(remove("LRC")).resolves.toEqual({
    data: { removeLyricSidecar: true },
  });
  await expect(fs.readFile(track("lrc"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(await fs.readFile(track("lrcx"))).toEqual(Buffer.from("extended\r\n"));
  expect(await fs.readFile(track("flac"))).toEqual(Buffer.from("audio"));
  expect(state.hasLyrics).toBe(true);
  await expect(remove("LRCX")).resolves.toEqual({
    data: { removeLyricSidecar: true },
  });
  expect(state.hasLyrics).toBe(false);
  expect(await fs.readdir(state.library)).toEqual(["track.demo.flac"]);
});

it("denies single-format removal to non-admins", async () => {
  await fs.writeFile(track("lrc"), "plain");
  await expect(
    remove("LRC", { user: { role: "user" } }),
  ).resolves.toMatchObject({
    errors: [{ message: expect.stringContaining("Not authorized") }],
  });
  expect(await fs.readFile(track("lrc"), "utf8")).toBe("plain");
});

it("distinguishes missing and empty lyrics from read errors", async () => {
  await fs.writeFile(track("lrc"), "");
  const query = `{ musicFile(id: 1) { lyricsText x: lyricsText(ext: "lrcx") } }`;
  await expect(request(query)).resolves.toEqual({
    data: { musicFile: { lyricsText: "", x: null } },
  });
  await fs.mkdir(track("lrcx"));
  await expect(request(query)).resolves.toMatchObject({
    errors: [{ path: ["musicFile", "x"] }],
  });
  await expect(
    request(`{ musicFile(id: 1) { lyrics { lines { content } } } }`),
  ).resolves.toMatchObject({ errors: [{ path: ["musicFile", "lyrics"] }] });
});

it("does not accept the audio extension for sidecar reads or writes", async () => {
  const read = `{ musicFile(id: 1) { lyricsText(ext: "flac") } }`;
  const write = `mutation { writeLyrics(fileId: 1, lyrics: "new", ext: "flac") }`;
  await expect(request(read)).resolves.toMatchObject({
    errors: [{ path: ["musicFile", "lyricsText"] }],
  });
  await expect(request(write)).resolves.toMatchObject({
    errors: [{ path: ["writeLyrics"] }],
  });
  expect(await fs.readFile(track("flac"), "utf8")).toBe("audio");
});

it.each(["writeFile", "rename"] as const)(
  "preserves the previous output and cleans up on %s failure",
  async (step) => {
    await fs.writeFile(track("lrcx"), "old");
    vi.spyOn(fs, step).mockRejectedValueOnce(new Error("Staging failed"));
    await expect(request(save)).resolves.toMatchObject({
      errors: [{ path: ["writeLyrics"] }],
    });
    expect(await fs.readFile(track("lrcx"), "utf8")).toBe("old");
    expect((await fs.readdir(state.library)).sort()).toEqual([
      "track.demo.flac",
      "track.demo.lrcx",
    ]);
  },
);

it("reports a metadata failure after replacement and permits retry", async () => {
  await fs.writeFile(track("lrc"), "independent");
  state.failUpdate = true;
  await expect(request(save)).resolves.toMatchObject({
    errors: [{ message: expect.stringMatching(/metadata/i) }],
  });
  expect(await fs.readFile(track("lrcx"), "utf8")).toBe("new");
  state.failUpdate = false;
  await expect(request(save)).resolves.toEqual({ data: { writeLyrics: true } });
  expect(state.hasLyrics).toBe(true);
  expect(await fs.readFile(track("lrc"), "utf8")).toBe("independent");
});

it("reports a completed removal and can retry just the metadata update", async () => {
  await fs.writeFile(track("lrc"), "independent");
  await fs.writeFile(track("lrcx"), "extended");
  state.failUpdate = true;
  await expect(remove("LRCX")).resolves.toMatchObject({
    errors: [{ message: expect.stringMatching(/removed.*metadata/i) }],
  });
  await expect(fs.readFile(track("lrcx"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  state.failUpdate = false;
  await expect(remove("LRCX")).resolves.toEqual({
    data: { removeLyricSidecar: true },
  });
  expect(state.hasLyrics).toBe(true);
  expect(await fs.readFile(track("lrc"), "utf8")).toBe("independent");
});
