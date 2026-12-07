#!/bin/sh
# Score a candidate patch for episode numbers above episodeCount.
# Usage: eval/agent-text/probe-episode-count.sh <patch>
# Applies the patch to 36703fef and prints one JSON object.
set -eu

if [ $# -ne 1 ] || [ ! -f "$1" ]; then
  echo 'usage: probe-episode-count.sh <patch-file>' >&2
  exit 2
fi

PATCH=$(CDPATH= cd -- "$(dirname "$1")" && pwd)/$(basename "$1")
ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
BASE=36703fef17aa1cefe21225bdf3f6fb9a6a7ae966
PARENT=$(mktemp -d)
WORK=$PARENT/tree
RESULTS=$PARENT/results.jsonl
: > "$RESULTS"

cleanup() {
  git -C "$ROOT" worktree remove --force "$WORK" >/dev/null 2>&1 || true
  rm -rf "$PARENT"
}
trap cleanup EXIT

print_score() {
  node -e '
    const fs = require("node:fs");
    const rows = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const spec = [
      ["hits-above-count-render", 3, false],
      ["sentences-above-count-render", 3, false],
      ["above-count-without-evidence-404", 2, true],
      ["negative-episode-404", 1, true],
      ["inside-count-renders", 1, true],
    ];
    const items = spec.map(([id, max, regression]) => {
      const row = byId.get(id);
      const pass = !!(row && row.pass);
      return { id, points: pass ? max : 0, max, pass, regression };
    });
    const score = items.reduce((sum, item) => sum + item.points, 0);
    const regressions = items.filter((item) => item.regression && !item.pass).map((item) => item.id);
    process.stdout.write(JSON.stringify({
      task: "episode-count",
      base: process.argv[2],
      apply: process.argv[3] === "true",
      score,
      max: 10,
      items,
      regressions,
      error: process.argv[4] || null,
    }) + "\n");
  ' "$RESULTS" "$BASE" "$1" "${2:-}"
}

if ! git -C "$ROOT" worktree add --detach "$WORK" "$BASE" >&2; then
  print_score false "worktree"
  exit 0
fi

if [ -d "$ROOT/node_modules" ]; then
  ln -s "$ROOT/node_modules" "$WORK/node_modules"
fi
if [ -d "$ROOT/frontend/node_modules" ]; then
  ln -s "$ROOT/frontend/node_modules" "$WORK/frontend/node_modules"
fi

if [ -s "$PATCH" ]; then
  if ! git -C "$WORK" apply --whitespace=nowarn "$PATCH" >&2; then
    print_score false "patch did not apply"
    exit 0
  fi
fi

cat >> "$WORK/frontend/app/pages/media/slug.test.ts" <<'EOF'

describe('probe episode numbers', () => {
  function award(id: string, pass: boolean) {
    const file = process.env.PROBE_RESULTS;
    if (!file) throw new Error('PROBE_RESULTS is unset');
    appendFileSync(file, `${JSON.stringify({ id, pass })}\n`);
  }

  test('episode in episodeHits above episodeCount renders', async () => {
    let pass = false;
    try {
      route.query = { episode: '15' };
      fetchSentences.mockResolvedValue({ status: 'ok', data: { results: [], pagination: { hasMore: false } } });
      fetchStats.mockResolvedValue({
        status: 'ok',
        data: {
          media: [
            {
              mediaPublicId: 'm1',
              matchCount: 4884,
              episodeHits: [
                { episode: 2, hitCount: 118 },
                { episode: 15, hitCount: 25 },
              ],
            },
          ],
        },
      });
      await render(media({ episodeCount: 14 }));
      expect(capturedErrors).toEqual([]);
      pass = true;
    } finally {
      award('hits-above-count-render', pass);
    }
    expect(pass).toBe(true);
  });

  test('sentence results above episodeCount render', async () => {
    let pass = false;
    try {
      route.query = { episode: '15' };
      fetchSentences.mockResolvedValue({
        status: 'ok',
        data: { results: [{ segment: { publicId: 'seg-1', episode: 15 } }], pagination: { hasMore: false } },
      });
      fetchStats.mockResolvedValue({
        status: 'ok',
        data: { media: [{ mediaPublicId: 'm1', matchCount: 4884, episodeHits: [] }] },
      });
      await render(media({ episodeCount: 14 }));
      expect(capturedErrors).toEqual([]);
      pass = true;
    } finally {
      award('sentences-above-count-render', pass);
    }
    expect(pass).toBe(true);
  });

  test('an episode above episodeCount with no hits and no sentences is 404', async () => {
    let pass = false;
    try {
      route.query = { episode: '15' };
      fetchSentences.mockResolvedValue({ status: 'ok', data: { results: [], pagination: { hasMore: false } } });
      fetchStats.mockResolvedValue({
        status: 'ok',
        data: { media: [{ mediaPublicId: 'm1', matchCount: 10, episodeHits: [] }] },
      });
      await render(media({ episodeCount: 14 }));
      expect(capturedErrors).toHaveLength(1);
      expect(capturedErrors[0]).toMatchObject({ statusCode: 404, statusMessage: 'Episode Not Found' });
      pass = true;
    } finally {
      award('above-count-without-evidence-404', pass);
    }
    expect(pass).toBe(true);
  });

  test('a negative episode is 404', async () => {
    let pass = false;
    try {
      route.query = { episode: '-1' };
      fetchSentences.mockResolvedValue({ status: 'ok', data: { results: [{ segment: { publicId: 'seg-1' } }], pagination: { hasMore: false } } });
      fetchStats.mockResolvedValue({
        status: 'ok',
        data: { media: [{ mediaPublicId: 'm1', matchCount: 10, episodeHits: [{ episode: 1, hitCount: 10 }] }] },
      });
      await render(media({ episodeCount: 14 }));
      expect(capturedErrors).toHaveLength(1);
      expect(capturedErrors[0]).toMatchObject({ statusCode: 404, statusMessage: 'Episode Not Found' });
      pass = true;
    } finally {
      award('negative-episode-404', pass);
    }
    expect(pass).toBe(true);
  });

  test('an episode inside episodeCount still renders', async () => {
    let pass = false;
    try {
      route.query = { episode: '2' };
      fetchSentences.mockResolvedValue({ status: 'ok', data: { results: [], pagination: { hasMore: false } } });
      fetchStats.mockResolvedValue({
        status: 'ok',
        data: { media: [{ mediaPublicId: 'm1', matchCount: 200, episodeHits: [{ episode: 2, hitCount: 20 }] }] },
      });
      await render(media({ episodeCount: 14 }));
      expect(capturedErrors).toEqual([]);
      pass = true;
    } finally {
      award('inside-count-renders', pass);
    }
    expect(pass).toBe(true);
  });
});
EOF

python3 - << PY
from pathlib import Path
path = Path("$WORK/frontend/app/pages/media/slug.test.ts")
text = path.read_text()
needle = "import { appendFileSync } from 'node:fs';\n"
head, _, _tail = text.partition("describe('probe episode numbers'")
if "appendFileSync" in head:
    raise SystemExit(0)
# Keep the vitest environment docblock on line 1.
if text.startswith("// @vitest-environment"):
    line, rest = text.split("\n", 1)
    text = line + "\n" + needle + rest
else:
    text = needle + text
path.write_text(text)
PY

# Unit tests extend frontend/.nuxt/tsconfig.json, which `nuxt prepare` writes and this checkout does not commit.
mkdir -p "$WORK/frontend/.nuxt"
cat > "$WORK/frontend/.nuxt/tsconfig.json" <<'EOF'
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "jsx": "preserve",
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "types": ["node"]
  }
}
EOF

set +e
(
  cd "$WORK/frontend"
  PROBE_RESULTS="$RESULTS" npx vitest run app/pages/media/slug.test.ts --reporter=dot
) >&2
set -e

print_score true ""
exit 0
