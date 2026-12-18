# syntax=docker/dockerfile:1

# Project Lyricova image, built in stages:
#
#   os-base    - runtime OS dependencies (mecab + neologd, ffmpeg, yt-dlp).
#   toolchain  - pinned Rust/WASM tools; also the devcontainer base.
#   builder    - full npm install + Rust/wasm toolchain; compiles every package.
#   prod-deps  - the same lockfile installed with `--omit=dev`.
#   serve-base - the process supervisor + ports + CMD shared by both runtimes.
#   runtime    - DEFAULT. Self-contained: ships the compiled apps.
#   host-build - SECONDARY. OS deps only, for the legacy bind-mount workflow.
#
# `runtime` needs no database to build: nothing in the build graph queries the
# DB. GraphQL/OpenAPI codegen reads the committed `packages/api/schema.graphql`,
# the API build is `tsc`/eslint only, its drizzle pool connects lazily, and both
# Next apps fetch with `cache: "no-store"` so no route is prerendered with data.
# A database is still required at *runtime* (and for `db:migrate`).


##############################################################################
# Stage: os-base - OS packages shared by the build and the runtime.
##############################################################################
FROM denoland/deno:bin-2.9.9@sha256:74bca2de49326b26819757c96ba4f88a1dc38e4e63e02793a34891a5f5e704b9 AS deno

FROM scratch AS dictionary-sources
ADD --checksum=sha256:65335eea9ba75cdcf9707b0a4727db95df1b359073377674939fb27a7c96c673 \
    https://codeload.github.com/neologd/mecab-ipadic-neologd/tar.gz/abc61e33d8be3d0ead202e6b1df064c72d5ccf11 /neologd.tar.gz
ADD --checksum=sha256:b62f527d881c504576baed9c6ef6561554658b175ce6ae0096a60307e49e3523 \
    https://deb.debian.org/debian/pool/main/m/mecab-ipadic/mecab-ipadic_2.7.0-20070801+main.orig.tar.gz /ipadic.tar.gz

FROM node:24.24.0-bookworm@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624 AS os-base

WORKDIR /app

ARG FFMPEG_VERSION=7:5.1.9-0+deb12u1
ARG MECAB_VERSION=0.996-14+b14
# Pick up Bookworm security updates issued after the pinned Node image was cut.
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --only-upgrade \
      '?and(?installed,?upgradable,?codename(^bookworm-security$))' && \
    apt-get install -y \
    mecab=${MECAB_VERSION} libmecab-dev=${MECAB_VERSION} \
    mecab-ipadic-utf8=2.7.0-20070801+main-3 ffmpeg=${FFMPEG_VERSION} \
    make curl xz-utils file python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*

# Seed the expected IPADIC archive and omit -n: that flag updates to git HEAD.
RUN --network=none --mount=type=bind,from=dictionary-sources,target=/mnt/dicts \
    mkdir -p /tmp/neologd/build && \
    tar -xzf /mnt/dicts/neologd.tar.gz --strip-components=1 -C /tmp/neologd && \
    cp /mnt/dicts/ipadic.tar.gz /tmp/neologd/build/mecab-ipadic-2.7.0-20070801.tar.gz && \
    /tmp/neologd/bin/install-mecab-ipadic-neologd -a -y -u -p /usr/local/share/mecab-ipadic-neologd && \
    test -s /usr/local/share/mecab-ipadic-neologd/sys.dic && \
    rm -rf /tmp/neologd

COPY --from=deno /deno /usr/local/bin/deno
RUN --mount=type=bind,source=docker/requirements.txt,target=/tmp/requirements.txt \
    python3 -m venv /opt/yt-dlp && \
    /opt/yt-dlp/bin/pip install --no-cache-dir --only-binary=:all: -r /tmp/requirements.txt && \
    /opt/yt-dlp/bin/pip check && \
    /opt/yt-dlp/bin/python -m pip uninstall --yes pip setuptools && \
    ln -s /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp

# Corepack does not shim npm by default. Enable its npm shim so every stage uses
# the exact version from the root package.json `packageManager` field instead
# of whichever npm happens to ship with the current `node:24` image.
#
# Deliberately copied AFTER the apt/neologd/yt-dlp layers so package metadata
# changes do not rebuild ~60s of OS provisioning.
COPY package.json ./
RUN corepack enable npm && npm --version

COPY mecabrc /etc/
COPY packages/api/mecabUserDict/CustomDictWeightedCombined.dic ./packages/api/mecabUserDict/

