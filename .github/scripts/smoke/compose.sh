#!/usr/bin/env bash
set -euo pipefail

: "${IMAGE_REF:?Set IMAGE_REF to a locally loaded runtime image}"
docker image inspect "$IMAGE_REF" > /dev/null
scripts=$(cd "$(dirname "$0")" && pwd)
root="$scripts/../../.."

# Never reuse a developer's DB connection, Compose project or deployment .env.
unset DB_URI MYSQL_DATABASE MYSQL_USER MYSQL_PASSWORD MYSQL_ROOT_PASSWORD MYSQL_COLLATION
export TZ=UTC LYRICOVA_IMAGE="$IMAGE_REF" LYRICOVA_PULL_POLICY=never
project="lyricova-smoke-$(openssl rand -hex 8)"
secret=$(openssl rand -hex 32)
tmp=$(mktemp -d)
cd "$tmp"
workdir=$PWD

compose() {
  docker compose --project-name "$project" --project-directory "$workdir" \
    --env-file "$workdir/.env" --profile migrate \
    -f "$root/docker-compose.yml" -f "$root/docker-compose.mysql-key.yml" \
    -f "$scripts/compose.override.yml" "$@"
}

cleanup() {
  local status=$?
  compose down --volumes || status=$?
  cd "$scripts"
  rm -f -- "$workdir"/{.env,mysql-public-key.pem,feed.xml,glyph.wasm}
  rmdir "$workdir"
  exit "$status"
}
trap cleanup EXIT

cat > .env <<EOF
BETTER_AUTH_SECRET=$secret
AUTH_ALLOWED_HOSTS=localhost:8083,127.0.0.1:59742,127.0.0.1:58532
TELEMETRY_ENABLED=false
NEXT_TELEMETRY_DISABLED=1
EOF

compose up -d --wait --wait-timeout 180 mysql
compose cp mysql:/var/lib/mysql/public_key.pem ./mysql-public-key.pem
compose run --rm --no-deps --pull never migrate

# The baseline guard can warm the account cache for the migrator. Require
# full TCP authentication independently in the migrator and the API.
compose stop mysql
compose up -d --wait --wait-timeout 180 mysql
compose run --rm --no-deps --pull never migrate node scripts/migrate.mjs
compose stop mysql
compose up -d --wait --wait-timeout 180 mysql
compose up -d --no-deps --pull never lyricova

# The feed needs a real API query; the WASM route needs jukebox prestart.
curl -fsS --retry 15 --retry-all-errors --retry-delay 2 --max-time 10 \
  http://127.0.0.1:59742/feed -o feed.xml
grep -q '<rss' feed.xml
curl -fsS --retry 15 --retry-all-errors --retry-delay 2 --max-time 10 \
  http://127.0.0.1:58532/api/glyph-renderer/wasm -o glyph.wasm
node "$scripts/http.mjs"
compose exec -T -w /app/packages/api lyricova node dist/admin/index.js user list --json
