import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clientQuotaHits, findDeadQuota, overviewQuotaHits } from './check-smart-search-quota.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the overview counter and the 429 paywall from 96a57536', () => {
  assert.equal(overviewQuotaHits('      limit: FREE_DAILY_SMART_SEARCH_LIMIT,').length, 1);
  assert.equal(
    overviewQuotaHits(
      '      AppDataSource.query(`SELECT count FROM "SmartSearchQuotaUsage" WHERE user_id = $1 AND usage_date = $2::date`, [',
    ).length,
    1,
  );
  assert.ok(clientQuotaHits("                reason: status === 429 ? 'quota' : 'upgrade',").length > 0);
  assert.ok(
    clientQuotaHits('            const quotaLeft = compRes?.smartSearch?.quota?.remaining ?? null;').length > 0,
  );
  assert.ok(clientQuotaHits("            paywallPrompt.reason === 'quota'").length > 0);
});

test('the working tree does not advertise a daily Smart Search quota', () => {
  assert.deepEqual(findDeadQuota(repoRoot), []);
});