ENV YTDLP_PATH=/usr/local/bin/yt-dlp
ENV MUSIC_FILES_PATH=/var/music/


##############################################################################
# Stage: toolchain - also used by the devcontainer, never by the runtime.
##############################################################################
FROM os-base AS toolchain

# Keep rustup's default home: Turbo's strict environment forwards PATH,
# but not relocated RUSTUP_HOME or CARGO_HOME values.
ENV PATH=/root/.cargo/bin:$PATH
ARG TARGETARCH
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sha=dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13 ;; \
      arm64) arch=aarch64; sha=62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125 ;; \
      *) echo "Unsupported Rust build host: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL --retry 3 "https://static.rust-lang.org/rustup/archive/1.29.4/$arch-unknown-linux-gnu/rustup-init" -o /tmp/rustup-init; \
    echo "$sha  /tmp/rustup-init" | sha256sum -c -; \
    chmod +x /tmp/rustup-init; \
    /tmp/rustup-init -y --no-modify-path --default-toolchain none --profile minimal; \
    rm /tmp/rustup-init

COPY packages/glyph-renderer/rust-toolchain.toml ./packages/glyph-renderer/
RUN cd packages/glyph-renderer && rustup toolchain install --no-self-update && rustc --version

FROM toolchain AS builder
COPY packages/glyph-renderer/scripts/build-wasm.mjs ./packages/glyph-renderer/scripts/
RUN node packages/glyph-renderer/scripts/build-wasm.mjs --prepare

# Install dependencies from the manifests alone so this layer is cached until
# the lockfile or a package.json actually changes. The root package.json was
# copied above to select the npm version through Corepack.
COPY package-lock.json ./
COPY packages/api/package.json ./packages/api/
COPY packages/components/package.json ./packages/components/
COPY packages/glyph-renderer/package.json ./packages/glyph-renderer/
COPY packages/jukebox/package.json ./packages/jukebox/
COPY packages/lyricova/package.json ./packages/lyricova/
COPY packages/lyrics-kit/package.json ./packages/lyrics-kit/
RUN npm ci --no-audit --no-fund

# @posthog/cli ships a JS wrapper that downloads its real (Rust) binary on first
# invocation. Trigger that download HERE, in the cached dependency layer, rather
# than letting it happen inside `npm run build` — the layer that is invalidated
# by every commit. Otherwise each build would re-fetch it from GitHub releases,
# putting a rate-limitable third-party download on the hottest path. Non-fatal:
# if the fetch fails the build still works, the binary is simply fetched later
# (and is not needed at all unless sourcemap upload is enabled).
RUN node node_modules/@posthog/cli/run-posthog-cli.js --version >/dev/null 2>&1 \
    && echo "posthog-cli binary warmed" \
    || echo "WARNING: could not pre-fetch posthog-cli binary; it will be fetched during build if needed"

COPY . .

# Next.js inlines NEXT_PUBLIC_* into the *client* bundle at build time, so any
# value that a `"use client"` component reads must be present HERE, not at
# container start. `packages/jukebox/src/app/clientProviders.tsx` is a client
# component, so without these the jukebox ships `undefined` and its PostHog /
# Clarity telemetry is silently dead. (lyricova reads the same variables from a
# server component, so it happens to resolve them at runtime — the asymmetry is
# easy to miss.) These are publishable client-side identifiers, not secrets, so
# baking them into the image is safe; never pass real secrets as build args,
# they persist in the image history.
#
# Declared after `npm ci` so changing an analytics key does not invalidate the
# dependency layer.
ARG NEXT_PUBLIC_POSTHOG_KEY=""
# Defaults to the same-origin reverse-proxy path that BOTH next.config.mjs files
# hardcode (`/ingest/*` -> us.i.posthog.com / us-assets.i.posthog.com). That
# rewrite lives in the repo and is baked into this image, so the path is a
# property of the image rather than of a deployment. Leaving it empty is a
# footgun: TelemetryProvider falls back to `https://us.i.posthog.com`, which
# still works but bypasses the proxy the rewrites exist to provide (ad-blocker
# evasion). Note an explicitly-empty --build-arg overrides this default, so
# docker-compose and CI repeat the `/ingest` fallback rather than passing "".
ARG NEXT_PUBLIC_POSTHOG_HOST="/ingest"
ARG NEXT_PUBLIC_CLARITY_PROJECT_ID=""
ARG NEXT_PUBLIC_TELEMETRY_ENABLED=""
ENV NEXT_PUBLIC_POSTHOG_KEY=${NEXT_PUBLIC_POSTHOG_KEY} \
    NEXT_PUBLIC_POSTHOG_HOST=${NEXT_PUBLIC_POSTHOG_HOST} \
    NEXT_PUBLIC_CLARITY_PROJECT_ID=${NEXT_PUBLIC_CLARITY_PROJECT_ID} \
    NEXT_PUBLIC_TELEMETRY_ENABLED=${NEXT_PUBLIC_TELEMETRY_ENABLED}

