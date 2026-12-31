# Development & Build Guide

This page describes the development and build flow **after** the migration off
Sequelize + TypeGraphQL + Apollo `gql` tags, and the extra steps that flow now
requires. It focuses on the four things that changed the day-to-day workflow:

- **code changes** (TypeScript / React),
- **database schema changes** (now Drizzle + drizzle-kit),
- **GraphQL changes** (Pothos server schema + codegen-typed client documents),
- running the repo through **Turborepo** (`npm run dev` / `npm run build` at the
  root).

---

## 1. What changed

| Area                   | Before                                         | Now                                                                                                |
| ---------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ORM                    | Sequelize (`sequelize.sync()`)                 | **Drizzle ORM** — schema in `packages/api/src/drizzle/schema.ts`, migrations via **drizzle-kit**   |
| GraphQL server         | TypeGraphQL decorators on models               | **Pothos** builder in `packages/api/src/graphql/pothos/`                                           |
| GraphQL client         | Apollo `` gql`…` `` tagged templates (untyped) | **graphql-codegen client preset** — ``graphql(`…`)`` from `@lyricova/components/gql` (fully typed) |
| Schema source of truth | (implicit, from decorators)                    | committed **`packages/api/schema.graphql`** (emitted from Pothos)                                  |

The practical consequence: a few artifacts are now **generated** (and
git-ignored), so some changes require a regeneration step before types line up.

---

## Prerequisites

- Node.js 26 LTS, pinned in `.nvmrc`, is the default for development, CI
  and containers. CI also checks Node 24.24.0 for compatibility. The pinned
  npm does not support Node 25.
- Node 26 no longer bundles Corepack. CI and the devcontainer install the npm
  version from the root `packageManager` field into a private prefix. For a
  local checkout with a Node version manager, run from the repository root:

  ```bash
  nvm use
  npm install --global --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
  npm ci
  ```

  Repeat `npm ci` after switching Node versions to refresh native modules.
  Rebuild existing devcontainers to pick up the new toolchain.

- The API requires a native `@node-rs/argon2` binding. Its 2.2.2 loader
  expects 2.1.0 when `NAPI_RS_ENFORCE_VERSION_CHECK` is enabled, so that
  opt-in mode rejects even a matching 2.2.2 installation. If your environment
  requires that check, defer the upgrade until upstream corrects the loader.
  The container smoke test checks the loaded Linux binding and its version
  against the installed wrapper before testing the API password helpers.
