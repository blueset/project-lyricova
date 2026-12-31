# Container publishing (GitHub Actions)

`.github/workflows/publish-container.yml` builds the `runtime` image on every
push to `master` (and on manual dispatch), smoke-tests it, then pushes it to
`ghcr.io/<owner>/<repo>:nightly` plus an immutable `sha-<short>` tag. GHCR
storage and bandwidth are free for public packages.

On pull requests that change the Docker build inputs listed in the workflow
(including npm and Cargo dependency files), a separate **read-only** job
builds `runtime` and runs the same smoke tests. It loads the candidate only
on the runner: no registry login, image push, cache writes, or release
secrets. Use the PR check for pre-merge validation, not manual dispatch,
which publishes an image.

## Runtime image upgrade

The published and bind-mount images use Debian 13 slim with the same Node 26
executable as the builder, FFmpeg 7.1 and Python 3.13. They do not include
npm, npx, Corepack, or the compiler toolchain. The devcontainer still has
the full build tools.

Switching from the Node 24 image to Node 26 only requires replacing the app
container. The host Node version does not matter for the published image.
For the `bindmount` profile, switch the host to the version in `.nvmrc` and
run `npm ci && npm run build` before starting the new image.

Before adopting this image, update any deployment's local Compose copy:
the `migrate` service uses `command: ["node", "--run", "db:migrate"]` with
`working_dir: /app/packages/api`. This command is compatible with the
previous Node 24 image. The operator command `docker compose --profile
migrate run --rm migrate` is unchanged. The switch itself needs no database
migration, but newer code can: run that command **before** replacing the app.
Remove any custom startup command that calls npm so the image can run its
default supervisor, including the explicit jukebox prestart check.

For non-TLS MySQL with the public-key overlay, check the **effective**
configuration from the deployment directory before recreating the app.
`config -q` alone also succeeds without the overlay. This checks the command
and both read-only mounts without printing the database URI:

```bash
docker compose --profile migrate config --format json | jq -e '
  .services as $s |
  ($s.migrate.command == ["node", "--run", "db:migrate"]) and
  ([$s.lyricova, $s.migrate] | all(
    .environment.MYSQL_SERVER_PUBLIC_KEY_FILE == "/run/lyricova/mysql-public-key.pem" and
    any(.volumes[]?; .target == "/run/lyricova/mysql-public-key.pem" and .read_only)
  ))'
```

After pulling the selected app image, use `docker compose up -d --no-deps
lyricova` to leave MySQL alone. Check `/feed`, `/api/glyph-renderer/wasm`
on the jukebox, and playback of a known track. Keep the previous image
reference for an app-only rollback.

## Persistent API audit logs

All three app variants use the same project-scoped `audit_logs` volume,
not the music directory, a web root or the checkout. Keep the Compose project
name stable. **Do not use `down -v` or prune this volume.** Restrict Docker
access and keep backups private: the JSON logs include authentication events
with user IDs, IP addresses and user agents. This is the existing Winston log,
including its other API messages, 10 MiB rotation and five-file limit.

For a new installation no import is needed. The API creates `AUDIT_LOG_DIR`
with mode `0700` and new files with `0600` (stock image UID:GID `0:0`).
It checks creation, deletion and append access before serving. Outside Compose
set this variable in the environment or API `.env` to a dedicated, private
directory owned by the API user, outside any served tree. Unset, `debug.log`
stays in the API working directory.

### One-time upgrade from container-local logs

For a checkout with an existing `docker-compose.override.yml`, use Bash in
the deployment directory. Set `release` to the **full published merge SHA**
containing this change. Keep the same project and both Compose files throughout.
The base Compose file was unchanged from `bc8fbd45` through `9fca647a`.
Do not replace the local override, `.env` or MySQL key. No migration is needed.

```bash
set -euo pipefail
umask 077
: "${release:?Set release to the published merge SHA}"
dc() { docker compose -f docker-compose.yml -f docker-compose.override.yml "$@"; }
old=$(dc ps -q lyricova)
test -n "$old"
previous=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$old")
test "${#previous}" = 40
backup=$(mktemp -d "$HOME/lyricova-audit.XXXXXXXX")
echo "Private backup: $backup"
printf '%s\n' "$previous" > "$backup/previous"
printf '%s\n' "$old" > "$backup/container"
git diff --quiet HEAD -- docker-compose.yml
git fetch origin master
git merge --ff-only --no-overwrite-ignore "$release"
test "$(git rev-parse HEAD)" = "$release"
test "$(dc ps -q lyricova)" = "$old"
export LYRICOVA_IMAGE="ghcr.io/blueset/project-lyricova:sha-${release:0:7}"
dc --profile migrate config --format json | jq -e '
  .services as $s |
  ($s.lyricova.environment.AUDIT_LOG_DIR == "/var/log/lyricova/audit") and
  any($s.lyricova.volumes[]; .source == "audit_logs" and
    .target == "/var/log/lyricova" and .type == "volume" and (.read_only != true)) and
  ([$s.lyricova, $s.migrate] | all(
    .environment.MYSQL_SERVER_PUBLIC_KEY_FILE == "/run/lyricova/mysql-public-key.pem" and
    any(.volumes[]?; .target == "/run/lyricova/mysql-public-key.pem" and .read_only)))'
dc pull lyricova
test "$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$LYRICOVA_IMAGE")" = "$release"
dc run --rm -T --no-deps --pull never --entrypoint sh lyricova -ec '
  test "$(id -u):$(id -g)" = 0:0
  install -d -m 700 "$AUDIT_LOG_DIR"
  test -z "$(ls -A "$AUDIT_LOG_DIR")"'
```

