import {
  describe,
  expect,
  it,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { FontsController } from "./FontsController.js";
import { FONT_MANIFEST } from "../fonts/manifest.js";
import { __clearFontCacheForTests } from "../fonts/server.js";
import {
  __clearCoverageCacheForTests,
  coverageRangesFromFontBuffer,
} from "../fonts/coverage.js";
import { SubsetCache } from "../fonts/subsetCache.js";

/**
 * Spins up a real (ephemeral, localhost-only) Express server hosting just
 * `FontsController`, mounted at `/api/fonts` exactly like `routes.ts`
 * does. Exercising it over real HTTP (rather than structural req/res
 * fakes) verifies header casing, status codes, and body delivery exactly
 * as a real client would observe them, without adding a new test
 * framework (no supertest) or a persistent listening port.
 */
let server: Server;
let baseUrl: string;
let directory: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  const apiRouter = express.Router();
  app.use("/api", apiRouter);
  directory = await mkdtemp(join(tmpdir(), "font-test-"));
  const controller = new FontsController(new SubsetCache(directory));
  apiRouter.use("/fonts", controller.router);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}/api/fonts`;
});

afterAll(async () => {
  server.close();
  await rm(directory, { recursive: true });
});

beforeEach(() => {
  __clearFontCacheForTests();
  __clearCoverageCacheForTests();
});

describe("GET /api/fonts", () => {
  it("lists every whitelisted font with a working url and metadata", async () => {
    const response = await fetch(baseUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    const body = (await response.json()) as {
      fonts: Array<{
        id: string;
        url: string;
        contentType: string;
        family: string;
        script: string;
        rawSfnt: boolean;
        eagerFetch: boolean;
        sizeBytes: number | null;
      }>;
    };
    expect(body.fonts).toHaveLength(FONT_MANIFEST.length);
    for (const font of body.fonts) {
      expect(font.url).toBe(`/api/fonts/${font.id}`);
      expect(font.sizeBytes).toBeGreaterThan(0);
      const entry = FONT_MANIFEST.find((e) => e.id === font.id)!;
      expect(font.contentType).toBe(entry.contentType);
      expect(font.family).toBe(entry.family);
      expect(font.script).toBe(entry.script);
      expect(font.rawSfnt).toBe(entry.rawSfnt);
      expect(font.eagerFetch).toBe(entry.eagerFetch);
    }
  });

  it("never exposes Jukebox-owned WOFF2 font ids", async () => {
    const response = await fetch(baseUrl);
    const body = (await response.json()) as {
      fonts: Array<{ id: string }>;
    };
    const ids = body.fonts.map((f) => f.id);
    expect(ids).not.toContain("inter-variable");
    expect(ids).not.toContain("source-han-sans");
    expect(ids).not.toContain("source-han-serif-jp");
  });
});

describe("GET /api/fonts/:fontId", () => {
  it("serves a whitelisted font with correct MIME/cache/ETag/length headers", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "mona-sans-latin-otf")!;
    const response = await fetch(`${baseUrl}/${entry.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(entry.contentType);
    expect(response.headers.get("cache-control")).toBe(
      "public, no-cache, must-revalidate",
    );
    expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]{40}"$/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(String(response.headers.get("content-length"))).toBe(
      String(bytes.byteLength),
    );
    expect(bytes.byteLength).toBeGreaterThan(0);
    // glyf-flavored TrueType magic (0x00010000).
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0, 1, 0, 0]);
  });

  it("serves the full Japanese variable OTF", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "source-han-sans-vf-otf")!;
    const response = await fetch(`${baseUrl}/${entry.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("font/otf");
    expect(Number(response.headers.get("content-length"))).toBeGreaterThan(
      20 * 1024 * 1024,
    );
  });

  it.each([
    "noto-sans-thai-looped-vf-ttf",
    "noto-sans-lao-looped-vf-ttf",
    "noto-sans-devanagari-vf-ttf",
    "noto-sans-hebrew-vf-ttf",
    "noto-sans-arabic-vf-ttf",
  ])("serves the script fallback %s as a raw TTF", async (id) => {
    const response = await fetch(`${baseUrl}/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("font/ttf");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0, 1, 0, 0]);
  });

  it.each(["plangothic-p1-regular-ttf", "plangothic-p2-regular-ttf"])(
    "serves the terminal Han fallback %s as a raw TTF",
    async (id) => {
      const response = await fetch(`${baseUrl}/${id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("font/ttf");
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(Array.from(bytes.subarray(0, 4))).toEqual([0, 1, 0, 0]);
      expect(bytes.byteLength).toBeGreaterThan(10 * 1024 * 1024);
    },
  );

  it("returns 404 with a JSON error for unknown ids without leaking filesystem details", async () => {
    const response = await fetch(`${baseUrl}/does-not-exist`);
    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body).toEqual({ error: "Unknown font id: does-not-exist" });
  });

  it.each([
    "..%2F..%2F..%2F..%2Fetc%2Fpasswd",
    "..%2F..%2Fetc%2Fpasswd",
    "%2Fetc%2Fpasswd",
    "..%5C..%5Cwindows%5Cwin.ini",
  ])("rejects path traversal payload %s with 404", async (payload) => {
    const response = await fetch(`${baseUrl}/${payload}`);
    expect(response.status).toBe(404);
  });

  it("returns 304 with no body when If-None-Match matches the current ETag", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "mona-sans-latin-otf")!;
    const first = await fetch(`${baseUrl}/${entry.id}`);
    const etag = first.headers.get("etag")!;

    const second = await fetch(`${baseUrl}/${entry.id}`, {
      headers: { "If-None-Match": etag },
    });
    expect(second.status).toBe(304);
    const body = await second.arrayBuffer();
    expect(body.byteLength).toBe(0);
    expect(second.headers.get("etag")).toBe(etag);
    expect(second.headers.get("cache-control")).toBe(
      "public, no-cache, must-revalidate",
    );
  });

  it("returns 200 when If-None-Match does not match", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "mona-sans-latin-otf")!;
    const response = await fetch(`${baseUrl}/${entry.id}`, {
      headers: { "If-None-Match": '"stale-etag"' },
    });
    expect(response.status).toBe(200);
  });

  it("honors a weak (W/) validator in If-None-Match", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "mona-sans-latin-otf")!;
    const first = await fetch(`${baseUrl}/${entry.id}`);
    const etag = first.headers.get("etag")!;

    const second = await fetch(`${baseUrl}/${entry.id}`, {
      headers: { "If-None-Match": `W/${etag}` },
    });
    expect(second.status).toBe(304);
  });

  it("honors a comma-separated If-None-Match list", async () => {
    const entry = FONT_MANIFEST.find((e) => e.id === "mona-sans-latin-otf")!;
    const first = await fetch(`${baseUrl}/${entry.id}`);
    const etag = first.headers.get("etag")!;

    const second = await fetch(`${baseUrl}/${entry.id}`, {
      headers: { "If-None-Match": `"stale", ${etag}` },
    });
    expect(second.status).toBe(304);
  });
});

describe("POST /api/fonts/:fontId/subset", () => {
  const shs = "source-han-sans-vf-otf";
  const request = (id: string, codepoints: unknown) =>
    fetch(`${baseUrl}/${id}/subset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codepoints }),
    });

  it("returns a cached pan-CJK subset for equivalent repertoires", async () => {
    const before = await readdir(directory);
    const points = [..."桜あ简體한𠢕"].map((c) => c.codePointAt(0)!);
    const [a, b] = await Promise.all([
      request(shs, points),
      request(shs, [...points, ...points].reverse()),
    ]);
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toBe("font/otf");
    expect(a.headers.get("x-subset-revision")).toMatch(/^[a-f0-9]{64}$/);
    const bytes = Buffer.from(await a.arrayBuffer());
    expect(bytes.equals(Buffer.from(await b.arrayBuffer()))).toBe(true);
    expect(await readdir(directory)).toHaveLength(before.length + 1);
    const ranges = coverageRangesFromFontBuffer(bytes);
    for (const cp of points)
      expect(ranges.some(([a, b]) => cp >= a && cp <= b)).toBe(true);
  });

  it("keeps a 200-character variable subset under 150 KiB with API compression", async () => {
    const points = [
      ...Array.from({ length: 70 }, (_, i) => 0x3041 + i),
      ...Array.from({ length: 130 }, (_, i) => 0x4e00 + ((i * 237) % 20990)),
    ];
    const response = await request(shs, points);
    expect(response.status).toBe(200);
    const bytes = Buffer.from(await response.arrayBuffer());
    const ranges = coverageRangesFromFontBuffer(bytes);
    expect(
      points.every((cp) => ranges.some(([a, b]) => a <= cp && cp <= b)),
    ).toBe(true);
    const compressed = brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    });
    expect(compressed.length).toBeLessThan(150 * 1024);
  });

  it.each([
    ["plangothic-p1-regular-ttf", 0x20000],
    ["plangothic-p2-regular-ttf", 0x30000],
  ] as const)("subsets supplementary-plane glyphs from %s", async (id, cp) => {
    const response = await request(id, [cp]);
    expect(response.headers.get("content-type")).toBe("font/ttf");
    expect(
      coverageRangesFromFontBuffer(Buffer.from(await response.arrayBuffer())),
    ).toEqual([[cp, cp]]);
  });

  it("rejects unapproved sources, non-scalars and empty or oversized repertoires", async () => {
    for (const id of ["inter-variable-ttf", "missing"]) {
      expect((await request(id, [65])).status).toBe(404);
    }
    for (const invalid of [
      [],
      "漢",
      [0xd800],
      [0x110000],
      [-1],
      [65.1],
      [0x1f600],
      Array(8193).fill(65),
    ]) {
      expect((await request(shs, invalid)).status).toBe(400);
    }
  });

  it("coalesces cold generation and evicts by bytes across memory and disk", async () => {
    const dir = join(directory, "lru");
    const cache = new SubsetCache(dir, 4, 8);
    const generate = vi.fn(async () => Buffer.alloc(4));
    const [a, b, c] = ["a", "b", "c"].map((k) => k.repeat(64));
    await Promise.all([cache.get(a, generate), cache.get(a, generate)]);
    await cache.get(a, generate);
    expect(generate).toHaveBeenCalledTimes(1);
    await cache.get(b, generate);
    await cache.get(a, generate);
    await cache.get(c, generate);
    expect(generate).toHaveBeenCalledTimes(3);
    const restarted = new SubsetCache(dir, 4, 8);
    await restarted.get(a, generate);
    expect(generate).toHaveBeenCalledTimes(3);
    await restarted.get(b, generate);
    expect(generate).toHaveBeenCalledTimes(4);
  });
});

