import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findAccessDrift, unlimitedReads } from './check-smart-search-access.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the copied unlimited reads from 96a57536', () => {
  assert.deepEqual(unlimitedReads('  return !overview.value?.access.unlimited;'), [
    'return !overview.value?.access.unlimited;',
  ]);
  assert.deepEqual(unlimitedReads('  return isSmartSearchFilterAllowed(access, level);'), []);
  assert.deepEqual(unlimitedReads("  shared: t('support.limits.unlimited'),"), []);
});

test('the working tree shares the Patreon membership rule and has no in-app trial', () => {
  assert.deepEqual(findAccessDrift(repoRoot), []);
});
