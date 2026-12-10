import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseRegistry, unbumped } from './check-derived-versions.mjs';

const registry = (indexVersion) => `
export const DERIVED_DATA = [
  {
    name: 'dictionary',
    external: true,
  },
  {
    name: 'word_derivations',
    version: 1,
    dependsOn: ['dictionary'],
    sources: ['app/services/dictionary/derivations.ts'],
    commands: () => [npm('dictionary:derivations')],
  },
  {
    name: 'grammar',
    version: async () => 'hash',
  },
  {
    name: 'segment_index',
    version: ${indexVersion},
    sources: ['app/services/search/SegmentDocument.ts', 'app/services/search/segmentDocument'],
    commands: () => [npm('es:reindex')],
  },
];
`;

test('reads the numeric-version datasets with their sources', () => {
  assert.deepEqual(parseRegistry(registry(1)), [
    { name: 'word_derivations', version: 1, sources: ['app/services/dictionary/derivations.ts'] },
    {
      name: 'segment_index',
      version: 1,
      sources: ['app/services/search/SegmentDocument.ts', 'app/services/search/segmentDocument'],
    },
  ]);
});

test('reads the real registry', () => {
  const real = parseRegistry(readFileSync('backend/app/services/derivedData/registry.ts', 'utf-8'));
  assert.ok(real.some((dataset) => dataset.name === 'segment_index' && dataset.sources.length > 0));
  assert.ok(real.every((dataset) => Number.isInteger(dataset.version)));
});

test('warns when a source file changed and the version did not', () => {
  const found = unbumped(parseRegistry(registry(1)), parseRegistry(registry(1)), [
    'backend/app/services/search/segmentDocument/wordAttribution.ts',
  ]);
  assert.deepEqual(
    found.map((dataset) => dataset.name),
    ['segment_index'],
  );
});

test('stays quiet once the version is bumped', () => {
  const found = unbumped(parseRegistry(registry(1)), parseRegistry(registry(2)), [
    'backend/app/services/search/SegmentDocument.ts',
  ]);
  assert.deepEqual(found, []);
});

test('ignores files outside every dataset and look-alike paths', () => {
  const found = unbumped(parseRegistry(registry(1)), parseRegistry(registry(1)), [
    'backend/app/services/search/segmentDocumentOld.ts',
    'frontend/app.vue',
  ]);
  assert.deepEqual(found, []);
});
