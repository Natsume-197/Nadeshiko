import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedLookupLiterals, findVocabularyLookupDrift } from './check-vocabulary-lookup.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the 5,000-id copies #814 left in the reader and the episode pages', () => {
  assert.deepEqual(copiedLookupLiterals('const LOOKUP_MAX = 5_000;'), ['5_000']);
  assert.deepEqual(copiedLookupLiterals('const ids = words.slice(0, 5000);'), ['5000']);
  assert.deepEqual(copiedLookupLiterals('Array.from({ length: 5001 }, (_, i) => i + 1)'), ['5001']);
  assert.deepEqual(copiedLookupLiterals('ids.slice(0, VOCABULARY_LOOKUP_MAX_IDS)'), []);
});

test('the working tree has one lookup batch size', () => {
  assert.deepEqual(findVocabularyLookupDrift(repoRoot), []);
});
