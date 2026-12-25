#!/bin/sh
# Fails when the API breaks what docs/stability.md promises.
# Usage: sh .github/scripts/api-compatibility.sh [older openapi.json]
set -eu
cd "$(dirname "$0")/../.."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 755 "$work"

if [ $# -gt 0 ]; then
  cp "$1" "$work/before.json"
else
  tag=$(git ls-remote --tags --refs --sort=-version:refname origin 'v1.*' |
    sed 's|.*refs/tags/||' | grep -v -- - | head -n 1)
  if [ -z "$tag" ]; then
    echo "There is no 1.x release yet."
    exit 0
  fi
  echo "Comparing with $tag"
  git fetch --quiet --depth=1 origin "refs/tags/$tag:refs/tags/$tag"
  git show "$tag:docs/openapi.json" >"$work/before.json"
fi
cp docs/openapi.json "$work/after.json"
chmod 644 "$work"/*.json

# Only the dashboard and the player make the requests that are left out.
docker run --rm -v "$work:/work:ro" tufin/oasdiff:v1.46.0 breaking \
  /work/before.json /work/after.json --fail-on ERR \
  --unmatch-path '^/(v1/auth|v1/videos/\{id\}/preview|play|keys|logos)'
