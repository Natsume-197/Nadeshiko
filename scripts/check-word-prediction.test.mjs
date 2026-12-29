import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedPredictionLiterals, findWordPredictionDrift } from './check-word-prediction.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the field-length and rate copies #807 left beside WORDS_PER_PREDICTION', () => {
  assert.deepEqual(
    copiedPredictionLiterals('lemma: hint(100).refine((s) => s.length > 0),', /hint\(\s*(100|200|16)\s*\)/g),
    ['hint(100)'],
  );
  assert.deepEqual(
    copiedPredictionLiterals(
      'max: Math.max(1, Math.floor(dictionaryLookupLimit.max / 8)),',
      /dictionaryLookupLimit\.max\s*\/\s*8/g,
    ),
    ['dictionaryLookupLimit.max / 8'],
  );
  assert.deepEqual(
    copiedPredictionLiterals('ref.lemma.length <= 100 && ref.pos.length <= 16', /length\s*<=\s*(100|200|16)\b/g),
    ['length <= 100', 'length <= 16'],
  );
  assert.deepEqual(
    copiedPredictionLiterals('const PREDICTIONS_PER_MINUTE = 14;', /PREDICTIONS_PER_MINUTE\s*=\s*14\b/g),
    ['PREDICTIONS_PER_MINUTE = 14'],
  );
  assert.deepEqual(copiedPredictionLiterals('const REQUESTS_PER_MINUTE = 12;', /REQUESTS_PER_MINUTE\s*=\s*12\b/g), [
    'REQUESTS_PER_MINUTE = 12',
  ]);
});

test('the working tree shares one prediction contract', () => {
  assert.deepEqual(findWordPredictionDrift(repoRoot), []);
});
