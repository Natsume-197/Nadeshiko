import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findQuotaDrift, quotaGaps } from './check-smart-search-quota.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const locales = Object.fromEntries(
  ['en', 'es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant'].map((locale) => [
    locale,
    { comprehensionFilter: { freeRemaining: '{count} left' } },
  ]),
);

test('flags a filter that advertises a daily counter it does not consume', () => {
  const errors = quotaGaps(
    'export async function searchWithComprehension() { return res.status(403).json({ code: "SMART_SEARCH_UPGRADE_REQUIRED" }); }',
    'res.json({ access })',
    '<p>locked</p>',
    'const status = apiErrorStatus(err);',
    locales,
  );
  assert.ok(errors.some((error) => error.includes('consumeSmartSearchQuota')));
  assert.ok(errors.some((error) => error.includes('429')));
  assert.ok(errors.some((error) => error.includes('isComprehensionLevelAllowed')));
  assert.ok(errors.some((error) => error.includes('vocabularyController')));
  assert.ok(errors.some((error) => error.includes('freeRemaining')));
});

test('the working tree counts free i+N samples and leaves patrons unlimited', () => {
  assert.deepEqual(findQuotaDrift(repoRoot), []);
});