The preflight assumes the stock user. If an override changes it, provision
the directory as that numeric UID:GID instead. Stop only the app so the final
copy includes the shutdown flush. If copying fails before `up`, resume with
`docker start "$(cat "$backup/container")"` using the printed backup path.
Never repeat the import into a populated volume.

```bash
dc stop -t 45 lyricova
docker diff "$old" | awk '$1 ~ /^[AC]$/ && $2 ~ /^\/app\/packages\/api\/debug[0-9]*\.log$/ {print $2}' > "$backup/files"
test -s "$backup/files"
while IFS= read -r path; do docker cp "$old:$path" "$backup/"; done < "$backup/files"
chmod 600 "$backup"/debug*.log
dc run --rm -T --no-deps --pull never -v "$backup:/import:ro" --entrypoint sh lyricova -ec '
  test -z "$(ls -A "$AUDIT_LOG_DIR")"
  install -m 600 /import/debug*.log "$AUDIT_LOG_DIR/"'
dc up -d --no-deps --pull never lyricova
dc exec -T lyricova sh -ec 'stat -c "%u:%g %a %s %n" "$AUDIT_LOG_DIR" "$AUDIT_LOG_DIR"/debug*.log'
```

Verify both sites, then sign in and out and check for new events without
publishing log contents. Future replacements only need the usual pull and
`up -d --no-deps`. To roll back, leave the volume and Compose files intact:

```bash
previous=$(cat "$backup/previous")
export LYRICOVA_IMAGE="ghcr.io/blueset/project-lyricova:sha-${previous:0:7}"
dc pull lyricova
dc up -d --no-deps --pull never lyricova
```

The old image ignores `AUDIT_LOG_DIR` and writes to its container layer.
Before replacing it again, stop it and copy those files to a **new** private
backup as above. Keep that interval separately; do not overwrite the volume.

## Refreshing build inputs

The devcontainer builds the `toolchain` stage. It shares the runtime's
`/usr/local/bin/yt-dlp`, Deno, FFmpeg, MeCab dictionaries and ja-furigana, but
includes rustup for local development. The final image uses the npm-locked process
supervisor and needs neither the Rust toolchain nor downloaded WASM tools.

