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

# vue-tsc needs more than the 2 GB heap Node picks on a 16 GB machine, and dies
# with "JavaScript heap out of memory". A limit already in NODE_OPTIONS wins.
export NODE_OPTIONS="--max-old-space-size=4096${NODE_OPTIONS:+ $NODE_OPTIONS}"
npm run typecheck --workspace frontend
