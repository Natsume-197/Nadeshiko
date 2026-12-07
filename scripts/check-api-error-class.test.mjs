import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classChecksIn, findApiErrorClassChecks } from './check-api-error-class.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the sentence-page check from 8f9636c2^', () => {
  // frontend/app/pages/sentence/[id].vue at 8f9636c2^
  const hits = classChecksIn('    if (error instanceof NadeshikoError && error.status === 404) return null;');
  assert.deepEqual(hits, ['if (error instanceof NadeshikoError && error.status === 404) return null;']);
});

test('flags the media slug check introduced in 4e847477', () => {
  const hits = classChecksIn(
    'const isNotFound = (error: unknown) => error instanceof NadeshikoError && error.status === 404;',
  );
  assert.equal(hits.length, 1);
});

test('ignores a comment that names the mistake and a structural read', () => {
  assert.deepEqual(classChecksIn(' * `instanceof NadeshikoError` is unreliable across SSR.'), []);
  assert.deepEqual(classChecksIn('    if (apiErrorStatus(error) === 404) return null;'), []);
});

test('the working tree has no class checks left', () => {
  assert.deepEqual(findApiErrorClassChecks(repoRoot), []);
});
