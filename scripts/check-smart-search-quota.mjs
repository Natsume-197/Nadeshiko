#!/usr/bin/env node
/**
 * The i+N filter no longer spends a daily quota. `searchWithComprehension` on 96a57536 does not call
 * `consumeSmartSearchQuota` and does not answer 429. The vocabulary overview still returns
 * `quota.limit` from `FREE_DAILY_SMART_SEARCH_LIMIT`, and the client still labels a 429 as
 * "Daily free limit reached" (`comprehensionFilter.paywall.quotaTitle`).
 *
 * Fix: stop publishing the counter, and stop treating 429 as that paywall. A 403 is still the upgrade prompt.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const SEARCH = 'backend/app/controllers/smartSearchController.ts';
const OVERVIEW = 'backend/app/controllers/vocabularyController.ts';
const FETCH = 'frontend/app/composables/useSearchFetch.ts';
const MENU = 'frontend/app/components/search/ComprehensionFilterMenu.vue';
const STATE = 'frontend/app/composables/useVocabulary.ts';
const LOCALES = ['en', 'es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant'];

/**
 * @param {string} source
 * @returns {string[]}
 */
export function overviewQuotaHits(source) {
  /** @type {string[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    if (raw.includes('FREE_DAILY_SMART_SEARCH_LIMIT') || raw.includes('SmartSearchQuotaUsage')) hits.push(raw.trim());
  }
  return hits;
}

/**
 * @param {string} source
 * @returns {string[]}
 */
export function clientQuotaHits(source) {
  /** @type {string[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    if (
      raw.includes("status === 429 ? 'quota'") ||
      raw.includes('smartSearch?.quota') ||
      raw.includes("reason === 'quota'") ||
      raw.includes('paywall.quotaTitle') ||
      raw.includes("| 'quota'")
    ) {
      hits.push(raw.trim());
    }
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findDeadQuota(root) {
  /** @type {string[]} */
  const errors = [];
  const search = readFileSync(join(root, SEARCH), 'utf8');
  if (!search.includes('consumeSmartSearchQuota')) {
    for (const line of overviewQuotaHits(readFileSync(join(root, OVERVIEW), 'utf8'))) {
      errors.push(
        `${OVERVIEW}: \`${line}\` still publishes the 10/day counter, and ${SEARCH} does not call consumeSmartSearchQuota. ` +
          'On 96a57536 a free filter is a 403, not a daily quota, so the counter is a lie.',
      );
    }
  }
  for (const rel of [FETCH, MENU, STATE]) {
    for (const line of clientQuotaHits(readFileSync(join(root, rel), 'utf8'))) {
      errors.push(
        `${rel}: \`${line}\` still treats Smart Search as a 10/day quota. The handler on 96a57536 answers 403 for a locked filter and never 429 for one.`,
      );
    }
  }
  for (const locale of LOCALES) {
    const rel = `frontend/i18n/locales/${locale}.json`;
    const json = JSON.parse(readFileSync(join(root, rel), 'utf8'));
    if (json?.comprehensionFilter?.paywall?.quotaTitle !== undefined) {
      errors.push(
        `${rel}: comprehensionFilter.paywall.quotaTitle is the "Daily free limit reached" copy for a quota the search handler no longer returns.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findDeadQuota(root);
  if (errors.length > 0) {
    console.error(`Smart Search quota check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Smart Search quota check passed: no daily counter beside a filter that does not consume one');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
