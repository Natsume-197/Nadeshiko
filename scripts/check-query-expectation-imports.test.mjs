import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { importedConstants } from './check-query-expectation-imports.mjs';
import { findQueryExpectationImports } from './check-query-expectation-imports.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags a weight constant imported into a query test', () => {
  const source = `
import { describe, expect, it } from 'vitest';
import { SegmentQuery, PREFERRED_MEDIA_SCORE_WEIGHT } from '@app/services/search/segmentDocument/SegmentQuery';
import type { SearchFiltersOutput } from 'generated/outputTypes';
`;
  assert.deepEqual(importedConstants(source), ['PREFERRED_MEDIA_SCORE_WEIGHT']);
});

test('allows the subject and type-only imports', () => {
  const source = `
import { SegmentQuery, type QueryParserMode } from '@app/services/search/segmentDocument/SegmentQuery';
import { excludedSearchLanguages, type SearchLanguage } from '@lib/searchLanguages';
import type { SearchFiltersOutput } from 'generated/outputTypes';
`;
  assert.deepEqual(importedConstants(source), []);
});

test('the query-construction tests import no production constants', () => {
  assert.deepEqual(findQueryExpectationImports(repoRoot), []);
});
