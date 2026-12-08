#!/bin/sh
# Git runs hooks with a minimal PATH, so nvm, mise, and Homebrew are invisible
# and `npm` would not resolve. Prepend the same locations the previous pre-push
# script used, plus the newest installed nvm Node when `nvm use` has not created
# a current shim. Repo binaries (biome, lefthook) come first.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd) || exit 1
# Git for Windows can hand hooks a `C:/...` path; its `:` would split PATH and lose node_modules/.bin.
if command -v cygpath >/dev/null 2>&1; then
  root=$(cygpath -u "$root")
fi

nvm_node() {
  [ -d "$HOME/.nvm/versions/node" ] || return 0
  # shellcheck disable=SC2012
  ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | awk '
    function num(v, a) {
      gsub(/^v/, "", v)
      split(v, a, ".")
      return a[1] * 1000000 + a[2] * 1000 + a[3]
    }
    { score = num($0); if (score > best) { best = score; line = $0 } }
    END { if (line) print line }
  '
}

nvm_bin=""
latest=$(nvm_node)
if [ -n "$latest" ]; then
  nvm_bin="$HOME/.nvm/versions/node/$latest/bin"
fi

export PATH="$root/node_modules/.bin:$HOME/.local/share/mise/shims:${nvm_bin:+$nvm_bin:}$HOME/.nvm/current/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
exec "$@"