describe("GET /api/fonts/coverage", () => {
  it("returns per-font coverage ranges with a revalidating ETag, not a 404", async () => {
    const response = await fetch(`${baseUrl}/coverage`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe(
      "public, no-cache, must-revalidate",
    );
    expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]{40}"$/);

    const body = (await response.json()) as {
      fonts: Array<{ id: string; ranges: Array<[number, number]> }>;
    };
    expect(body.fonts.map((f) => f.id)).toEqual(FONT_MANIFEST.map((e) => e.id));
    for (const font of body.fonts) {
      expect(font.ranges.length).toBeGreaterThan(0);
      let previousEnd = Number.NEGATIVE_INFINITY;
      for (const [start, end] of font.ranges) {
        expect(start).toBeLessThanOrEqual(end);
        expect(start).toBeGreaterThan(previousEnd + 1);
        previousEnd = end;
      }
    }
  });

  it("returns 304 with no body when If-None-Match matches the coverage ETag", async () => {
    const first = await fetch(`${baseUrl}/coverage`);
    const etag = first.headers.get("etag")!;

    const second = await fetch(`${baseUrl}/coverage`, {
      headers: { "If-None-Match": etag },
    });
    expect(second.status).toBe(304);
    const body = await second.arrayBuffer();
    expect(body.byteLength).toBe(0);
    expect(second.headers.get("etag")).toBe(etag);
    expect(second.headers.get("cache-control")).toBe(
      "public, no-cache, must-revalidate",
    );
  });

  it("returns 200 when If-None-Match does not match", async () => {
    const response = await fetch(`${baseUrl}/coverage`, {
      headers: { "If-None-Match": '"stale-etag"' },
    });
    expect(response.status).toBe(200);
  });
});
