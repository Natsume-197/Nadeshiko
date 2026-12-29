import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findWordRefDrift, lookupRefRedeclaresWordRef } from './check-word-ref.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the LookupRef interface that duplicated WordRef after #806', () => {
  const copied = `export interface LookupRef {
  lemma: string;
  surface: string;
  reading: string;
  pos: string;
}`;
  assert.equal(lookupRefRedeclaresWordRef(copied), true);
  assert.equal(lookupRefRedeclaresWordRef('export type LookupRef = WordRef;'), false);
});

test('the working tree looks up one WordRef shape', () => {
  assert.deepEqual(findWordRefDrift(repoRoot), []);
});