# The commit this image is built from. PostHog derives `releaseVersion` from git
# by default, but `.git` is excluded from the build context (284 MB), so that
# auto-detection finds no repository and silently uploads sourcemaps with NO
# release association — it does not fail. Passing the SHA explicitly is what
# makes uploaded maps resolvable back to a commit.
ARG SOURCE_COMMIT=""
# PostHog project id. Not a secret (it is just an identifier), so a plain ARG.
ARG POSTHOG_ENV_ID=""
ENV SOURCE_COMMIT=${SOURCE_COMMIT} \
    POSTHOG_ENV_ID=${POSTHOG_ENV_ID} \
    POSTHOG_CLI_PROJECT_ID=${POSTHOG_ENV_ID}

# Vercel team slug for Turborepo Remote Cache. The short-lived access token is
# supplied only to the build RUN as a BuildKit secret and never persisted.
ARG TURBO_TEAM=""

# Topological Turborepo build: lyrics-kit + glyph-renderer (wasm) -> components
# -> api / jukebox / lyricova.
#
# The PostHog personal API key is a real secret with write access, so it is
# mounted as BuildKit secrets rather than passed as ARGs: ARG values persist in
# the image config and are readable with `docker history` by anyone who can pull
# the (public) image. The secrets are only visible to this one RUN and never land
# in a layer.
#
# Next.js generates sourcemaps with PostHog's CLI in dry-run mode. Turbo caches
# those complete artifacts, then the root post-build script injects/uploads the
# maps for SOURCE_COMMIT and deletes them before the runtime stage is assembled.
# A Turbo cache hit therefore skips compilation without skipping the release
# side effect.
RUN --mount=type=secret,id=turbo_token,env=TURBO_TOKEN \
    --mount=type=secret,id=posthog_api_key \
    export TURBO_TEAM; \
    if [ -s /run/secrets/posthog_api_key ]; then \
    POSTHOG_API_KEY="$(cat /run/secrets/posthog_api_key)"; \
    export POSTHOG_API_KEY; \
    export POSTHOG_CLI_API_KEY="$POSTHOG_API_KEY"; \
    export POSTHOG_SOURCEMAPS=1; \
    echo "PostHog sourcemap upload enabled (release ${SOURCE_COMMIT:-<unset>})"; \
    else \
    export POSTHOG_SOURCEMAPS=0; \
    echo "No posthog_api_key secret: skipping sourcemap upload"; \
    fi; \
    npm run build


##############################################################################
# Stage: prod-deps - the runtime dependency tree (no devDependencies).
#
# Only the manifests are copied: no workspace defines a prepare/postinstall
# script, so npm never needs the sources here. The result is a /app containing
# the root node_modules *and* the per-package node_modules that npm could not
# hoist - both are required at runtime.
##############################################################################
FROM os-base AS prod-deps

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/api/package.json ./packages/api/
COPY packages/components/package.json ./packages/components/
COPY packages/glyph-renderer/package.json ./packages/glyph-renderer/
COPY packages/jukebox/package.json ./packages/jukebox/
COPY packages/lyricova/package.json ./packages/lyricova/
COPY packages/lyrics-kit/package.json ./packages/lyrics-kit/
RUN npm ci --omit=dev --no-audit --no-fund


##############################################################################
# Stage: serve-base - everything both runtime variants share.
##############################################################################
FROM os-base AS serve-base

ENV NODE_ENV=production

# Defaults matching docker-compose; override via the environment.
ENV LYRICOVA_PORT=8001
ENV JUKEBOX_PORT=8002
ENV API_PORT=8083

# All three processes share this container's network namespace, so the internal
# API address is a property of the image, not of the deployment. The apps
# already fall back to this value; setting it makes the contract explicit and
# still overridable (e.g. if the API is ever split into its own container).
ENV API_INTERNAL_URL=http://localhost:8083

EXPOSE 8001 8002

