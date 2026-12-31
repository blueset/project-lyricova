# syntax=docker/dockerfile:1

# Project Lyricova image, built in stages:
#
#   manifests  - unmodified workspace manifests for both npm installs.
#   media-build - compile the MeCab dictionary; install ja-furigana and yt-dlp.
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

FROM denoland/deno:bin-2.9.10@sha256:dcadea25f8b10026c9242f00d966e51563ef3adaee5d25cc9d2ae416835980c6 AS deno

FROM scratch AS dictionary-sources
ADD --checksum=sha256:65335eea9ba75cdcf9707b0a4727db95df1b359073377674939fb27a7c96c673 \
    https://codeload.github.com/neologd/mecab-ipadic-neologd/tar.gz/abc61e33d8be3d0ead202e6b1df064c72d5ccf11 /neologd.tar.gz
ADD --checksum=sha256:b62f527d881c504576baed9c6ef6561554658b175ce6ae0096a60307e49e3523 \
    https://deb.debian.org/debian/pool/main/m/mecab-ipadic/mecab-ipadic_2.7.0-20070801+main.orig.tar.gz /ipadic.tar.gz

# ja-furigana reads furigana, with MeCab as a second opinion. Its releases have a
# program for each architecture and a separate dictionary.
FROM scratch AS ja-furigana-amd64
ADD --checksum=sha256:93cd317b22b884b4702e11abf2e9752be511c109e1a0865a585ecb48e08a0a93 \
    https://github.com/RyuuNeko1107/ja-furigana/releases/download/v0.7.0/furigana-v0.7.0-x86_64-unknown-linux-gnu.tar.gz /program.tar.gz

FROM scratch AS ja-furigana-arm64
ADD --checksum=sha256:32bea45e29990e20c313949602ddba5859bafb6c4a5ae5167f35189261774744 \
    https://github.com/RyuuNeko1107/ja-furigana/releases/download/v0.7.0/furigana-v0.7.0-aarch64-unknown-linux-gnu.tar.gz /program.tar.gz

FROM ja-furigana-${TARGETARCH} AS ja-furigana-sources
ADD --checksum=sha256:5d475b180112a80f6ae81443273d50b05455c2d032eca6ef415cd1bbe85f1603 \
    https://github.com/RyuuNeko1107/ja-furigana-dict/releases/download/v2026.12.28.1/furigana-dict-v2026.12.28.1.tar.gz /dictionary.tar.gz
# The dictionary has the same license, and brings the notices of its sources.
ADD --checksum=sha256:65e659cdc62cfab96fdfcd3cdeba3de1a7f1a97b8f261e4de66c7c1059a92a9e \
    https://raw.githubusercontent.com/RyuuNeko1107/ja-furigana/v0.7.0/LICENSE /LICENSE
ADD --checksum=sha256:228bd5a3e6a32d822394911d948f4a971623513510e459b0fbc6fd940a14c92f \
    https://raw.githubusercontent.com/RyuuNeko1107/ja-furigana/v0.7.0/NOTICE.md /NOTICE.md

