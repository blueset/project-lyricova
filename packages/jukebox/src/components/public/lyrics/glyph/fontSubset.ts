import { GlyphFontLoadError } from "./fontLoader";

const CACHE_NAME = "lyricova-glyph-subsets-v1";
const CACHE_LIMIT = 128 * 1024 * 1024;

async function cacheEntry(url: string, revision: string, points: number[]) {
  if (!globalThis.caches || !globalThis.crypto?.subtle) return;
  const input = new TextEncoder().encode(JSON.stringify([revision, points]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  const digest = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
  const cache = await caches.open(CACHE_NAME);
  const key = `${url}/${digest}`;
  const hit = await cache.match(key, { ignoreSearch: true });
  return { cache, key, bytes: await hit?.arrayBuffer() };
}

// Cache Storage enumerates keys in insertion order. Replacing an entry moves
// it to the end. Carry the size on the synthetic GET key, not in the URL sent
// to the server, so pruning doesn't require opening every cached response.
async function remember(cache: Cache, key: string, bytes: ArrayBuffer) {
  const write = async () => {
    await cache.put(`${key}?bytes=${bytes.byteLength}`, new Response(bytes));
    let total = 0;
    for (const request of [...(await cache.keys())].reverse()) {
      total += Number(new URL(request.url).searchParams.get("bytes"));
      if (total > CACHE_LIMIT) await cache.delete(request);
    }
  };
  if (navigator.locks) await navigator.locks.request(CACHE_NAME, write);
  else await write();
}

export async function registerSubset(
  baseUrl: string,
  id: string,
  revision: string,
  points: number[],
  fetchImpl: typeof fetch,
  register: (bytes: Uint8Array) => number,
): Promise<number> {
  const url = `${baseUrl.replace(/\/$/, "")}/${encodeURIComponent(id)}/subset`;
  const entry = await cacheEntry(url, revision, points).catch((error) => {
    console.warn("[GlyphRuntime] Cannot read browser font cache", error);
  });
  let bytes = entry?.bytes;
  if (!bytes) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codepoints: points }),
    });
    if (
      !response.ok ||
      response.headers.get("X-Subset-Revision") !== revision
    ) {
      throw new GlyphFontLoadError(
        id,
        `Could not load matching subset for "${id}" (${response.status}).`,
        response.status,
      );
    }
    bytes = await response.arrayBuffer();
  }
  const fontId = register(new Uint8Array(bytes));
  if (entry) {
    void remember(entry.cache, entry.key, bytes).catch((error) => {
      console.warn("[GlyphRuntime] Cannot persist font subset", error);
    });
  }
  return fontId;
}
