#!/bin/sh
# Install the lefthook pre-push hook. `npm install` does this from `prepare`;
# `npm run setup` calls this too, so a checkout that already installed
# dependencies still gets the hook.
set -e
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
node scripts/install-git-hooks.mjs