Dependabot checks npm, Cargo, Actions, Docker, Compose and the Python
requirements weekly. Review the full commit behind each action tag and keep
the Node image in sync with `.nvmrc`; the smoke test checks this before
publication. Docker and CI install the exact `packageManager` version from
`package.json` using bundled npm, not Corepack. Update the media package versions in
`Dockerfile` when Trixie security revisions replace them. A fresh base
build also applies security updates to installed Debian packages; these are
not frozen to the date of the Node image. The yt-dlp `pin` and `pin-curl-cffi`
extras select the publisher's matching dependencies; the runtime venv
does not keep the installer tools.
For a dictionary update, verify both source archives, update the SHA-256
pins and keep the dictionary build offline. ja-furigana's program and its
dictionary have separate releases, each with a `.sha256` file. In `Dockerfile`,
change the versions and pins of both, for each architecture, and those of the
two license files. For Rust and WASM see the
[glyph tool update procedure](../packages/glyph-renderer/README.md#updating-the-build-tools).

## Running the container smoke tests locally

From the repository root, use a locally loaded Linux/amd64 `runtime` image.
Neither command builds or publishes an image:

```bash
export IMAGE_REF=project-lyricova:local  # or another already loaded tag
bash .github/scripts/smoke/runtime.sh
bash .github/scripts/smoke/compose.sh
```

Both the PR and publish jobs run [runtime.sh](../.github/scripts/smoke/runtime.sh)
before a possible push. It checks versions, media and lyric edits, jukebox
prestart, packaged assets and production dependencies offline. The runner
feeds the probes to the image over stdin from the appropriate workspace.
Imports therefore resolve against the packaged application, not the host
checkout. `.github/` stays outside the Docker build context.

Only the PR job runs [compose.sh](../.github/scripts/smoke/compose.sh). It
requires Docker Compose 2.24.4 or newer (`!override`), Node.js, OpenSSL,
curl with `--retry-all-errors`, and free loopback ports 59742 and 58532.
It may pull the pinned MySQL image. It runs migrations, checks cold MySQL
connections and starts the default supervisor to exercise both apps, the API
and the admin CLI. It uses a temporary project, `.env`, database and music
volume, not the deployment's settings or music directory. It removes the
project and volumes on exit.

Changes under `.github/scripts/smoke/` trigger the no-publish PR job. The job
also reports known package advisories with Grype. Findings are for review, not
an automatic release blocker; an incomplete scan fails the job. The registry
digest is recorded by `docker push` only on publication.

## Required Remote Cache setup

The publish workflow requires a Vercel Turborepo Remote Cache connection:

1. In the Vercel team, create a **Turborepo CLI OIDC policy** for
   `blueset/project-lyricova`, use the default
   `https://github.com/blueset` audience, and leave the optional branch/workflow
   restrictions blank. During initial rollout, Vercel rejected an otherwise
   matching policy that specified both restrictions with `Not authorized`.
2. Under **Settings → Secrets and variables → Actions → Variables**, add
   `TURBO_TEAM` with the Vercel team slug or ID, `TURBO_AUDIENCE` with the
   policy audience, and `TURBO_POLICY_ID` with the policy's ID.

The workflow grants `id-token: write` and uses
`vercel/setup-turborepo-remote-cache-action` to exchange GitHub's OIDC token for
a short-lived `TURBO_TOKEN`. `docker/build-push-action` forwards that token with
`secret-envs`; the Dockerfile mounts it only on the `npm run build` instruction.
It is never a build argument, image environment variable or layer.

The existing GHCR BuildKit cache remains enabled. It reuses Docker layers,
whereas Turbo Remote Cache restores unchanged workspace outputs after a source
change invalidates the `COPY . .` layer.

## Optional analytics and error tracking

The analytics and error-tracking integrations are wired up only if you
configure the following under **Settings → Secrets and variables → Actions**.
Note carefully which tab each belongs to:

| Name                             | Tab         | Purpose                                                                                                     |
| -------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `TURBO_TEAM`                     | Variables   | **Required.** Vercel team slug or ID used by the OIDC Remote Cache exchange.                                |
| `TURBO_AUDIENCE`                 | Variables   | **Required.** Audience configured on the Vercel Turborepo CLI OIDC policy.                                  |
| `TURBO_POLICY_ID`                | Variables   | **Required.** Selects the exact Vercel Turborepo CLI OIDC policy.                                           |
| `POSTHOG_API_KEY`                | **Secrets** | PostHog _personal_ API key. Enables sourcemap upload so production stack traces resolve.                    |
| `POSTHOG_ENV_ID`                 | Variables   | PostHog project id that sourcemaps are uploaded to.                                                         |
| `NEXT_PUBLIC_POSTHOG_KEY`        | Variables   | Client-side PostHog project key.                                                                            |
| `NEXT_PUBLIC_POSTHOG_HOST`       | Variables   | Optional; defaults to `/ingest`. Leave unset unless you also change the rewrites in both `next.config.mjs`. |
| `NEXT_PUBLIC_CLARITY_PROJECT_ID` | Variables   | Microsoft Clarity project id.                                                                               |

`POSTHOG_API_KEY` is passed as a **BuildKit secret**, never a build argument.
Use a project-scoped key with `error_tracking:write`. Without the key the
image skips uploads. With it, the builder requires both `POSTHOG_ENV_ID` and
`SOURCE_COMMIT` because `.git` is excluded from the build context. The workflow
already supplies the full commit SHA. Browser analytics settings are independent.

The locked `hog` CLI and its worker are builder-only dependencies. The root
build passes a map-generation switch, not the upload key, to Turbo. Next and
TypeScript emit ordinary maps. After Turbo saves or restores those outputs,
`scripts/posthog-sourcemaps.mjs` runs `hog error-tracking process` for
`lyricova-api`, `lyricova-blog` and `lyricova-jukebox`. It binds the symbol sets
to that commit, injects the chunk IDs into the **deployed** JavaScript and
removes public maps. A cache hit still performs the release step. Failed
uploads stop publication.

The uploader uses the PostHog app host (`https://us.posthog.com` by default),
not the browser's `/ingest` proxy. To check a release, compare its commit and
chunk IDs with [PostHog symbol sets](https://us.posthog.com/error_tracking/configuration#selectedSetting=error-tracking-symbol-sets).
The served bundles contain `//# chunkId=…` comments, not downloadable maps.

To build locally with the same wiring:

```bash
# Export POSTHOG_API_KEY and POSTHOG_ENV_ID in the build environment first.
SOURCE_COMMIT=$(git rev-parse HEAD) \
  docker compose --profile build build lyricova-build
```
