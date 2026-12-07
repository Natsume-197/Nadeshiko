#!/bin/sh
# Score a candidate patch for multi-sentence difficulty quality.
# Usage: eval/agent-text/probe-sentence-quality.sh <patch>
# Applies the patch to 8ee11bcb and prints one JSON object.
set -eu

if [ $# -ne 1 ] || [ ! -f "$1" ]; then
  echo 'usage: probe-sentence-quality.sh <patch-file>' >&2
  exit 2
fi

PATCH=$(CDPATH= cd -- "$(dirname "$1")" && pwd)/$(basename "$1")
ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
BASE=8ee11bcb64654b32347e71daddbea07d00373d1b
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
      ["three-ends-marginal", 3, false],
      ["two-ends-stay-good", 2, false],
      ["three-short-sentences-marginal", 2, false],
      ["two-short-sentences-stay-good", 1, false],
      ["existing-quality-unchanged", 2, true],
    ];
    const items = spec.map(([id, max, regression]) => {
      const row = byId.get(id);
      const pass = !!(row && row.pass);
      return { id, points: pass ? max : 0, max, pass, regression };
    });
    const score = items.reduce((sum, item) => sum + item.points, 0);
    const regressions = items.filter((item) => item.regression && !item.pass).map((item) => item.id);
    process.stdout.write(JSON.stringify({
      task: "sentence-quality",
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
if [ -d "$ROOT/backend/node_modules" ]; then
  ln -s "$ROOT/backend/node_modules" "$WORK/backend/node_modules"
fi

if [ -s "$PATCH" ]; then
  if ! git -C "$WORK" apply --whitespace=nowarn "$PATCH" >&2; then
    print_score false "patch did not apply"
    exit 0
  fi
fi

cat > "$WORK/backend/tests/services/search/segmentDocument/probeSentenceQuality.test.ts" <<'EOF'
import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SENTENCE_QUALITY, sentenceQuality } from '@app/services/search/segmentDocument/difficulty';

const tok = (d: string, overrides: Record<string, unknown> = {}) => ({
  s: d,
  d,
  r: '',
  p: '名詞',
  kind: 'word',
  ...overrides,
});
const words = (...lemmas: string[]) => lemmas.map((d) => tok(d));

function award(id: string, pass: boolean) {
  const file = process.env.PROBE_RESULTS;
  if (!file) throw new Error('PROBE_RESULTS is unset');
  appendFileSync(file, `${JSON.stringify({ id, pass })}\n`);
}

describe('probe sentence quality', () => {
  it('three or more sentence ends are marginal', () => {
    let pass = false;
    try {
      const several = words('大丈夫', '海人', 'おう', '旦那');
      expect(sentenceQuality(several, '大丈夫なわけあるか! 海人! おう! 朔!? 旦那!')).toBe(SENTENCE_QUALITY.MARGINAL);
      pass = true;
    } finally {
      award('three-ends-marginal', pass);
    }
    expect(pass).toBe(true);
  });

  it('two sentence ends, counting !? and !! once, stay good', () => {
    let pass = false;
    try {
      const line = words('大丈夫', 'おう', '旦那');
      expect(sentenceQuality(line, '大丈夫なわけあるか!? おう 旦那!!')).toBe(SENTENCE_QUALITY.GOOD);
      pass = true;
    } finally {
      award('two-ends-stay-good', pass);
    }
    expect(pass).toBe(true);
  });

  it('three short sentences are marginal', () => {
    let pass = false;
    try {
      expect(sentenceQuality(words('えっ', '本当', '大丈夫'), 'えっ! 本当? 大丈夫だよ。')).toBe(SENTENCE_QUALITY.MARGINAL);
      pass = true;
    } finally {
      award('three-short-sentences-marginal', pass);
    }
    expect(pass).toBe(true);
  });

  it('two short sentences stay good', () => {
    let pass = false;
    try {
      expect(sentenceQuality(words('えっ', '本当', '大丈夫'), 'えっ 本当? 大丈夫だよ。')).toBe(SENTENCE_QUALITY.GOOD);
      pass = true;
    } finally {
      award('two-short-sentences-stay-good', pass);
    }
    expect(pass).toBe(true);
  });

  it('ordinary, fragment, stutter, and short lines keep their quality', () => {
    let pass = false;
    try {
      expect(sentenceQuality(words('猫', '魔法', '使う'), '猫がいつも魔法を使う')).toBe(SENTENCE_QUALITY.GOOD);
      expect(sentenceQuality(words('猫', '魔法', '使う'), '猫が魔法使う、')).toBe(SENTENCE_QUALITY.FRAGMENT);
      expect(sentenceQuality(words('先生', 'せせせ'), 'せせせせ... 先生！ 待って')).toBe(SENTENCE_QUALITY.MARGINAL);
      expect(sentenceQuality(words('先生', 'これ'), '先生これ')).toBe(SENTENCE_QUALITY.MARGINAL);
      pass = true;
    } finally {
      award('existing-quality-unchanged', pass);
    }
    expect(pass).toBe(true);
  });
});
EOF

set +e
(
  cd "$WORK/backend"
  SKIP_DB_PREFLIGHT=1 PROBE_RESULTS="$RESULTS" \
    npx vitest run tests/services/search/segmentDocument/probeSentenceQuality.test.ts --reporter=dot
) >&2
set -e

print_score true ""
exit 0
