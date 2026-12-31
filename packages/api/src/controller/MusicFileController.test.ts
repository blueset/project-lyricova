import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express, { type RequestHandler } from "express";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { MusicFileController } from "./MusicFileController.js";
import { writeMusicFileCover } from "../utils/embeddedTags.js";

const { findFirst, findMany, values, remove, set } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findMany: vi.fn(),
  values: vi.fn(),
  remove: vi.fn(() => ({ where: vi.fn() })),
  set: vi.fn(() => ({ where: vi.fn() })),
}));
vi.mock("../drizzle/client.js", () => ({
  db: {
    query: { MusicFiles: { findFirst, findMany } },
    update: () => ({ set }),
    insert: () => ({ values }),
    delete: remove,
  },
}));
vi.mock("../utils/secret.js", () => ({
  get MUSIC_FILES_PATH() {
    return uploads;
  },
}));
vi.mock("ffprobe-client", () => ({
  default: async () => ({ format: { size: "5" }, streams: [] }),
}));
vi.mock("../utils/adminOnlyMiddleware.js", () => ({
  adminOnlyMiddleware: ((_req, _res, next) => next()) satisfies RequestHandler,
}));
vi.mock("../utils/embeddedTags.js", () => ({ writeMusicFileCover: vi.fn() }));
vi.mock("tempy", () => ({ temporaryDirectory: () => uploads }));

const client = globalThis.fetch;
const download = vi.fn<typeof fetch>();
let server: Server;
let endpoint: string;
let uploads: string;
let track: string;

beforeAll(async () => {
  uploads = await mkdtemp(join(tmpdir(), "lyricova-covers-"));
  track = join(uploads, "fixture.flac");
  await writeFile(track, "audio");
  findFirst.mockResolvedValue({ id: 1, path: track });
  const app = express();
  app.use(new MusicFileController().router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");
  endpoint = `http://127.0.0.1:${address.port}/1/cover`;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await vi.waitFor(async () => {
    expect(await readdir(uploads)).toEqual(["fixture.flac"]);
  });
});

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await rm(uploads, { recursive: true, force: true });
});

function importCover(response: Response) {
  vi.stubGlobal("fetch", download.mockResolvedValueOnce(response));
  const body = new FormData();
  body.append("url", "https://example.org/cover");
  return client(endpoint, { method: "PATCH", body });
}

it("keeps unchanged relative paths without deleting or reinserting tracks", async () => {
  findMany.mockResolvedValueOnce([
    {
      id: 1,
      path: "fixture.flac",
      hash: "a5ca0b5894324f8bb54bb9fffad29d1e",
      hasLyrics: false,
    },
    { id: 2, path: null },
  ]);
  const response = await client(new URL("/scan", endpoint));
  expect(await response.json()).toEqual({
    status: "ok",
    data: { added: 0, deleted: 0, updated: 0, unchanged: 1 },
  });
  expect(remove).not.toHaveBeenCalled();
  expect(values).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it("detects LRCX alone on REST scan for both new and existing files", async () => {
  const sidecar = join(uploads, "fixture.lrcx");
  await writeFile(sidecar, "extended");
  try {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 1,
        path: "fixture.flac",
        hash: "a5ca0b5894324f8bb54bb9fffad29d1e",
        hasLyrics: false,
      },
    ]);
    const scan = new URL("/scan", endpoint);
    expect((await client(scan)).status).toBe(200);
    expect(values).toHaveBeenCalledWith([
      expect.objectContaining({ hasLyrics: true }),
    ]);
    expect((await client(scan)).status).toBe(200);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ hasLyrics: true }),
    );
  } finally {
    await rm(sidecar);
  }
});

it("retries only missing paths after a concurrent insert into a scan batch", async () => {
  const second = join(uploads, "second.MP3");
  await writeFile(second, "audio");
  try {
    findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ path: "fixture.flac" }]);
    values.mockRejectedValueOnce(
      new Error("Failed query", {
        cause: Object.assign(new Error("Duplicate entry"), {
          code: "ER_DUP_ENTRY",
        }),
      }),
    );
    const response = await client(new URL("/scan", endpoint));
    expect(await response.json()).toEqual({
      status: "ok",
      data: { added: 1, deleted: 0, updated: 0, unchanged: 1 },
    });
    expect(values).toHaveBeenCalledTimes(2);
    expect(values).toHaveBeenLastCalledWith([
      expect.objectContaining({ path: "second.MP3" }),
    ]);
  } finally {
    await rm(second);
  }
});

it("uses the remote media type and refreshes file size only after writing", async () => {
  vi.mocked(writeMusicFileCover).mockImplementationOnce(async (file, cover) => {
    expect(file).toBe(track);
    expect(cover).toMatch(/\.jpg$/);
    expect(await readFile(cover, "utf8")).toBe("fixture image");
    expect(set).not.toHaveBeenCalled();
    await writeFile(file, "audio with art");
  });
  const response = await importCover(
    new Response("fixture image", {
      headers: { "Content-Type": "Image/JPEG; name=art.jpg" },
    }),
  );
  expect(response.status).toBe(200);
  expect(set).toHaveBeenCalledWith(
    expect.objectContaining({ hasCover: true, fileSize: 14 }),
  );
});

it("cancels unsupported downloads without touching the track", async () => {
  const cancel = vi.fn();
  const response = await importCover(
    new Response(new ReadableStream({ cancel }), {
      headers: { "Content-Type": "image/svg+xml" },
    }),
  );
  expect(response.status).toBe(415);
  expect(cancel).toHaveBeenCalledOnce();
  expect(writeMusicFileCover).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it("cleans up a local upload when the track no longer exists", async () => {
  findFirst.mockResolvedValueOnce(undefined);
  const body = new FormData();
  body.append("cover", new Blob(["art"], { type: "image/png" }), "cover.PNG");
  const response = await client(endpoint, { method: "PATCH", body });
  expect(response.status).toBe(404);
  expect(writeMusicFileCover).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it("discards interrupted downloads before writing tags", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
    },
    pull(controller) {
      controller.error(new Error("Download interrupted"));
    },
  });
  const response = await importCover(
    new Response(stream, { headers: { "Content-Type": "image/png" } }),
  );
  expect(response.status).toBe(500);
  expect(writeMusicFileCover).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it("does not mark a failed cover edit as successful", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(writeMusicFileCover).mockRejectedValueOnce(new Error("bad image"));
  const response = await importCover(
    new Response("bad image", { headers: { "Content-Type": "image/png" } }),
  );
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    status: 500,
    message: "Error saving cover art to file",
  });
  expect(set).not.toHaveBeenCalled();
});
