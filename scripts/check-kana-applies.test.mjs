import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appliesToStarChecks, findKanaAppliesDrift } from './check-kana-applies.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the two appliesTo copies #818 left in readingOfForm and addWord', () => {
  const copied = `
    const applies = (kana) => !form || !kana.appliesTo || kana.appliesTo.includes('*') || kana.appliesTo.includes(form.text);
    other.kana && (!other.appliesTo || other.appliesTo.includes('*') || other.appliesTo.includes(form.text))
  `;
  assert.equal(appliesToStarChecks(copied), 2);
  assert.equal(appliesToStarChecks('return kana.appliesTo.includes("*");'), 1);
});

test('the working tree keeps one appliesTo rule', () => {
  assert.deepEqual(findKanaAppliesDrift(repoRoot), []);
});
