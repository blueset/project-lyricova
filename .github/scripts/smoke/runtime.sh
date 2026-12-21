#!/usr/bin/env bash
set -euo pipefail

: "${IMAGE_REF:?Set IMAGE_REF to a locally loaded runtime image}"
cd "$(dirname "$0")"
expected_node=$(cat ../../../.nvmrc)

# Feed the probes over stdin so imports resolve from the image's workspace,
# without copying or mounting the checkout over the packaged application.
run_module() {
  echo "Running $2 in $1"
  docker run --rm --pull never -i --network none -w "$1" "$IMAGE_REF" \
    node --input-type=module < "$2"
}

echo "Testing $IMAGE_REF"
docker image inspect --format '{{.Id}} size={{.Size}}' "$IMAGE_REF"

echo '--- runtime inventory and offline media round trip ---'
docker run --rm --pull never -i --network none -e EXPECTED_NODE="v$expected_node" \
  "$IMAGE_REF" sh -s < inventory.sh
run_module /app/packages/api media.mjs

echo '--- glyph-renderer artifacts (jukebox prestart hook) ---'
docker run --rm --pull never --network none -w /app/packages/jukebox "$IMAGE_REF" \
  node scripts/ensure-glyph-renderer.mjs --check

echo '--- compiled entrypoints, runtime assets and migration files ---'
docker run --rm --pull never --network none -w /app/packages/api "$IMAGE_REF" \
  node --check dist/admin/index.js
run_module /app artifacts.mjs

echo '--- production dependency resolution ---'
run_module /app/packages/api dependencies.mjs
