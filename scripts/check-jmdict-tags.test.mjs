import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  copiesVerbFamilyPredicate,
  findJmdictTagDrift,
  identifyMocksMissingOriginal,
  tagDeclarations,
} from './check-jmdict-tags.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the second NAME_TYPES that 3f9514db kept beside identify.ts', () => {
  const wordAttribution = `
// Kept local so tests that partially mock identify don't break module initialization.
const NAME_TYPES = new Set(['person']);
const SEARCH_ONLY = new Set(['sK', 'sk']);
const RARE = new Set(['rK']);
const POS_FAMILIES = {};
`;
  assert.deepEqual(tagDeclarations(wordAttribution), ['NAME_TYPES', 'SEARCH_ONLY', 'RARE', 'POS_FAMILIES']);
});

test('flags the verb predicate wordAttribution.ts copied in 3f9514db', () => {
  const line = "['verb', 1 << 0, (c) => (/^v/.test(c) && c !== 'vt' && c !== 'vi') || c === 'aux-v'],";
  assert.equal(copiesVerbFamilyPredicate('backend/app/services/search/segmentDocument/wordAttribution.ts', line), true);
  assert.equal(copiesVerbFamilyPredicate('backend/app/services/dictionary/jmdictTags.ts', line), false);
});

test('flags the identify mock from 83fc3663, which returned only identifyWord', () => {
  const source = "vi.mock('@app/services/dictionary/identify', () => ({ identifyWord }));";
  const offenders = identifyMocksMissingOriginal(source);
  assert.equal(offenders.length, 1);
  assert.match(offenders[0], /identifyWord/);

  const kept = `vi.mock('@app/services/dictionary/identify', async (importOriginal) => ({
    ...(await importOriginal()),
    identifyWord,
  }));`;
  assert.deepEqual(identifyMocksMissingOriginal(kept), []);
  assert.deepEqual(
    identifyMocksMissingOriginal("vi.mock('@lib/internalProxy', () => ({ isInternalProxyRequest }))"),
    [],
  );
});

test('the working tree has one tag table and the identify mock keeps the real module', () => {
  assert.deepEqual(findJmdictTagDrift(repoRoot), []);
});
