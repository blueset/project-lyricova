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

## Refreshing build inputs

The devcontainer builds the `toolchain` stage. It shares the runtime's
`/usr/local/bin/yt-dlp`, Deno, FFmpeg and MeCab dictionaries, but includes
rustup for local development. The final image uses the npm-locked process
supervisor and needs neither the Rust toolchain nor downloaded WASM tools.

Dependabot checks npm, Cargo, Actions, Docker, Compose and the Python
requirements weekly. Review the full commit behind each action tag and keep
the Node image in sync with `.nvmrc`. Update the media package versions in
`Dockerfile` when Bookworm security revisions replace them. A fresh base
build also applies security updates to installed Debian packages; these are
not frozen to the date of the Node image. The yt-dlp `pin` and `pin-curl-cffi`
extras select the publisher's matching dependencies; the runtime venv
does not keep the installer tools.
For a dictionary update, verify both source archives, update the SHA-256
pins and keep the dictionary build offline. For Rust and WASM see the
[glyph tool update procedure](../packages/glyph-renderer/README.md#updating-the-build-tools).

The image smoke test logs the local image ID and runtime versions, exercises
Japanese segmentation and a synthetic MP3 download without network access,
and verifies jukebox prestart. The PR job also reports known package advisories
with Grype. Findings are for review, not an automatic release blocker; an
incomplete scan fails the job. The registry digest is recorded by `docker push`
only on publication.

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

`POSTHOG_API_KEY` is the only real credential, and it is passed as a **BuildKit
secret**, never a build arg — build args are stored in the image config and can
be read back with `docker history` by anyone who can pull the (public) image.
Everything else is a `NEXT_PUBLIC_*`-style identifier that is shipped to the
browser anyway, which is why those are repository _variables_ rather than
secrets. Any of them left unset simply disables that integration; the build
still succeeds.

The workflow also passes `SOURCE_COMMIT=${{ github.sha }}`. PostHog normally
infers the release version from git, but `.git` is excluded from the Docker
build context, so without this the upload silently succeeds with no release
attached and stack traces stay unmapped.

PostHog processing is deliberately outside Turbo's cacheable package tasks.
The two Next builds generate source maps with the PostHog CLI in dry-run mode,
and the API compiler emits its normal maps. Turbo caches those complete,
pre-upload artifacts. The root post-build script then injects/uploads all three
releases using `SOURCE_COMMIT` and deletes the maps before the runtime stage is
assembled. A Remote Cache hit therefore skips compilation without skipping a
per-commit release upload.

To build locally with the same wiring:

```bash
POSTHOG_API_KEY=phx_... SOURCE_COMMIT=$(git rev-parse HEAD) \
  docker compose --profile build build lyricova-build
```
