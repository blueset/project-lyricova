import { graphql } from "graphql";
import type * as HttpFetch from "../../../utils/httpFetch.js";
import { beforeEach, expect, it, vi } from "vitest";
import { buildPothosSchema } from "../schema.js";

const { read, write, fetchSong } = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  fetchSong: vi.fn(),
}));
vi.mock("../../../utils/httpFetch.js", async (original) => ({
  ...(await original<typeof HttpFetch>()),
  getJson: fetchSong,
}));
vi.mock("../../../drizzle/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/mysql-proxy");
  const schema = {
    ...(await import("../../../drizzle/schema.js")),
    ...(await import("../../../drizzle/relations.js")),
  };
  const db = drizzle(
    async (sql, params) => {
      write(sql, params);
      return { rows: [{ affectedRows: 1 }] };
    },
    { schema },
  );
  db.query.Songs.findFirst = read;
  return {
    db: Object.assign(db, {
      transaction: (run: (tx: typeof db) => Promise<void>) => run(db),
    }),
  };
});
vi.mock("../../../auth/config.js", () => ({ authConfig: {} }));
vi.mock("../../../auth/session.js", () => ({}));
const schema = buildPothosSchema();
const request = (id: number, admin = true) =>
  graphql({
    schema,
    source: `mutation {refreshVocaDBLyrics(id:${id}){provider sourceId fromOriginal entries {value}}}`,
    contextValue: admin ? { user: { role: "admin" } } : {},
  });
beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue({
    id: 7,
    vocaDbJson: { name: "Keep", lyrics: [{ value: "Old" }] },
    originalId: null,
  });
});
it("refreshes a cached song with a lyrics-only write", async () => {
  fetchSong.mockResolvedValue({
    id: 7,
    lyrics: [{ id: 5, translationType: "Romanized", value: "New" }],
  });
  const result = await request(7);
  expect(result.errors).toBeUndefined();
  expect(result.data?.refreshVocaDBLyrics).toEqual({
    provider: "VocaDB",
    sourceId: 7,
    fromOriginal: false,
    entries: [{ value: "New" }],
  });
  expect(write.mock.calls[0][0]).toMatch(/json_set/i);
  expect(write.mock.calls[0][0]).not.toContain("`name`");
});
it("does not update cached values on failure or allow non-admin refresh", async () => {
  expect((await request(7, false)).errors?.[0].message).toContain(
    "Not authorized",
  );
  expect(fetchSong).not.toHaveBeenCalled();
  fetchSong.mockRejectedValueOnce(new Error("timeout"));
  expect((await request(7)).errors?.[0].message).toContain("timeout");
  expect(write).not.toHaveBeenCalled();
});
it("keeps negative local IDs on UtaiteDB and handles confirmed empty results", async () => {
  read.mockResolvedValue({
    id: -2,
    utaiteDbId: 7,
    vocaDbJson: {},
    originalId: null,
  });
  fetchSong.mockResolvedValue({ id: 7, lyrics: [] });
  expect((await request(-2)).data?.refreshVocaDBLyrics).toMatchObject({
    provider: "UtaiteDB",
    sourceId: 7,
    entries: [],
  });
  expect(fetchSong.mock.calls[0][0]).toContain("utaitedb.net/api/songs/7");
});
it("rejects cyclic original-version links without overwriting old lyrics", async () => {
  fetchSong.mockResolvedValue({ id: 7, lyrics: [], originalVersionId: 7 });
  expect((await request(7)).errors?.[0].message).toMatch(/chain/);
  expect(write).not.toHaveBeenCalled();
});
