#!/bin/sh
# Anonymous local Playwright run. Forces a loopback base URL and clears the
# variables that make global teardown delete accounts or that retarget staging.
# Usage: scripts/verify-anonymous-playwright.sh <e2e/specs/file.spec.ts> <absolute-evidence-dir> <name>
set -eu

spec=${1:?spec path under frontend, e.g. e2e/specs/about.spec.ts}
evidence=${2:?absolute evidence directory}
name=${3:?output name, e.g. about}

case "$evidence" in
  /*) ;;
  *)
    echo 'evidence directory must be an absolute path outside the checkout' >&2
    exit 1
    ;;
esac

case "$spec" in
  e2e/*) ;;
  *)
    echo 'spec must be a path under e2e/' >&2
    exit 1
    ;;
esac

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root/frontend"

export E2E_BASE_URL=http://127.0.0.1:4173
export E2E_USER_PASSWORD=
export E2E_SMOKE=
export E2E_RATE_LIMIT_BYPASS_SECRET=
export E2E_CI_BYPASS_SECRET=

node "$root/scripts/check-anonymous-verify-env.mjs"
mkdir -p "$evidence"

set +e
PLAYWRIGHT_JSON_OUTPUT_FILE="$evidence/$name.json" \
  npx --no-install playwright test --config=e2e/playwright.config.ts \
  "$spec" --project=chromium \
  --workers=1 --retries=0 --trace=on --reporter=line,json \
  --output="$evidence/playwright-$name"
result=$?
set -e
printf '%s\n' "$result" > "$evidence/$name.exit"
exit "$result"
