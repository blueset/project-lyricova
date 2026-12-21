import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const api = "http://127.0.0.1:59742/api";
const jukebox = "http://127.0.0.1:58532";

async function request(url, options = {}) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    ...options,
  });
  assert.equal(response.status, 200, url);
  return response;
}

const openapi = await request(`${api}/swagger.json`);
const spec = await openapi.json();
assert.equal(spec.components.securitySchemes.sessionCookie.in, "cookie");
assert.ok(spec.paths["/files/upload"].post);

const docs = await request(`${api}/docs`);
const src = (await docs.text()).match(/<script src="([^"]+)"/)?.[1];
assert.ok(src?.startsWith("/api/docs/scalar/"));
const script = await request(new URL(src, docs.url), { method: "HEAD" });
assert.match(script.headers.get("content-type"), /javascript/);
assert.match(script.headers.get("cache-control"), /immutable/);

const reading = await request(
  `${api}/transliterate/${encodeURIComponent("音乐")}`,
  {
    signal: AbortSignal.timeout(5000),
  },
);
assert.match(reading.headers.get("content-type"), /^text\/plain/);
assert.equal(await reading.text(), "yīnyuè");
const missing = await fetch(`${api}/segTransliterate?lang=zh`, {
  signal: AbortSignal.timeout(5000),
});
assert.equal(missing.status, 400);

assert.ok(
  WebAssembly.validate(readFileSync("glyph.wasm")),
  "Invalid glyph WASM",
);
const response = await request(`${jukebox}/graphql`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json" },
  body: JSON.stringify({
    query:
      "query Smoke { currentUser { id } musicFiles { totalCount pageInfo { hasNextPage } } }",
  }),
});
assert.deepEqual(await response.json(), {
  data: {
    currentUser: null,
    musicFiles: { totalCount: 0, pageInfo: { hasNextPage: false } },
  },
});
