#!/bin/sh
# `biome check` for the files in this push. A biome.jsonc edit can make an
# untouched file fail, so that change checks the whole tree, which is what CI's
# `biome ci .` does. Otherwise only the pushed files are checked. Missing paths
# (deletes) are skipped: biome exits non-zero when a path does not exist.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd) || exit 1
cd "$root"

list=$(mktemp)
trap 'rm -f "$list"' EXIT
full=0

for file in "$@"; do
  case "$file" in
    biome.json | biome.jsonc | */biome.json | */biome.jsonc) full=1 ;;
  esac
  case "$file" in
    */generated/* | */generated.next/* | node_modules/* | */node_modules/*) continue ;;
  esac
  if [ -f "$file" ]; then
    printf '%s\n' "$file" >>"$list"
  fi
done

if [ "$full" -eq 1 ]; then
  biome check .
  exit $?
fi

if [ ! -s "$list" ]; then
  exit 0
fi

set --
while IFS= read -r file; do
  set -- "$@" "$file"
  if [ "$#" -ge 80 ]; then
    biome check "$@" || exit $?
    set --
  fi
done <"$list"

if [ "$#" -gt 0 ]; then
  biome check "$@" || exit $?
fi
