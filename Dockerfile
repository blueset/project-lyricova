# syntax=docker/dockerfile:1

# Project Lyricova image, built in stages:
#
#   manifests  - unmodified workspace manifests for both npm installs.
#   media-build - compile the dictionary and install the yt-dlp environment.
#   toolchain  - pinned Rust/WASM tools; also the devcontainer base.
#   builder    - full npm install + Rust/wasm toolchain; compiles every package.
#   prod-deps  - production dependency graph from the same lockfile.
#   serve-base - slim Debian, Node without npm, and runtime media dependencies.
#   runtime    - DEFAULT. Self-contained: ships the compiled apps.
#   host-build - SECONDARY. OS deps only, for the legacy bind-mount workflow.
#
# `runtime` needs no database to build: nothing in the build graph queries the
# DB. GraphQL codegen reads the committed `packages/api/schema.graphql` and
# OpenAPI generation reads source annotations. The Drizzle pool connects lazily,
# and both Next apps use `cache: "no-store"` for data-dependent routes.
# A database is still required at *runtime* (and for `db:migrate`).


ARG FFMPEG_VERSION=7:7.1.6-0+deb13u1
ARG MECAB_VERSION=0.996-15.1+b6
ARG IPADIC_VERSION=2.7.0-20070801+main-3

FROM denoland/deno:bin-2.9.9@sha256:74bca2de49326b26819757c96ba4f88a1dc38e4e63e02793a34891a5f5e704b9 AS deno

FROM scratch AS dictionary-sources
ADD --checksum=sha256:65335eea9ba75cdcf9707b0a4727db95df1b359073377674939fb27a7c96c673 \
    https://codeload.github.com/neologd/mecab-ipadic-neologd/tar.gz/abc61e33d8be3d0ead202e6b1df064c72d5ccf11 /neologd.tar.gz
ADD --checksum=sha256:b62f527d881c504576baed9c6ef6561554658b175ce6ae0096a60307e49e3523 \
    https://deb.debian.org/debian/pool/main/m/mecab-ipadic/mecab-ipadic_2.7.0-20070801+main.orig.tar.gz /ipadic.tar.gz

FROM node:26.15.1-trixie@sha256:f7efbd697621b9f37c18767f5e02f116b2301818fb967b56ee7c049fa5d64be4 AS node-base
WORKDIR /app
ENV PATH=/opt/npm/bin:$PATH

FROM node-base AS manifests
COPY package.json ./
# Node 26 no longer bundles Corepack. Keep npm outside /app so the production
# dependency copy never includes it, and keep the media build cache independent.
RUN npm install --global --prefix /opt/npm --ignore-scripts --no-audit --no-fund \
    "$(node -p 'require("./package.json").packageManager')"
COPY package-lock.json ./
COPY packages/api/package.json ./packages/api/
COPY packages/components/package.json ./packages/components/
COPY packages/glyph-renderer/package.json ./packages/glyph-renderer/
COPY packages/jukebox/package.json ./packages/jukebox/
COPY packages/lyricova/package.json ./packages/lyricova/
COPY packages/lyrics-kit/package.json ./packages/lyrics-kit/

FROM node-base AS media-build
ARG FFMPEG_VERSION
ARG MECAB_VERSION
ARG IPADIC_VERSION
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --only-upgrade \
      '?and(?installed,?upgradable,?codename(^trixie-security$))' && \
    apt-get install -y \
    mecab=${MECAB_VERSION} libmecab-dev=${MECAB_VERSION} \
    mecab-ipadic-utf8=${IPADIC_VERSION} ffmpeg=${FFMPEG_VERSION} \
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
    /opt/yt-dlp/bin/python -m pip uninstall --yes pip && \
    ln -s /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp

COPY mecabrc /etc/
COPY packages/api/mecabUserDict/CustomDictWeightedCombined.dic ./packages/api/mecabUserDict/

ENV YTDLP_PATH=/usr/local/bin/yt-dlp
ENV MUSIC_FILES_PATH=/var/music/


##############################################################################
# Stage: toolchain - also used by the devcontainer, never by the runtime.
##############################################################################
FROM media-build AS toolchain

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

COPY --from=manifests /opt/npm /opt/npm

FROM toolchain AS builder
COPY packages/glyph-renderer/scripts/build-wasm.mjs ./packages/glyph-renderer/scripts/
RUN node packages/glyph-renderer/scripts/build-wasm.mjs --prepare

COPY --from=manifests /app/ ./
RUN npm --version && \
    test "npm@$(npm --version)" = "$(node -p 'require("./package.json").packageManager')" && \
    npm ci --no-audit --no-fund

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
# Stage: prod-deps - retain optional native binaries, not optional dev peers.
##############################################################################
FROM manifests AS prod-deps
ENV NODE_ENV=production