FROM node:26.15.1-trixie@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21 AS node-base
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
    make curl xz-utils file python3 python3-venv libharfbuzz-bin \
    && rm -rf /var/lib/apt/lists/*

# Seed the expected IPADIC archive and omit -n: that flag updates to git HEAD.
RUN --network=none --mount=type=bind,from=dictionary-sources,target=/mnt/dicts \
    mkdir -p /tmp/neologd/build && \
    tar -xzf /mnt/dicts/neologd.tar.gz --strip-components=1 -C /tmp/neologd && \
    cp /mnt/dicts/ipadic.tar.gz /tmp/neologd/build/mecab-ipadic-2.7.0-20070801.tar.gz && \
    /tmp/neologd/bin/install-mecab-ipadic-neologd -a -y -u -p /usr/local/share/mecab-ipadic-neologd && \
    test -s /usr/local/share/mecab-ipadic-neologd/sys.dic && \
    rm -rf /tmp/neologd

# The program looks for its dictionary in data/ next to itself. Only speech needs
# the accent tables, but the notices with them also cover other entries. The last
# command fails if the dictionary isn't found, as the first word is in no other.
RUN --network=none --mount=type=bind,from=ja-furigana-sources,target=/mnt/ja-furigana \
    mkdir -p /opt/ja-furigana/data && \
    cd /opt/ja-furigana && \
    install -m 644 /mnt/ja-furigana/LICENSE /mnt/ja-furigana/NOTICE.md . && \
    tar -xzf /mnt/ja-furigana/program.tar.gz --no-same-owner && \
    tar -xzf /mnt/ja-furigana/dictionary.tar.gz --no-same-owner \
      --strip-components=1 --exclude="core/accent/*.toml" -C data && \
    ln -s /opt/ja-furigana/furigana /usr/local/bin/furigana && \
    echo "灰桜の道" | furigana lookup --batch --mode ruby | grep -Fx "{灰桜|はいざくら}の{道|みち}"

COPY --from=deno /deno /usr/local/bin/deno
RUN --mount=type=bind,source=docker/requirements.txt,target=/tmp/requirements.txt \
    python3 -m venv /opt/yt-dlp && \
    /opt/yt-dlp/bin/pip install --no-cache-dir --only-binary=:all: -r /tmp/requirements.txt && \
    /opt/yt-dlp/bin/pip check && \
    /opt/yt-dlp/bin/python -m pip uninstall --yes pip && \
    ln -s /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp

COPY mecabrc /etc/
COPY packages/api/mecabUserDict/CustomDictWeightedCombined.dic ./packages/api/mecabUserDict/

ENV YTDLP_PATH=/usr/local/bin/yt-dlp MUTAGEN_PYTHON=/opt/yt-dlp/bin/python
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

# npm installs hog and hog-worker together from the locked platform package.
RUN --network=none HOG_NO_TELEMETRY=1 HOG_NO_UPDATE_CHECK=1 ./node_modules/.bin/hog --version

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

# hog cannot infer the release from Git inside the build context.
ARG SOURCE_COMMIT=""
# PostHog project id. Not a secret (it is just an identifier), so a plain ARG.
ARG POSTHOG_ENV_ID=""
ENV SOURCE_COMMIT=${SOURCE_COMMIT} \
    POSTHOG_ENV_ID=${POSTHOG_ENV_ID}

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
# Turbo caches the native Next and TypeScript maps. Only the post-cache hog
# step injects chunk IDs, uploads for SOURCE_COMMIT and deletes the maps.
RUN --mount=type=secret,id=turbo_token,env=TURBO_TOKEN \
    --mount=type=secret,id=posthog_api_key,env=POSTHOG_API_KEY \
    set -eu; \
    export TURBO_TEAM; \
    if [ -n "${POSTHOG_API_KEY:-}" ]; then \
    : "${POSTHOG_ENV_ID:?Set POSTHOG_ENV_ID for sourcemap uploads}"; \
    : "${SOURCE_COMMIT:?Set SOURCE_COMMIT for sourcemap uploads}"; \
    export POSTHOG_SOURCEMAPS=1; \
    echo "PostHog sourcemap upload enabled (release ${SOURCE_COMMIT})"; \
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
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS serve-base
WORKDIR /app
ARG FFMPEG_VERSION
ARG MECAB_VERSION
ARG IPADIC_VERSION
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --only-upgrade \
      '?and(?installed,?upgradable,?codename(^trixie-security$))' && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates libatomic1 libstdc++6 procps python3 tzdata libharfbuzz-bin \
      mecab=${MECAB_VERSION} mecab-ipadic-utf8=${IPADIC_VERSION} ffmpeg=${FFMPEG_VERSION} && \
    rm -rf /var/lib/apt/lists/*

# Copy the same Node executable as the build, without npm, Corepack or Yarn.
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=node-base /usr/local/LICENSE /usr/local/share/doc/node/LICENSE
COPY --from=node-base /usr/local/bin/docker-entrypoint.sh /usr/local/bin/
COPY --from=deno /deno /usr/local/bin/deno
COPY --from=media-build /opt/yt-dlp /opt/yt-dlp
COPY --from=media-build /opt/ja-furigana /opt/ja-furigana
RUN ln -s /opt/yt-dlp/bin/yt-dlp /opt/ja-furigana/furigana /usr/local/bin/
COPY --from=media-build /usr/local/share/mecab-ipadic-neologd /usr/local/share/mecab-ipadic-neologd
COPY --from=media-build /etc/mecabrc /etc/
COPY --from=media-build /app/packages/api/mecabUserDict/ /app/packages/api/mecabUserDict/

ENV NODE_ENV=production YTDLP_PATH=/usr/local/bin/yt-dlp MUTAGEN_PYTHON=/opt/yt-dlp/bin/python MUSIC_FILES_PATH=/var/music/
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

# Segment.useDefault() uses the standard dictionaries, not the optional
# Jieba and OpenCC corpora bundled in segment-dict (~30 MB).
COPY --from=prod-deps \
    --exclude=node_modules/segment-dict/dict/jieba-js \
    --exclude=node_modules/segment-dict/dict/nodejieba \
    --exclude=node_modules/segment-dict/dict/opencc \
    --exclude=node_modules/segment-dict/dict/segment/jieba \
    /app ./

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
COPY --from=builder /app/packages/api/build/scalar ./packages/api/build/scalar
COPY --from=builder /app/packages/api/scripts/write-media-tag.py ./packages/api/scripts/
COPY --from=builder /app/packages/api/src/fonts ./packages/api/src/fonts
COPY --from=builder /app/packages/api/src/images ./packages/api/src/images
COPY --from=builder /app/packages/api/drizzle ./packages/api/drizzle

# Everything `node --run db:migrate` needs, so migrations can be applied from the
# published image (`docker compose --profile migrate run --rm migrate`) without
# a source checkout, a Node install, or the dev toolchain on the deploy host.
# The migration SQL + meta/_journal.json arrive with `drizzle/` above; this adds
# the two migration scripts and the source modules they import directly.
COPY --from=builder /app/packages/api/scripts/adopt-drizzle-baseline.mjs /app/packages/api/scripts/migrate.mjs ./packages/api/scripts/
COPY --from=builder /app/packages/api/src/drizzle/mysqlPool.ts ./packages/api/src/drizzle/
COPY --from=builder /app/packages/api/src/utils/loadEnv.ts ./packages/api/src/utils/

COPY --from=builder /app/packages/lyricova/.next ./packages/lyricova/.next
COPY --from=builder /app/packages/lyricova/public ./packages/lyricova/public
COPY --from=builder /app/packages/lyricova/next.config.mjs ./packages/lyricova/

COPY --from=builder /app/packages/jukebox/.next ./packages/jukebox/.next
COPY --from=builder /app/packages/jukebox/public ./packages/jukebox/public
COPY --from=builder /app/packages/jukebox/scripts ./packages/jukebox/scripts
COPY --from=builder /app/packages/jukebox/next.config.mjs ./packages/jukebox/