VOLUME ["/var/music"]

# Start the API, the blog and the jukebox concurrently. concurrently runs each
# command through a shell, so the $PORT variables expand at container start.
CMD ["./node_modules/.bin/concurrently", "-n", "api,lyricova,jukebox", "-c", "yellow,green,blue", "--restart-tries", "-1", "cd packages/api && npm run start", "cd packages/lyricova && npm run start -- -p $LYRICOVA_PORT", "cd packages/jukebox && npm run start -- -p $JUKEBOX_PORT"]


##############################################################################
# Stage: host-build (SECONDARY) - the legacy bind-mount workflow.
#
# Provisions runtime OS deps only; it does NOT compile the apps or the wasm
# crate. docker-compose's `bindmount` profile mounts the repo at /app and runs
# `npm run start`, so the container serves artifacts built on the HOST
# (`npm install && npm run build`). Jukebox's `prestart` hook verifies those
# prebuilt wasm/JS artifacts exist before serving. Prefer the `runtime` stage.
#
# Declared before `runtime` on purpose: the final stage in this file is what a
# bare `docker build .` produces, and that should be the self-contained image.
##############################################################################
FROM serve-base AS host-build

VOLUME ["/app", "/var/music"]


##############################################################################
# Stage: runtime (DEFAULT) - self-contained image, no host build required.
##############################################################################
FROM serve-base AS runtime

# Production dependency tree + every workspace package.json.
COPY --from=prod-deps /app ./

COPY --from=builder /app/packages/lyrics-kit/build ./packages/lyrics-kit/build
COPY --from=builder /app/packages/components/build ./packages/components/build

# glyph-renderer ships `build/` + `pkg/` (imported and served at runtime). Its
# Rust/TS sources and manifests come along because jukebox's `prestart` hook
# re-derives the artifact fingerprint from them; without the inputs the check
# reports the prebuilt artifacts as stale and refuses to start.
COPY --from=builder /app/packages/glyph-renderer/build ./packages/glyph-renderer/build
COPY --from=builder /app/packages/glyph-renderer/pkg ./packages/glyph-renderer/pkg
COPY --from=builder /app/packages/glyph-renderer/scripts ./packages/glyph-renderer/scripts
COPY --from=builder /app/packages/glyph-renderer/src ./packages/glyph-renderer/src
COPY --from=builder /app/packages/glyph-renderer/ts ./packages/glyph-renderer/ts
COPY --from=builder /app/packages/glyph-renderer/Cargo.toml ./packages/glyph-renderer/
COPY --from=builder /app/packages/glyph-renderer/Cargo.lock ./packages/glyph-renderer/
COPY --from=builder /app/packages/glyph-renderer/rust-toolchain.toml ./packages/glyph-renderer/
COPY --from=builder /app/packages/glyph-renderer/tsconfig.json ./packages/glyph-renderer/

# The API serves several assets straight from `src/` (fonts via
# `resolve(import.meta.dirname, "../../src/fonts")`, the OG cover image) and
# swagger-jsdoc globs `./src/**/*.ts` to build the OpenAPI spec, so `src/` is a
# runtime input here, not just a build input.
COPY --from=builder /app/packages/api/dist ./packages/api/dist
COPY --from=builder /app/packages/api/src ./packages/api/src
COPY --from=builder /app/packages/api/drizzle ./packages/api/drizzle
COPY --from=builder /app/packages/api/schema.graphql ./packages/api/

# Everything `npm run db:migrate` needs, so migrations can be applied from the
# published image (`docker compose --profile migrate run --rm migrate`) without
# a source checkout, a Node install, or the dev toolchain on the deploy host.
# The migration SQL + meta/_journal.json arrive with `drizzle/` above; this adds
# the runtime migrator and the adopt-baseline guard.
COPY --from=builder /app/packages/api/scripts ./packages/api/scripts

COPY --from=builder /app/packages/lyricova/.next ./packages/lyricova/.next
COPY --from=builder /app/packages/lyricova/public ./packages/lyricova/public
COPY --from=builder /app/packages/lyricova/next.config.mjs ./packages/lyricova/

COPY --from=builder /app/packages/jukebox/.next ./packages/jukebox/.next
COPY --from=builder /app/packages/jukebox/public ./packages/jukebox/public
COPY --from=builder /app/packages/jukebox/scripts ./packages/jukebox/scripts
COPY --from=builder /app/packages/jukebox/next.config.mjs ./packages/jukebox/
