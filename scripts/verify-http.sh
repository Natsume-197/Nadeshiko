#!/bin/sh
# Local corpus fixture check against 127.0.0.1:5000 only.
# Required: VERIFY_API_KEY, VERIFY_MEDIA_PUBLIC_ID, VERIFY_EVIDENCE,
# VERIFY_EXPECT_SEGMENT_ID, VERIFY_EXPECT_TEXT_JA.
# Optional: VERIFY_EXPECT_SLUG, VERIFY_EXPECT_NAME_EN.
# The key is sent as a header file and is not echoed.
set -eu

: "${VERIFY_API_KEY:?}"
: "${VERIFY_MEDIA_PUBLIC_ID:?}"
: "${VERIFY_EVIDENCE:?}"
: "${VERIFY_EXPECT_SEGMENT_ID:?}"
: "${VERIFY_EXPECT_TEXT_JA:?}"

case "$VERIFY_EVIDENCE" in
  /*) ;;
  *)
    echo 'VERIFY_EVIDENCE must be an absolute path' >&2
    exit 1
    ;;
esac

case "$VERIFY_MEDIA_PUBLIC_ID" in
  *[!A-Za-z0-9_-]*|'')
    echo 'VERIFY_MEDIA_PUBLIC_ID has unexpected characters' >&2
    exit 1
    ;;
esac

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
mkdir -p "$VERIFY_EVIDENCE"
header="$VERIFY_EVIDENCE/authorization.header"
trap 'rm -f "$header"' EXIT
printf 'Authorization: Bearer %s\n' "$VERIFY_API_KEY" > "$header"

curl --noproxy '*' --silent --show-error --fail-with-body --max-time 15 \
  --header @"$header" \
  -D "$VERIFY_EVIDENCE/media-detail.headers" -o "$VERIFY_EVIDENCE/media-detail.json" \
  "http://127.0.0.1:5000/v1/media/$VERIFY_MEDIA_PUBLIC_ID"

node "$root/scripts/verify-http.mjs" media "$VERIFY_EVIDENCE/media-detail.json"

node --input-type=module - "$VERIFY_MEDIA_PUBLIC_ID" "$VERIFY_EVIDENCE/search.request.json" <<'JS'
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
const [mediaPublicId, output] = process.argv.slice(2);
assert.match(mediaPublicId, /^[A-Za-z0-9_-]{12}$/);
writeFileSync(output, JSON.stringify({
  query: { search: '彼女', exactMatch: false },
  take: 1,
  sort: { mode: 'TIME_ASC' },
  filters: { status: ['ACTIVE'], media: { include: [{ mediaPublicId }] }, languages: [] },
  include: ['media'],
}));
JS

curl --noproxy '*' --silent --show-error --fail-with-body --max-time 30 \
  --header @"$header" --header 'Content-Type: application/json' \
  --data-binary @"$VERIFY_EVIDENCE/search.request.json" \
  -D "$VERIFY_EVIDENCE/search.headers" -o "$VERIFY_EVIDENCE/search.json" \
  http://127.0.0.1:5000/v1/search

node "$root/scripts/verify-http.mjs" search "$VERIFY_EVIDENCE/search.json"