# npm otherwise treats Drizzle Kit and Vitest as installed optional peers of
# Better Auth even with --omit=dev. Project only this install's manifests;
# restore the originals for Node scripts and the glyph prestart fingerprint.
RUN npm pkg delete devDependencies --workspaces --include-workspace-root && \
    npm ci --omit=dev --no-audit --no-fund
COPY --from=manifests /app/ ./


##############################################################################
# Stage: serve-base - everything both runtime variants share.
##############################################################################
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS serve-base
WORKDIR /app
ARG FFMPEG_VERSION
ARG MECAB_VERSION
ARG IPADIC_VERSION
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --only-upgrade \
      '?and(?installed,?upgradable,?codename(^trixie-security$))' && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates libatomic1 libstdc++6 procps python3 tzdata \
      mecab=${MECAB_VERSION} mecab-ipadic-utf8=${IPADIC_VERSION} ffmpeg=${FFMPEG_VERSION} && \
    rm -rf /var/lib/apt/lists/*

# Copy the same Node executable as the build, without npm, Corepack or Yarn.
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=node-base /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
COPY --from=node-base /usr/local/bin/docker-entrypoint.sh /usr/local/bin/
COPY --from=deno /deno /usr/local/bin/deno
COPY --from=media-build /opt/yt-dlp /opt/yt-dlp
RUN ln -s /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp
COPY --from=media-build /usr/local/share/mecab-ipadic-neologd /usr/local/share/mecab-ipadic-neologd
COPY --from=media-build /etc/mecabrc /etc/
COPY --from=media-build /app/packages/api/mecabUserDict/ /app/packages/api/mecabUserDict/

ENV NODE_ENV=production YTDLP_PATH=/usr/local/bin/yt-dlp MUSIC_FILES_PATH=/var/music/
ENTRYPOINT ["docker-entrypoint.sh"]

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

# Node's script runner doesn't run lifecycle hooks implicitly.
CMD ["./node_modules/.bin/concurrently", "-n", "api,lyricova,jukebox", "-c", "yellow,green,blue", "--restart-tries", "-1", "cd packages/api && node --run serve", "cd packages/lyricova && node --run start -- -p $LYRICOVA_PORT", "cd packages/jukebox && node --run prestart && node --run start -- -p $JUKEBOX_PORT"]


##############################################################################
# Stage: host-build (SECONDARY) - the legacy bind-mount workflow.
#
# Provisions runtime OS deps only; it does NOT compile the apps or the wasm
# crate. docker-compose's `bindmount` profile mounts the repo at /app and runs
# the same supervisor, so the container serves artifacts built on the HOST
# (`npm ci && npm run build`). Jukebox's `prestart` hook verifies those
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

# The API serves the built OpenAPI document, not the annotated TypeScript.
# Fonts and the OG background are still read directly from src/.
COPY --from=builder /app/packages/api/dist ./packages/api/dist
COPY --from=builder /app/packages/api/openapi.json /app/packages/api/schema.graphql ./packages/api/
COPY --from=builder /app/packages/api/src/fonts ./packages/api/src/fonts
COPY --from=builder /app/packages/api/src/images ./packages/api/src/images
COPY --from=builder /app/packages/api/drizzle ./packages/api/drizzle

# Everything `node --run db:migrate` needs, so migrations can be applied from the
# published image (`docker compose --profile migrate run --rm migrate`) without
# a source checkout, a Node install, or the dev toolchain on the deploy host.
# The migration SQL + meta/_journal.json arrive with `drizzle/` above; this adds
# the two migration scripts and the source module they import directly.
COPY --from=builder /app/packages/api/scripts/adopt-drizzle-baseline.mjs /app/packages/api/scripts/migrate.mjs ./packages/api/scripts/
COPY --from=builder /app/packages/api/src/drizzle/mysqlPool.ts ./packages/api/src/drizzle/

COPY --from=builder /app/packages/lyricova/.next ./packages/lyricova/.next
COPY --from=builder /app/packages/lyricova/public ./packages/lyricova/public
COPY --from=builder /app/packages/lyricova/next.config.mjs ./packages/lyricova/

COPY --from=builder /app/packages/jukebox/.next ./packages/jukebox/.next
COPY --from=builder /app/packages/jukebox/public ./packages/jukebox/public
COPY --from=builder /app/packages/jukebox/scripts ./packages/jukebox/scripts
COPY --from=builder /app/packages/jukebox/next.config.mjs ./packages/jukebox/
