import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedRankLiterals, findVocabularyRankDrift } from './check-vocabulary-rank.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the 10,000-rank copies in lookup and the book reader', () => {
  assert.deepEqual(copiedRankLiterals('const MAX_LOOKUP_RANK = 10_000;'), ['10_000']);
  assert.deepEqual(copiedRankLiterals('const LIMITS = [10_000, 5_000];'), ['10_000']);
  assert.deepEqual(copiedRankLiterals('rank <= VOCABULARY_LOOKUP_MAX_RANK'), []);
});

test('the working tree has one lookup rank ceiling', () => {
  assert.deepEqual(findVocabularyRankDrift(repoRoot), []);
});
