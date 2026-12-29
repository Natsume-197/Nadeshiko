import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedHeldLiterals, findStudyHeldDrift } from './check-study-held.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the 200-card copies in the session controller and the review page', () => {
  assert.deepEqual(copiedHeldLiterals('const MAX_HELD = 200;'), ['MAX_HELD = 200']);
  assert.deepEqual(copiedHeldLiterals('all.slice(0, STUDY_SESSION_MAX_HELD)'), []);
});

test('the working tree has one in-hand session cap', () => {
  assert.deepEqual(findStudyHeldDrift(repoRoot), []);
});
