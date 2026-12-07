#!/bin/sh
# CI's frontend typecheck is `npm run typecheck --workspace frontend` after
# `nuxi prepare`. `npm ci --ignore-scripts` skips the postinstall that normally
# prepares `.nuxt`, so CI prepares it explicitly. A local install already did
# that; prepare here only when the generated tsconfig is missing, because
# vue-tsc fails on every auto-import without it.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd) || exit 1
cd "$root"

if [ ! -f frontend/.nuxt/tsconfig.json ]; then
  echo "Preparing Nuxt types (frontend/.nuxt is missing)."
  npm exec --workspace frontend -- nuxi prepare
fi

npm run typecheck --workspace frontend
