import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const version = "a".repeat(40);

function fixture(t) {
  // Resolve the real npm-installed launcher without touching workspace outputs.
  const root = mkdtempSync(join(import.meta.dirname, ".maps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "scripts/posthog-sourcemaps.mjs");
  mkdirSync(dirname(script));
  copyFileSync(new URL("./posthog-sourcemaps.mjs", import.meta.url), script);

  function bundle(path, prefix = "") {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      `${prefix}console.log(1);\n//# sourceMappingURL=${basename(file)}.map`,
    );
    writeFileSync(
      `${file}.map`,
      JSON.stringify({
        version: 3,
        sources: ["app.ts"],
        names: [],
        mappings: prefix ? ";AAAA" : "AAAA",
      }),
    );
    return file;
  }

  const api = bundle("packages/api/dist/app.js");
  const admin = bundle(
    "packages/api/dist/admin/index.js",
    "#!/usr/bin/env node\n",
  );
  const blog = bundle("packages/lyricova/.next/static/chunks/app.js");
  bundle("packages/jukebox/.next/server/app.js");
  const orphan = join(dirname(blog), "unreferenced.js.map");
  writeFileSync(orphan, "{}");
  const processMaps = (env, ...names) =>
    run(process.execPath, [script, ...names], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        HOG_HOST: "http://127.0.0.1:1",
        SOURCE_COMMIT: version,
        ...env,
      },
    });
  return { processMaps, api, admin, blog, orphan };
}

test("a credential-free dry run processes selected maps without modifying files", async (t) => {
  const { processMaps, blog, orphan } = fixture(t);
  const before = readFileSync(blog);
  const { stdout } = await processMaps(
    { POSTHOG_SOURCEMAPS: "1", HOG_DRY_RUN: "1" },
    "blog",
    "blog",
  );
  assert.equal(stdout.match(/lyricova-blog: 1 symbol set/g)?.length, 1);
  assert.deepEqual(readFileSync(blog), before);
  assert.ok(existsSync(`${blog}.map`) && existsSync(orphan));
});

test("a missing browser build stops the release before modifying the API", async (t) => {
  const { processMaps, api } = fixture(t);
  await assert.rejects(
    processMaps({
      POSTHOG_SOURCEMAPS: "1",
      POSTHOG_API_KEY: "phx_fixture",
      POSTHOG_ENV_ID: "12345",
    }),
    /Rebuild with POSTHOG_SOURCEMAPS=1/,
  );
  assert.ok(existsSync(`${api}.map`));
});

test("a legacy dry-run request cannot silently turn into an upload", async (t) => {
  const { processMaps } = fixture(t);
  await assert.rejects(
    processMaps(
      {
        CI: "true",
        POSTHOG_API_KEY: "phx_fixture",
        POSTHOG_ENV_ID: "12345",
        POSTHOG_CLI_DRY_RUN: "true",
      },
      "api",
    ),
    /Use HOG_DRY_RUN=1/,
  );
});

test("binds each target to its release, preserves the executable and cleans public maps", async (t) => {
  const { processMaps, api, admin, blog, orphan } = fixture(t);
  const executable = readFileSync(admin);
  const releases = [];
  const symbols = [];
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.headers.authorization !== "Bearer phx_fixture") {
      res.writeHead(403).end("{}");
      return;
    }
    const path = req.url.replace(/\/$/, "");
    if (path.endsWith("/releases")) {
      const release = { ...(await new Response(req).json()), id: randomUUID() };
      releases.push(release);
      res.end(JSON.stringify(release));
    } else if (path.endsWith("/bulk_check_upload")) {
      symbols.push(...(await new Response(req).json()).symbol_sets);
      // Exercise the successful, already-present response without object storage.
      res.end(JSON.stringify({ chunk_ids_to_upload: [] }));
    } else {
      res.writeHead(404).end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = {
    CI: "true",
    POSTHOG_ENV_ID: "12345",
    POSTHOG_API_KEY: "phx_fixture",
    HOG_HOST: `http://127.0.0.1:${server.address().port}`,
  };
  await assert.rejects(
    processMaps({ ...env, POSTHOG_API_KEY: "phx_denied" }, "api"),
    { code: 3 },
  );
  assert.ok(existsSync(`${api}.map`));
  await processMaps(env, "api", "blog");
  assert.deepEqual(
    releases.map((r) => r.project),
    ["lyricova-api", "lyricova-blog"],
  );
  assert.deepEqual(
    symbols.map((s) => s.release_id),
    releases.map((r) => r.id),
  );
  for (const [i, file] of [api, blog].entries()) {
    assert.equal(releases[i].version, version);
    assert.ok(
      readFileSync(file, "utf8").includes(`//# chunkId=${symbols[i].chunk_id}`),
    );
    assert.ok(!existsSync(`${file}.map`));
  }
  assert.deepEqual(readFileSync(admin), executable);
  assert.ok(!existsSync(orphan));
});