- `lyrics-kit` supports Node.js 22 or newer when consumed as a standalone
  package. Keep ESM-only provider parsers behind `import()` so the CommonJS
  service also loads on Node 22.0, before `require(ESM)` was enabled by default.
  BudouX also brings in `linkedom@0.18.15`, whose `htmlparser2` 10 dependency
  requires an [affected `domutils` 3](https://github.com/advisories/GHSA-42h4-gpjh-8xhf).
  The root override shares `htmlparser2` 12 with `lyrics-kit`. Recheck it
  when LinkeDOM updates; `npm ls htmlparser2 domutils --all` should show
  only `domutils` 4.1.0 or newer.
- System `tar` for the API documentation viewer and the glyph build.
- HarfBuzz `hb-subset` on `PATH` for the API's per-song CJK fonts and
  the glyph browser fixture (`libharfbuzz-bin` on Debian/Ubuntu). The
  runtime and devcontainer include it. Subsetting requires a writable system
  temporary directory for the private Unicode input file.
  `FONT_SUBSET_CACHE_DIR` overrides the default `$XDG_CACHE_HOME/lyricova/font-subsets` (under `~/.cache`
  by default). Compose uses the `font_subsets` volume. The cache is
  disposable and is populated on demand, not by the library scan.
- Cover art and embedded lyric edits use Mutagen from the same Python environment as
  yt-dlp in Docker and the devcontainer. For a standalone API, install
  `mutagen==1.48.1` in a Python 3 virtual environment and set `MUTAGEN_PYTHON`
  to its Python executable. The fallback is `python3` on `PATH`, run in
  isolated mode (not the user site). Use a writable music directory with
  space for one temporary copy of the track. Edits reject symlinks and
  refuse to replace multiply linked files. The cover editor uses FFmpeg to
  decode the image, not to remux the music. JPEG and PNG retain their original
  bytes; GIF, WebP, BMP and TIF use the first frame as a PNG. The URL importer
  requires a matching image content type. Replacing the front cover keeps
  other picture types and embedded lyrics.
- [`rustup`](https://rustup.rs/), only for building `@lyricova/glyph-renderer`
  (consumed by `jukebox`'s "Glyph Canvas (PoC)" lyrics renderer) — see
  [§ 4.1](#41-glyph-renderer-wasm-artifacts) for exact requirements and
  [`docs/glyph-canvas-poc.md`](./glyph-canvas-poc.md) for the feature this
  unlocks.

### Agents in the devcontainer (T3 Code)

The devcontainer installs the [T3 Code](https://t3.codes) CLI and starts its
server whenever the container starts (`.devcontainer/t3-start`). The server
listens only on the container's loopback, and the container runs as root.
T3's home and the Copilot CLI's `~/.copilot` live in the `t3_home` and
`copilot_home` volumes, so sign-ins, the T3 environment ID, threads and T3
worktrees survive rebuilds. A rebuild therefore does not register another
T3 Connect host. Removing these volumes signs both tools out.

To reach the container from the T3 Code mobile or desktop app, run once in a
container terminal. Accept the relay client download, then approve the
printed link with your T3 account:

```bash
copilot login                # agent sign-in, if not already signed in
t3 connect link --headless   # register this container with T3 Connect
t3-start --restart           # the link takes effect on the next start
```

The container appears as `lyricova-devcontainer` on every device signed in
to that account, with `/workspaces` as a project. `t3 up` and
`t3 service` need systemd, which the container does not have; use
`t3-start --restart` after `t3 update` too. The server log is
`~/.t3/devcontainer/serve.log`. It contains pairing details, so do not share
it.

- T3's browser runs without Chrome's sandbox (`T3CODE_SERVER_BROWSER_SANDBOX=0`),
  relying on the container instead. After its first use, run
  `t3 browser setup` if it reports missing libraries. Rebuilds rerun it.
- T3 worktrees live in the volume, not the checkout. Their Git metadata in
  `.git/worktrees` is owned by root and points at container paths, so manage
  them from the container.

---

## 2. Repository / build topology

npm workspaces (`packages/*`) orchestrated by **Turborepo**. The main root
scripts are:

```jsonc
// package.json (root)
"build": "node scripts/build.mjs",
"dev":   "turbo run dev"
```

### Package graph (`turbo run build`, topological via `^build`)

```
lyrics-kit ─┐
            ├─▶ @lyricova/api ─┐
            │                  ├─▶ @lyricova/jukebox   (Next.js, port 8082)
@lyricova/components ──────────┴─▶ @lyricova/blog      (Next.js, port 8081)
   (runs codegen in its build)
@lyricova/glyph-renderer ──────────▶ @lyricova/jukebox (Rust/wasm → jukebox only)
   (wasm-pack + tsc)
```

- `lyrics-kit` and `@lyricova/components` need no other workspace's build output
  and can build first.
- `@lyricova/api` builds after `lyrics-kit`.
- `@lyricova/glyph-renderer` (a Rust/wasm-bindgen crate built with `wasm-pack`,
  see [§4.1](#41-glyph-renderer-wasm-artifacts)) has no workspace deps → build
  first; only `@lyricova/jukebox` depends on it.
- `@lyricova/jukebox` builds after `api` + `components` + `glyph-renderer`;
  `@lyricova/blog` (the `packages/lyricova` app) builds after `api` +
  `components`.

> **Why the ordering matters:** `@lyricova/components`'s `build` runs
> **codegen**, which produces the git-ignored `packages/components/src/gql/**`
> typed-document output. Because the two apps depend on `components`, Turbo
> guarantees codegen has run before they build. `components` declares `api` as
> a dev dependency for the type-only `@lyricova/api/vocadb` export. Its build
> reads the committed `packages/api/src/types/vocadb.d.ts` and `schema.graphql`
> directly. Turbo tracks both files as inputs instead of waiting for `api` to
> build. Revisit `dependsOn` if components ever needs compiled workspace output.
>
> The components build also reads the two apps' TypeScript sources. Keep its
> `inputs` in `turbo.json` aligned with `packages/components/codegen.ts` when
> adding document locations. Otherwise a cache hit can restore a client that
> predates an operation or schema edit.

### What each package's `build` / `dev` does

| Package                                | `build`                                                                 | `dev`                                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `lyrics-kit`                           | Clean → parallel CommonJS and ESM builds → write module type markers    | Write `build/main` and `build/module` type markers first, then watch both TypeScript builds in parallel                           |
| `@lyricova/api`                        | `build:ts` (Scalar + OpenAPI + non-incremental tsc emit) → `lint`       | Prepare Scalar, then `nodemon` (OpenAPI emit + `dist/server.js`) + `tsc -w` + **`pothos:emit:watch`**                             |
| `@lyricova/components`                 | **`codegen`** → `tsc` → `tsc-alias`                                     | **`codegen:watch`** (regenerates typed docs + schema types) + `tsc -w` + `tsc-alias -w`                                           |
| `@lyricova/glyph-renderer`             | `build:wasm` (**`wasm-pack`** → `pkg/`) → `build:ts` (`tsc` → `build/`) | _no `dev` task_ — its only consumer (`jukebox`) bootstraps it via a `predev` hook (see [§4.1](#41-glyph-renderer-wasm-artifacts)) |
| `@lyricova/jukebox`                    | `next build` (`prebuild` bootstraps `glyph-renderer`)                   | `next dev` (PORT 8082; `predev` bootstraps `glyph-renderer`)                                                                      |
| `@lyricova/blog` (`packages/lyricova`) | `next build`                                                            | `next dev` (PORT 8081)                                                                                                            |

---

## 3. Running the root scripts

### `npm run build`

`scripts/build.mjs` resolves whether to emit browser maps and runs `turbo run
build` in the order above. The API always emits fresh JS/map pairs on a cache
miss: TypeScript's incremental state cannot tell when a previous upload
modified the JavaScript and removed its maps. Watch builds stay incremental.
Only after Turbo succeeds does the root build process the release or remove
public maps left by an earlier dry run.

### Analyze a Next.js bundle

Use the workspace's `analyze` script for the default Turbopack build. It runs
`next build --analyze` through the normal build script, including Jukebox's
glyph prebuild. From the repo root after `npm ci`:

```bash
# On a clean tree, build the shared libraries first.
npm run build -w lyrics-kit
npm run build -w @lyricova/components

# Choose the app to analyze.
npm run analyze -w @lyricova/blog
npm run analyze -w @lyricova/jukebox
```

Each app keeps its report and snapshot history in `.next/diagnostics/analyze`,
outside Turbo's cached outputs and the runtime image. To inspect a saved route
without rebuilding, run `npm exec -- next analyze export packages/jukebox
--route /login` from the root. Treat reports as local build data.

`ANALYZE=true` is for explicit Webpack builds only. The Webpack analyzer
requires development dependencies; neither `next start` nor the Turbopack
report loads it.

### `npm run dev`

`turbo run dev` starts **all** `dev` scripts in parallel (persistent, uncached).
GraphQL codegen and the server schema emit run **on watch**, so the typed graph
stays in sync automatically as you edit (see
[§3.1](#31-graphql-watch-pipeline)).

Cold-start caveats on a **fresh checkout / clean tree**:

1. **Generated GraphQL types don't exist yet.** The apps import
   `@lyricova/components/gql`, which is git-ignored and only created by codegen.
   `components`' `codegen:watch` generates it within a second or two of startup,
   but `next dev` may print transient "cannot find module" errors until it does.
   To avoid the flap, prime it once before the first `npm run dev`:

   ```bash
   npm run codegen -w @lyricova/components
   ```

2. **`api` serves from `dist/`.** `api`'s `dev` runs `nodemon dist/server.js`
   alongside `tsc -w`; on a clean tree `dist/` is produced by the watcher, so the
   node process (and the `pothos:emit:watch` emitter, which also reads `dist/`)
   may run a couple of times before `dist/` is fully populated.

3. **`glyph-renderer`'s wasm/JS artifacts don't exist yet.** `jukebox` imports
   `@lyricova/glyph-renderer` (git-ignored `build/` + `pkg/`, see
   [§4.1](#41-glyph-renderer-wasm-artifacts)). You do **not** need to prime this
   by hand: `jukebox`'s `predev` hook bootstraps the package (building it only if
   an artifact is missing) before `next dev` starts, both under `npm run dev` and
   `npm run dev -w @lyricova/jukebox`. The first clean start therefore pays a
   one-time `wasm-pack` build; subsequent starts reuse the artifacts.

Ports: **jukebox → 8082**, **blog/lyricova → 8081**. `api` needs a `.env` with a
**parseable** `DB_URI` (the emit only creates a lazy pool — a reachable database
isn't required just to regenerate the schema, but the server obviously needs one).

**Environment file precedence.** The API keeps injected values and fills in
missing ones from its working directory's `.env` (or `.env.example` if absent).
Both Next configs use the repository `.env` only for defaults. The migration
scripts are different: `packages/api/.env` overrides the shell, which overrides
the repository `.env`. Check that file before selecting a migration target.

These loaders explicitly use the standard UTF-8 parser and quiet output, not
`DOTENV_*` or `DOTENV_CONFIG_*` CLI defaults. Missing files are optional; other
read errors stop startup. Dotenv 18 no longer loads `.env.vault`. If you use
`DOTENV_KEY` with a vault, switch to injected environment variables before
upgrading. Ordinary Compose `env_file` deployments need no changes.

### 3.1 GraphQL watch pipeline

During `npm run dev` the whole GraphQL type graph regenerates automatically —
you should never need to hand-run codegen or `pothos:emit`:

```
edit a graphql() document (components / jukebox / lyricova)
   └─▶ components codegen:watch regenerates src/gql/**            (typed operations)

edit a Pothos resolver/type (packages/api/src/graphql/**)
   └─▶ api tsc -w recompiles → dist/graphql/** changes
         └─▶ api pothos:emit:watch re-emits packages/api/schema.graphql
               └─▶ components codegen:watch regenerates src/gql/** + src/gql/schema.ts
```

How it's wired (and why):

- **`components` `codegen:watch`** uses `nodemon` to watch
  `../api/schema.graphql`. It runs [one Node process](../packages/components/scripts/watch-codegen.mjs)
  for both the schema types and the client document watcher, so interrupting
  the initial scan doesn't leave a watcher behind. Codegen handles **document**
  edits across packages. Wrapping it in `nodemon` is deliberate:
  graphql-codegen caches the schema for the life of a `--watch` process and does
  **not** reload it when the schema _file_ changes, so a schema change restarts
  the whole codegen — reloading the fresh schema and re-emitting
  `src/gql/schema.ts` too. This needs **`@parcel/watcher`** (a root devDependency;
  without it `graphql-codegen --watch` silently no-ops) and **`nodemon`**.
- **`api` `pothos:emit:watch`** is a `nodemon --watch dist/graphql` that runs the
  emit into `schema.graphql` (the committed codegen source) whenever the compiled
  resolvers change.

The root override for `nodemon@3.1.14` selects `minimatch` 11 because its
declared 10.x range has no release fixing both [glob preprocessing](https://github.com/advisories/GHSA-g3hv-75wg-m249)
and [escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4). Recheck it
when [remy/nodemon#2293](https://github.com/remy/nodemon/pull/2293) ships.
After changing either watcher, check document edits in **both** apps and
`components`, then change a Pothos field and confirm that `schema.graphql`,
`src/gql/schema.ts` and the typed operations refresh without a manual restart.

Practical notes:

- **No churn for internal-only edits.** The emit is deterministic and only the
  _interface_ (types, fields, args, nullability, descriptions, directives) lands
  in the SDL — not resolver bodies. Refactor a resolver's logic and
  `schema.graphql` is rewritten byte-identically, so `git status` stays clean.
  `schema.graphql` only shows as modified when you actually change the GraphQL
  contract — which is exactly when you'd want a visible diff (commit it
  alongside the resolver change; see
  [§5.3](#53-graphql--api-schema-changes-resolver--type--field)).
- The emit reads the **compiled** `dist/`, so a schema change propagates only
  after `tsc -w` finishes recompiling (a second or two).

---

## 4. Generated & git-ignored artifacts

Know these so you don't hunt for "missing" files or commit generated output:

| Path                                 | Produced by                               | Committed?                        |
| ------------------------------------ | ----------------------------------------- | --------------------------------- |
| `packages/components/src/gql/**`     | `npm run codegen -w @lyricova/components` | **No** (git-ignored)              |
| `packages/api/schema.pothos.graphql` | `npm run pothos:emit`                     | **No** (transient emit)           |
| `packages/api/openapi.json`          | `npm run openapi:emit -w @lyricova/api`   | **No** (cached API build output)  |
| `packages/api/build/scalar/**`       | `npm run scalar:prepare -w @lyricova/api` | **No** (cached API build output)  |
| `packages/api/src/openapi/schema.ts` | `npm run openapi -w @lyricova/api`        | **Yes** — REST types              |
| `packages/api/dist/**`               | `tsc`                                     | **No**                            |
| `packages/api/schema.graphql`        | _hand-updated_ from the Pothos emit       | **Yes** — codegen source of truth |
| `packages/api/drizzle/migrations/**` | `npm run db:generate`                     | **Yes**                           |
| `packages/glyph-renderer/pkg/**`     | `npm run build:wasm` (`wasm-pack`)        | **No** (git-ignored)              |
| `packages/glyph-renderer/build/**`   | `npm run build:ts` (`tsc`)                | **No** (git-ignored)              |
| `packages/glyph-renderer/target/**`  | `cargo` (Rust intermediates)              | **No** (git-ignored)              |

`packages/api/src/utils/furigana/jmdictFurigana.json` is generated but
committed. See [Generated furigana](../packages/jukebox/README.md#generated-furigana)
to update it.

The API build emits `openapi.json` from local `@openapi` comments without
starting the server or fetching external references. Package it alongside
`dist/` for `/api/swagger.json` and `/api/docs`. In development, nodemon
refreshes it before each server start. After changing the REST contract, run
`npm run openapi -w @lyricova/api` separately and review the generated types.
That step resolves external VocaDB references and can require network access.

The API's nodemon commands set `NODE_ENV=development` explicitly. Only that
mode loads `errorhandler` and returns detailed diagnostics. Other modes,
including an unset `NODE_ENV`, return the HTTP status message for unhandled
Express errors. Server logs retain 5xx diagnostics but omit 4xx parser details
that can contain submitted text. Explicit controller and GraphQL responses
are unchanged. Production installs omit the development handler.

`/api/docs` serves Scalar's standalone script from the API, not a floating CDN
URL. The API build and dev server run `scalar:prepare` to fetch the exact npm
archive with scripts disabled, verify its integrity, and extract only the
viewer and license notices. The first run needs registry access; after that
`npm --offline run scalar:prepare -w @lyricova/api` works with a warm npm cache.
Package `build/scalar/` alongside `openapi.json`, outside the `dist/` tree
processed by PostHog. The viewer can still fetch VocaDB's external schema.

The browser release is independent of `@scalar/express-api-reference`. Update
`packages/api/src/scalar-browser.json` with the reviewed version and its
`npm view @scalar/api-reference@<version> dist.integrity` value together.
Rebuild and check **Music Files** in `/api/docs` on both apps.

`swagger-jsdoc` 6.3.0 pins an obsolete `glob` 11.1.0. Its scoped override shares
the patched `glob` 15 used by rimraf. Recheck the override when the generator
updates; neither package is needed by the running API.

### 4.1 `glyph-renderer` wasm artifacts

`@lyricova/glyph-renderer` is a Rust/wasm-bindgen crate. Its `build` runs
`wasm-pack build` (→ `pkg/`: the WASM binary + wasm-bindgen JS/`.d.ts`) then
`tsc` (→ `build/`: the public `index.js`/`index.d.ts` wrapper `ts/index.ts`
imports the `pkg/` bindings). Both trees are **git-ignored**, so on a clean
checkout they don't exist. `@lyricova/jukebox` is the only consumer — it imports
the package at build/dev time and serves `pkg/glyph_renderer_bg.wasm` at runtime
via `/api/glyph-renderer/wasm` (see
`packages/jukebox/src/app/api/glyph-renderer/wasm/`).

The devcontainer, CI and Docker use the package-local `rust-toolchain.toml`.
On a host with rustup, run `(cd packages/glyph-renderer && rustup toolchain install)`
to provision the selected compiler and `wasm32-unknown-unknown`. Run `npm ci`
at the root. The first WASM build verifies and caches upstream release archives
for wasm-pack, wasm-bindgen and Binaryen. No global `wasm-pack`, npm installer
script approval, or manual `wasm-opt` installation is needed. See the
[tool update procedure](../packages/glyph-renderer/README.md#updating-the-build-tools).

How each entry point ensures the artifacts exist **before** jukebox needs them:

| Entry point                                 | How glyph-renderer is built first                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build` (root, Turbo)               | Topological `^build` — jukebox depends on it, so Turbo builds it first                                                                |
| `npm run dev` (root, Turbo)                 | jukebox `predev` hook bootstraps it (no standalone glyph `dev` task, so no double-build/race)                                         |
| `npm run dev -w @lyricova/jukebox`          | jukebox `predev` hook                                                                                                                 |
| `npm run build -w @lyricova/jukebox`        | jukebox `prebuild` hook                                                                                                               |
| `npm run typecheck` / `typecheck:native`    | jukebox and glyph-renderer both bootstrap via `pretypecheck` / `pretypecheck:native` before either compiler reads the emitted `.d.ts` |
| `npm run test` / `npm test -w …/jukebox`    | jukebox `pretest` hook (vitest reads `pkg/` + `build/`)                                                                               |
| `npm run test:browser`                      | jukebox `pretest:browser` hook (the vite fixture serves `pkg/` wasm)                                                                  |
| `npm run start -w @lyricova/jukebox` (prod) | jukebox `prestart` hook **verifies only** (`--check`, no build)                                                                       |
| CI (`.github/workflows/validate.yml`)       | explicit `npm run build -w @lyricova/glyph-renderer` before tests, lint, and type-checking                                            |

`lint` deliberately has **no** hook: eslint's config is not type-aware and never
resolves the built package, and glyph-renderer's own `lint` doesn't build, so
`turbo run lint` neither consumes nor produces the artifacts — adding a hook
would only cause needless wasm rebuilds.

The hooks delegate to the package's bootstrap
(`packages/glyph-renderer/scripts/ensure-build.mjs`, invoked via
`packages/jukebox/scripts/ensure-glyph-renderer.mjs`), which is **idempotent,
staleness-aware, and concurrency-safe**, and never shells out to Turbo (so it
can't recurse into the hook):

- **Staleness** — it records a content **fingerprint** of the real build inputs
  (Rust `src/*.rs`, `ts/*.ts` excluding tests, `Cargo.toml`/`Cargo.lock`,
  `rust-toolchain.toml`, `scripts/build-wasm.mjs` including release digests,
  `tsconfig.json`, the build-related `package.json` scripts and the TypeScript
  lockfile subset) at `build/.glyph-inputs.hash` (written by glyph-renderer's
  `postbuild` hook). A bootstrap is a no-op only when every artifact exists
  **and** the fingerprint matches; it rebuilds when any input changed
  (content-based, so it survives clone/checkout mtime churn and won't serve
  stale wasm after a `.rs`/`.ts`/Cargo/script/tool/lock edit). Test/doc files
  are **not** inputs.
- **Concurrency** — a cross-process lock (`.glyph-build.lock`, atomic `mkdir`,
  git-ignored) serialises builds: with many `pre*` hooks firing in parallel
  under Turbo, exactly one caller builds while the others wait and then reuse
  the fresh result, so two `wasm-pack` builds never run and no caller reads a
  half-written tree. A dead/stale lock owner is stolen so a crashed build can't
  wedge the repo.
- **`--check`** (used by `prestart`) verifies without building and exits
  non-zero with distinct **missing** vs **stale** guidance — for runtimes that
  ship prebuilt artifacts and have no Rust toolchain (see
  [§5.5](#55-docker--runtime-prebuilt-artifacts)).

Turbo's `build` task lists `pkg/**` in its `outputs`, so a cache hit restores
the WASM (and the fingerprint) alongside `build/`.

> Because `ts/index.ts` imports the generated `pkg/` bindings, glyph-renderer's
> own `typecheck`/`typecheck:native` also bootstrap `pkg/` first (a no-op once
> built) rather than unconditionally rebuilding the wasm on every type-check.

---

## 4.1 Telemetry (PostHog / Clarity)

Analytics events are **suppressed outside production builds**. The gate lives in
two places:

| Runtime                                        | Gate                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Browser (`@lyricova/components`, Next.js apps) | `isTelemetryEnabled()` in `packages/components/src/utils/telemetry.ts`                               |
| Node API server (`@lyricova/api`)              | `isTelemetryEnabled()` in `packages/api/src/utils/posthog.ts` (`postHog` stays `undefined` when off) |

Both return `process.env.NODE_ENV === "production"`, so `npm run dev` never
initialises PostHog/Clarity nor sends events. Overrides:

- `NEXT_PUBLIC_TELEMETRY_ENABLED=1` — force telemetry on in the browser apps
  (use `TELEMETRY_ENABLED=1` for the API server; it also honours the
  `NEXT_PUBLIC_` variant).
- `…=0` — force telemetry off even in production.

Both apps use the shared `withPostHog` helper for browser events. It loads
`posthog-js` only when telemetry is enabled and a project key is configured.
The SDK tracks path and query changes, not URL fragments. Do not add a second
pageview listener. Use the shared `signOut()` helper so successful logout
resets the analytics identity without clearing a visitor's opt-out.

With `NEXT_PUBLIC_POSTHOG_HOST=/ingest`, both Next apps route `/ingest/array/`
and `/ingest/static/` to the asset host before the general ingestion rewrite.
The API sends events directly to PostHog and drains its queue at shutdown.

Source maps are separate from analytics. `POSTHOG_SOURCEMAPS=1` enables them
for the root build; `0` disables them. With neither override, only `CI=true`
with both `POSTHOG_API_KEY` and `POSTHOG_ENV_ID` enables uploads. The root
script also accepts `hog`'s `HOG_PERSONAL_API_KEY` and `HOG_PROJECT_ID`.
Both Next workspaces use `productionBrowserSourceMaps` and never upload.

To check all three outputs without a PostHog login or network upload:

```bash
POSTHOG_SOURCEMAPS=1 HOG_DRY_RUN=1 npm run build
node --test scripts/posthog-sourcemaps.test.mjs
```

**Do not serve dry-run output:** the maps remain on disk, including browser
source code. Run `POSTHOG_SOURCEMAPS=0 npm run build` to return to a normal
local build. A real upload uses the current Git commit or `SOURCE_COMMIT`
and removes processed maps. For selected targets after a map-enabled build,
use `npm run posthog:sourcemaps -- api blog jukebox` with the same settings.
See [container publishing](container-publishing.md#optional-analytics-and-error-tracking)
for deployment settings.

---

## 5. Workflows

### 5.1 Ordinary code changes (TS / React)

No new steps. Edit, and let `tsc -w` / `next dev` recompile. Validate with the
per-package commands in [§6](#6-verification).

For media-synchronized jukebox lyrics, follow the lifecycle and timing rules in
[Jukebox animation timing](./jukebox-animation-timing.md).

### 5.2 GraphQL — **client** documents (queries/mutations/subscriptions)

Anywhere in `components`, `jukebox`, or `lyricova`:

1. Write the operation with the typed tag, **not** Apollo's `gql`:

   ```ts
   import { graphql } from "@lyricova/components/gql";

   const MY_QUERY = graphql(`
     query MyThing($id: Int!) {
       # ← every operation MUST be named
       musicFile(id: $id) {
         id
         trackName
       }
     }
   `);
   ```

2. **Name every operation** — codegen silently skips anonymous ones.
3. **Don't** pass explicit generics to Apollo hooks
   (`useQuery(MY_QUERY)`, not `useQuery<…>(MY_QUERY)`); the result and variables
   infer from the typed document. Derive element types with
   `ResultOf<typeof MY_QUERY>` (from `@graphql-typed-document-node/core`) when
   you need a named local type.
4. Regenerate types:

   ```bash
   npm run codegen -w @lyricova/components
   ```

   (Running `npm run dev` already does this continuously via `codegen:watch`.)

The codegen `documents` globs in `packages/components/codegen.ts` span **all
three** frontend packages; every operation's types land in the shared
`@lyricova/components/gql`. Scope exclusions to each source root: a bare
`!**/*.d.ts` does not exclude declarations reached through `../jukebox` or
`../lyricova`. The loader also recognizes `#graphql`-marked template literals.

Codegen 8 and Apollo Server 6 share GraphQL Tools 13. Keep `graphql` aligned
at the root, API, components and both apps: the schema builder, HTTP and
WebSocket servers must use a single GraphQL.js instance. API tests use Node's
export conditions so Vitest doesn't load the GraphQL 17 development build
alongside the default build used by Pothos and Apollo.

The root `graphql-config@6.0.0` override selects patched `minimatch` 11 for
that tool only. Recheck it when
[graphql-hive/graphql-config#1805](https://github.com/graphql-hive/graphql-config/pull/1805) ships.

### 5.3 GraphQL — **API schema** changes (resolver / type / field)

Because `schema.graphql` is a **committed file that codegen reads**, changing the
server schema is a multi-step operation:

> **During `npm run dev` most of this is automatic.** The watch pipeline
> ([§3.1](#31-graphql-watch-pipeline)) re-emits `schema.graphql` and regenerates
> the frontend types on every resolver save — so in dev you can skip the manual
> emit (step 2) and codegen (step 4) below, and just commit the resulting
> `schema.graphql` diff. The manual sequence here is what you run **outside** dev
> (CI, a one-off, or to produce the SDL diff by hand).

1. Edit the Pothos resolver/type under `packages/api/src/graphql/pothos/`.
2. Re-emit the SDL from the running schema:

   ```bash
   cd packages/api
   npm run pothos:emit          # writes schema.pothos.graphql
   ```

   > **Note — `drizzle-orm` is declared in the _root_ `package.json` on purpose.**
   > `@pothos/plugin-drizzle` `require`s `drizzle-orm` without declaring it and is
   > hoisted to the repo-root `node_modules`, so `drizzle-orm` is pinned as a root
   > dependency (next to `graphql`) to keep a single copy at the root where the
   > plugin — and anything that loads the Pothos schema, **including the API
   > server** — can resolve it. **Don't remove that root dependency.** If an
   > install ever leaves `drizzle-orm` nested under `packages/api` again you'll see
   > `Cannot find module 'drizzle-orm'` from `pothos:emit` _and_ `node dist/server.js`;
   > run `npm ci` at the root using the pinned npm and check that the root and
   > API dependency ranges still agree. Do not bypass peer resolution.
   >
   > `pothos:emit` (like the server) loads the real app, so a _parseable_ `DB_URI`
   > is required (a reachable database is not — the pool is created lazily).

3. Promote the emit to the codegen source:

   ```bash
   cp schema.pothos.graphql schema.graphql          # codegen source of truth (dev's watch already did this)
   ```

4. Regenerate the frontend types so the new field is usable in `graphql()`
   documents:

   ```bash
   npm run codegen -w @lyricova/components
   ```

> Commit the `schema.graphql` diff alongside the resolver change — treat it like
> updating a snapshot so accidental schema drift stays visible in review.

### 5.4 Database schema changes (Drizzle)

`packages/api/src/drizzle/schema.ts` is the ORM **source of truth** (hand-authored,
cross-referenced with the canonical `lyricova-schema.sql` dump).

Drizzle Kit 0.31.11 still installs the deprecated `@esbuild-kit/esm-loader`.
Its `@esbuild-kit/core-utils@3.3.2` dependency requests esbuild `~0.18.20`,
which predates the [development server fix](https://github.com/advisories/GHSA-67mh-4wv8-2f99).
The root override makes only that helper share esbuild 0.28 with `tsx` and
Vite. Kit's own compiler stays on 0.25. Remove the override when Kit drops
the legacy loader. Check `npm ls esbuild --all` after regenerating the lock:
`npm ci` alone can accept a stale nested copy.

1. Edit `src/drizzle/schema.ts`.
2. Generate a migration:

   ```bash
   cd packages/api
   npm run db:generate          # drizzle-kit → drizzle/migrations/NNNN_*.sql
   ```

3. Apply it:

   ```bash
   npm run db:migrate
   ```

**Caveats carried over from the hand-maintained schema:**

- **FULLTEXT (ngram) indexes** on `Albums`/`Artists`/`Songs`/`MusicFiles` are not
  expressible in Drizzle mysql-core — they stay DB-managed (see
  `lyricova-schema.sql`) and are used through raw `sql` `MATCH … AGAINST`.
- **`SIMPLE_ENUM_ARRAY`** columns (e.g. `ArtistOf*.roles`/`categories`) are stored
  as `VARCHAR`; (de)serialize with the helpers in `src/drizzle/enumArray`.
- **Tables keyed by kana** (`FuriganaMappings`, `FuriganaFixes`) use the
  `utf8mb4_0900_bin` collation, because the default one treats か and が as equal.
  Drizzle can't express it: add it to the generated `CREATE TABLE` by hand.
- If the column change is **exposed over GraphQL**, also do the API-schema flow in
  [§5.3](#53-graphql--api-schema-changes-resolver--type--field) (update the Pothos
  object type, re-emit, re-run codegen).

### 5.5 Docker / runtime

`docker-compose.yml` offers three interchangeable app services (they share host
ports, so run one):

| Service              | Profile     | Source of the app                                  |
| -------------------- | ----------- | -------------------------------------------------- |
| `lyricova`           | _(default)_ | Pulls `ghcr.io/blueset/project-lyricova:nightly`   |
| `lyricova-build`     | `build`     | Builds the self-contained image from the checkout  |
| `lyricova-bindmount` | `bindmount` | Runtime OS deps only + a host build via bind mount |
| `migrate`            | `migrate`   | One-shot: `node --run db:migrate`, then exits      |

The default path needs no local build at all:

```bash
docker compose up -d      # pulls :nightly and runs it
docker compose --profile migrate run --rm migrate   # apply schema migrations
```

The `migrate` service runs the same image with `node --run db:migrate`
(`adopt-drizzle-baseline.mjs && migrate.mjs`). The runtime stage ships
`scripts/` and `drizzle/migrations/`; the migration script uses the production
`drizzle-orm` and `mysql2` dependencies and logs each statement before
execution. `drizzle-kit generate` remains a development-only command and is
not usable in the runtime image. Update [existing Compose copies](./container-publishing.md#runtime-image-upgrade)
before upgrading; npm is available only in the development and build stages.

The `prod-deps` stage temporarily removes workspace `devDependencies` from
its manifest copies before `npm ci --omit=dev`. Otherwise npm also installs
tools such as Drizzle Kit and Vitest through Better Auth's optional peers.
The original lockfile remains authoritative, optional native libraries stay
installed, and the original manifests are restored for the glyph fingerprint.
Node's `--run` does not run npm lifecycle hooks, so the supervisor calls
`node --run prestart` explicitly before starting the jukebox.

The `Dockerfile` is multi-stage. Its `runtime` target (used by `lyricova` and
`lyricova-build`) compiles **every** package inside the image — including the
`glyph-renderer` Rust/wasm crate, for which the builder stage provisions the
pinned toolchain plus `wasm32-unknown-unknown`:

```bash
docker compose --profile build up -d --build lyricova-build
```

The publish workflow uses two complementary caches:

- BuildKit imports/exports `ghcr.io/<owner>/<repo>:buildcache` for Docker
  layers such as OS provisioning, dependency installation and image assembly.
- Turborepo uses Vercel Remote Cache for package outputs. This still helps when
  `COPY . .` invalidates the Docker build layer, because unchanged workspace
  tasks can be restored instead of recompiled.

The short-lived Turbo token is obtained with GitHub OIDC and mounted only on
the build `RUN`; local/Compose builds without it continue with Turbo's local
cache. See [Container publishing](./container-publishing.md).

Its `host-build` target is the **prebuilt-artifact** runtime: OS deps only
(MeCab, ja-furigana, `yt-dlp`, Deno, FFmpeg), with the repo bind-mounted at
`/app`.
The mount must include `node_modules` for the lockfile-managed `concurrently`
supervisor and the artifacts you built on the **host** first:

```bash
npm run build            # host: turbo build (incl. glyph-renderer pkg/ + build/)
docker compose --profile bindmount up -d --build lyricova-bindmount
```

Because that variant has **no Rust toolchain**, it cannot build
`glyph-renderer` from source. Instead, jukebox's `prestart` hook runs the bootstrap in `--check` mode: it
**verifies** `packages/glyph-renderer/{build,pkg}` exist (delivered via the bind
mount) and fails fast with a clear message if you forgot the host `npm run
build`, rather than trying — and failing — to compile wasm in the container.
The WASM byte route resolves the binary through Node module resolution + a
`cwd` walk (`src/app/api/glyph-renderer/wasm/wasmFile.ts`), which works from
`next start` in the mounted source tree (jukebox does not use `output:
"standalone"`, so there is no separate traced server bundle to copy `pkg/`
into).

---

## 6. Verification

Every package exposes `typecheck` (classic TypeScript), `typecheck:native`
(native TypeScript), and `lint`. The root wires them through
Turbo, so the whole repo is validated with:

```bash
npm run lint              # turbo run lint            (ESLint flat config)
npm run typecheck         # turbo run typecheck        (TS 6.0, --noEmit)
npm run typecheck:native  # turbo run typecheck:native (TS 7.1, --noEmit)
npm run test              # turbo run test            (Vitest + Rust; includes live provider tests)
```

| Package                                | Type-check                          | Lint           | Test                               | Schema                |
| -------------------------------------- | ----------------------------------- | -------------- | ---------------------------------- | --------------------- |
| `@lyricova/api`                        | `npm run typecheck` (or `build:ts`) | `npm run lint` | `npm test`                         | `npm run pothos:emit` |
| `@lyricova/components`                 | `npm run typecheck`                 | `npm run lint` | `npm test`                         | —                     |
| `@lyricova/glyph-renderer`             | `npm run typecheck`                 | `npm run lint` | `npm test` (Rust + Vitest)         | —                     |
| `lyrics-kit`                           | `npm run typecheck`                 | `npm run lint` | `npm test -- .unit.spec.ts` (CI)   | —                     |
| `@lyricova/jukebox`                    | `npm run typecheck`                 | `npm run lint` | `npm test`; `npm run test:browser` | —                     |
| `@lyricova/blog` (`packages/lyricova`) | `npm run typecheck`                 | `npm run lint` | `npm test`                         | —                     |

> Type-checking `components`, `jukebox`, or `lyricova` requires the generated
> `@lyricova/components/gql` to exist — run `npm run codegen -w @lyricova/components`
> first if you're on a clean tree. `jukebox`/`lyricova` also type-check against
> `@lyricova/components`'s build output, so build it first on a clean tree.
> `jukebox` additionally type-checks against `@lyricova/glyph-renderer`'s
> `build/` types; its `predev`/`prebuild` hooks build it automatically, or run
> `npm run build -w @lyricova/glyph-renderer` once before a bare `npm run
typecheck` on a clean tree.
>
> The GitHub Actions validation workflow verifies both compiler versions and
> runs library builds, tests, lint, and both type checks on pull requests and
> manual dispatch.

### Dependency inventory

Run `npm run knip` for the whole workspace or `npm run knip:production` for
the stricter production inventory. On a fresh checkout, run
`npm run codegen -w @lyricova/components` first so imports from `src/gql`
resolve. Knip follows these generated files even though Git ignores them,
so `components` needs no exception for `@graphql-typed-document-node/core`.

These commands report candidates for review, not a clean CI gate. Strict
mode can flag type-only dependencies such as `@tanstack/react-table` in
both apps. Knip 6.58 keeps those declarations during `--fix`, but review
the diff before accepting any automatic removals.

In `knip.json`, the `!` suffix marks production entry points, including the
Jukebox prestart script. The codegen watcher, second Vite fixture page and
Android acceptance script are development entries. Check the container smoke
scripts before removing reported files: Docker runs several probes over stdin
from a different working directory.

### ESLint

ESLint 10 finds the nearest flat config for each file. Run `npm run lint`
for the workspace checks, or inspect the effective app rules from the root:

```bash
npm exec -- eslint --print-config 'packages/jukebox/src/app/(auth)/login/clientPage.tsx'
npm exec -- eslint --print-config 'packages/lyricova/src/app/(private)/login/clientPage.tsx'
```

Both apps pin the [React plugin fork](https://github.com/ouka-lab/eslint-plugin-react)
because the [upstream plugin does not yet support ESLint 10](https://github.com/jsx-eslint/eslint-plugin-react/issues/3977).
Keep the `react/` rule names, recommended rules and automatic JSX runtime
settings when comparing a future upstream release. React Hooks 7 presets
also enable React Compiler diagnostics. We configure `rules-of-hooks` and
`exhaustive-deps` explicitly so adopting those extra checks is a separate
decision.

### Vitest and browser tests

After building the libraries, run V8 coverage across all six Vitest projects
without contacting live lyrics providers:

```bash
npm run coverage -- packages/api/src/ packages/components/src/ \
  packages/glyph-renderer/ts/ packages/jukebox/src/ packages/lyricova/src/ .unit.spec.ts
```

Keep `vitest` and `@vitest/coverage-v8` on matching versions. Vitest 5 clears
mock call history before each test; put hoisted mocks at module scope. Use
`.mts` for ESM configs in packages without `"type": "module"`.

Vite 8 serves the isolated Playwright fixture, not the production Next.js
apps. Node loads the fixture config natively; Vite's server-side module
runner resolves the original font and WASM helpers. Only the glyph renderer
needs to be built before `npm run test:browser -w @lyricova/jukebox`; no
running API is needed. Playwright limits the fixture's native worker pools
to four threads each by default. Set `RAYON_NUM_THREADS` or
`TOKIO_WORKER_THREADS` to override the corresponding limit.

### API name-classifier tests

Run the focused suite with:

```bash
npm test -w @lyricova/api -- src/utils/nameClassifier/nameClassifier.test.ts
```

The real-MeCab integration tests require `mecab` and a UTF-8 IPADIC-compatible
dictionary. Validation CI installs `mecab-ipadic-utf8`; development and runtime
containers use NEologD. Proper-name readings can differ: stock IPADIC reads
`湊貴大` as `minato taka dai`, while NEologD supplies `minatotakahiro`.
Tests that assert exact name readings and similarity scores therefore supply
fixed MeCab token fixtures. Common-word romanization and end-to-end name
classification still exercise the installed dictionary, without requiring
NEologD-specific name readings.

No test needs ja-furigana. Furigana tests replace it, so that they give the same
results where it is installed. The container smoke test runs the real program.

---

## 7. TypeScript configuration and compiler selection

`npm ci` installs two versions of the official `typescript` package:

- **TypeScript 6.0** (`typescript`) runs `npm run typecheck`, builds and
  watchers. It owns JS and declaration output. `typescript-eslint@8.77.0`
  requires TypeScript `<6.1.0`, and `openapi-typescript@7.13.0` needs the
  classic `ts.factory` API.
- **[TypeScript 7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)**
  (`typescript-native`, an npm alias) runs only `npm run typecheck:native`.
  Its `--noEmit` checks write incremental state to each workspace's
  `node_modules/.cache/tsc-native.tsbuildinfo`, separate from the classic
  compiler's build state.

Both versions provide a `tsc` binary. Use the workspace scripts rather than
relying on which package npm links into `.bin`. To check the versions from
the repository root:

```bash
node node_modules/typescript/bin/tsc --version
node node_modules/typescript-native/bin/tsc --version
```

Editor support does not replace the classic compiler API. Before switching
emit to TypeScript 7, verify lint and OpenAPI generation and review the
resulting API and component declarations.

### Shared base config

All packages `extends` the root **`tsconfig.base.json`**, which holds the
environment-agnostic options (`esModuleInterop`, `skipLibCheck`,
`forceConsistentCasingInFileNames`, `resolveJsonModule`, `isolatedModules`,
`target: ES2022`). Each package's `tsconfig.json` only sets what differs:

| Package                       | `module` / `moduleResolution`                   | Emit                    | `strict` | `verbatimModuleSyntax` |
| ----------------------------- | ----------------------------------------------- | ----------------------- | -------- | ---------------------- |
| `@lyricova/api`               | `nodenext` / `nodenext`                         | CJS → `dist/`           | ✅       | ✗ (CJS emit)           |
| `lyrics-kit`                  | `nodenext` (main) + `esnext`/`bundler` (module) | dual CJS+ESM → `build/` | ✅       | ✗ (CJS emit)           |
| `@lyricova/components`        | `esnext` / `bundler`                            | ESM → `build/`          | ✅       | ✅                     |
| `@lyricova/jukebox`           | `esnext` / `bundler`                            | `noEmit` (Next)         | ✅       | ✅                     |
| `@lyricova/blog` (`lyricova`) | `esnext` / `bundler`                            | `noEmit` (Next)         | ✅       | ✅                     |

- **`strict` is `true` everywhere.** (TS 6.0 flipped the `strict` default to
  `true`; it is set explicitly in every package to be unambiguous.)
- **`verbatimModuleSyntax` is on only for the ESM/bundler packages.** It is
  incompatible with the CJS-emitting packages (`api`, `lyrics-kit`), which emit
  CommonJS from ESM-syntax source — enabling it there raises TS1287/TS1295.
- **`isolatedModules` is on everywhere**, and type-only imports are enforced by
  ESLint's `@typescript-eslint/consistent-type-imports` (`import type` / inline
  `type`), which the native compiler and `verbatimModuleSyntax` both rely on.

### TS 6 / TS 7 gotchas (already handled — don't reintroduce)

- **No `baseUrl`** and **no `moduleResolution: "node"`/`node10`** — both are
  deprecated in TS 6 (TS5101 / TS5107) and removed in TS 7. Use `paths` with
  relative targets (`"@/*": ["./src/*"]`) and `nodenext`/`bundler` resolution.
- **Vitest globals need explicit `types`.** The API and `lyrics-kit` use
  `["node", "vitest/globals"]`. For DOM assertions, load
  `@testing-library/jest-dom/vitest` in the test setup and include its types in
  the TypeScript project. Vitest 5 no longer reads global Jest matcher types.
- **Measuring strict errors:** an explicit `"strictNullChecks": false` in a
  tsconfig overrides the `--strict` CLI flag, so `tsc --strict` under-reports.
  Measure with the real config (strict on), not the CLI flag.

---

## 8. Cheat sheet

```bash
# Everyday
npm run dev                                   # all apps + watchers (root, turbo)
                                              #   → codegen + schema emit run on watch (see §3.1);
                                              #     editing docs/resolvers regenerates types automatically
npm run build                                 # full topological build (root, turbo)
npm run lint                                  # ESLint (flat config) across all packages
npm run typecheck                             # tsc 6.x --noEmit across all packages
npm run typecheck:native                      # native TS 7.1 --noEmit across all packages

# GraphQL client document added/changed  (manual — only needed OUTSIDE `npm run dev`)
npm run codegen -w @lyricova/components        # regenerate typed graphql()

# GraphQL API schema changed (resolver/type/field)
# In `npm run dev`, schema.graphql + client types regenerate automatically; then at commit time:
cd packages/api && npm run pothos:emit         # regenerate SDL (see the drizzle-orm note in §5.3)
cp schema.pothos.graphql schema.graphql        # promote the emit to the codegen source
npm run codegen -w @lyricova/components

# Database schema changed
cd packages/api && npm run db:generate && npm run db:migrate

# glyph-renderer wasm (jukebox's dev/build/start hooks build it automatically;
# run manually to force a rebuild or to prime a bare typecheck on a clean tree)
npm run build -w @lyricova/glyph-renderer      # wasm-pack (pkg/) + tsc (build/)
```
