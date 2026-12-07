#!/bin/sh
# Same drift check as .github/workflows/checks.yml's codegen job: regenerate,
# then fail if the generated trees differ from what is committed. CI uses
# `git add --intent-to-add` in a throwaway checkout. Doing that here would leave
# intent-to-add entries in the developer's index, so the comparison uses a
# temporary index instead. The result is the same: untracked generated files
# count, and a clean tree passes.
#
# A jj checkout cannot use that diff. `git diff` sees the whole working-copy
# commit, so generation looks dirty even when it changed nothing. Snapshot the
# jj diff before and after; identical output means generation was idempotent.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd) || exit 1
cd "$root"

paths="backend/docs/generated backend/generated frontend/server/utils/generated packages/nadeshiko-sdk/generated"
stale="Generated code is stale. Run 'npm run generate:api --workspace backend', 'npm run generate:auth-spec --workspace backend', and 'npm run sdk:codegen', then commit the result."

use_jj=0
if command -v jj >/dev/null 2>&1 && jj root >/dev/null 2>&1; then
  use_jj=1
fi

generated_diff() {
  # shellcheck disable=SC2086
  jj diff --git -- $paths
}

generate() {
  npm run generate:api --workspace backend
  npm run generate:auth-spec --workspace backend || {
    echo "SDK spec generation failed. generate:auth-spec starts better-auth and needs the local Postgres from 'npm run setup'." >&2
    echo "git push --no-verify skips this hook." >&2
    exit 1
  }
  npm run sdk:codegen
}

if [ "$use_jj" -eq 1 ]; then
  before=$(mktemp)
  after=$(mktemp)
  trap 'rm -f "$before" "$after"' EXIT
  generated_diff >"$before"
  generate
  generated_diff >"$after"
  cmp -s "$before" "$after" || {
    echo "$stale" >&2
    exit 1
  }
  exit 0
fi

generate

tmp_index=$(mktemp -u)
trap 'rm -f "$tmp_index"' EXIT
export GIT_INDEX_FILE=$tmp_index
git read-tree HEAD
# shellcheck disable=SC2086
git add --intent-to-add -- $paths
# shellcheck disable=SC2086
if ! git --no-pager diff --exit-code -- $paths; then
  echo "$stale" >&2
  exit 1
fi
