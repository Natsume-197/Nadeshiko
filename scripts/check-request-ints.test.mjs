import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findRawRequestNumbers, rawRequestNumbers } from './check-request-ints.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the vocabulary limit parse from 9007da37', () => {
  const hits = rawRequestNumbers('  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40)));');
  assert.deepEqual(hits, ['const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40)));']);
});

test('the working tree has no raw request numbers', () => {
  assert.deepEqual(findRawRequestNumbers(repoRoot), []);
});
