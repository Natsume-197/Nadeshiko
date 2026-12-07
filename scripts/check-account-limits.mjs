#!/usr/bin/env node
// Account limits are declared once, in packages/nadeshiko-shared/src/accountLimits.ts.
// Tests and translations that copy the digits go stale the next time the constant changes:
// customDictionaryService.test.ts still said "limit of 2" after FREE_MAX_DICTIONARIES was 3
// (7c69e3c9), and "limit of 3" after it became 5 (46a23309). The translations kept saying
// 10 dictionaries and 10/30 open requests after the code said 15 and 5/15.
//
// Fix: import the constant (or pass it into the translation as {max}, {free}, {patron}, …).
// Do not write the number again.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Translation strings that state an account limit. They must interpolate it, not embed a digit. */
export const LIMIT_COPY_PATHS = [
  'accountSettings.dictionaries.patronUpsell',
  'support.shared.descriptions.dictionaries',
  'support.shared.descriptions.alerts',
  'requests.how.boost',
  'requests.how.limits',
];

const DICTIONARY_TEST_FILES = [
  'backend/tests/services/dictionary/customDictionaryService.test.ts',
  'backend/tests/services/dictionary/customDirectUpload.test.ts',
];

/**
 * @param {string} source
 * @returns {string[]} lines that hardcode a dictionary quota the way the stale tests did
 */
export function hardcodedDictionaryLimitLiterals(source) {
  const hits = [];
  for (const line of source.split('\n')) {
    if (/limit of \d+/.test(line) || /\d+ MB limit/.test(line)) hits.push(line.trim());
  }
  return hits;
}

/**
 * @param {string} copy
 * @returns {boolean} true when a translation still contains a written-out limit
 */
export function copyEmbedsLimitDigit(copy) {
  return /\d/.test(copy);
}

/**
 * @param {unknown} value
 * @param {string[]} segments
 * @returns {unknown}
 */
function valueAt(value, segments) {
  let current = value;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = /** @type {Record<string, unknown>} */ (current)[segment];
  }
  return current;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findAccountLimitDrift(root) {
  /** @type {string[]} */
  const errors = [];

  for (const relativePath of DICTIONARY_TEST_FILES) {
    const source = readFileSync(join(root, relativePath), 'utf8');
    for (const line of hardcodedDictionaryLimitLiterals(source)) {
      errors.push(
        `${relativePath}: \`${line}\` hardcodes a dictionary quota. Import FREE_MAX_DICTIONARIES or FREE_MAX_ZIP_BYTES from quotas.ts and interpolate it. ` +
          'That literal is how these tests stayed on "limit of 2" after the constant was already 3 (7c69e3c9) and on "limit of 3" after it became 5 (46a23309).',
      );
    }
  }

  const quotas = readFileSync(join(root, 'backend/app/services/dictionary/custom/quotas.ts'), 'utf8');
  if (!quotas.includes('CUSTOM_DICTIONARY_LIMITS') || /FREE_MAX_DICTIONARIES\s*=\s*\d/.test(quotas)) {
    errors.push(
      'backend/app/services/dictionary/custom/quotas.ts must re-export dictionary caps from @brigadasos/nadeshiko-shared/accountLimits, not assign FREE_MAX_DICTIONARIES = <number>.',
    );
  }

  const rules = readFileSync(join(root, 'backend/app/services/wordWatches/rules.ts'), 'utf8');
  if (!rules.includes('WORD_ALERT_LIMITS') || /WORD_WATCH_LIMIT\s*=\s*\{[^}]*\d/.test(rules)) {
    errors.push(
      'backend/app/services/wordWatches/rules.ts must set WORD_WATCH_LIMIT from WORD_ALERT_LIMITS in @brigadasos/nadeshiko-shared/accountLimits.',
    );
  }

  const allowance = readFileSync(join(root, 'backend/app/services/requests/allowance.ts'), 'utf8');
  if (
    !allowance.includes('OPEN_REQUEST_LIMITS') ||
    /OPEN_REQUEST_LIMIT\s*=\s*\{[^}]*\d/.test(allowance) ||
    /DAILY_REQUEST_LIMIT\s*=\s*\d/.test(allowance)
  ) {
    errors.push(
      'backend/app/services/requests/allowance.ts must take open-request caps from OPEN_REQUEST_LIMITS in @brigadasos/nadeshiko-shared/accountLimits.',
    );
  }

  const tiers = readFileSync(join(root, 'frontend/app/utils/supportTiers.ts'), 'utf8');
  if (
    !tiers.includes('CUSTOM_DICTIONARY_LIMITS') ||
    !tiers.includes('OPEN_REQUEST_LIMITS') ||
    !tiers.includes('WORD_ALERT_LIMITS') ||
    !tiers.includes('REQUEST_BOOSTS_PER_MONTH') ||
    /requestBoostsPerMonth:\s*\d/.test(tiers) ||
    /customDictionaries:\s*\{[^}]*\d/.test(tiers)
  ) {
    errors.push(
      'frontend/app/utils/supportTiers.ts must read dictionary, request, word-alert, and boost counts from @brigadasos/nadeshiko-shared/accountLimits. Do not write the digits again.',
    );
  }

  for (const relativePath of ['backend/app/models/ContentRequest.ts', 'frontend/app/utils/contentRequests.ts']) {
    const source = readFileSync(join(root, relativePath), 'utf8');
    if (/REQUEST_BOOST_WEIGHT\s*=\s*\d/.test(source)) {
      errors.push(
        `${relativePath}: re-export REQUEST_BOOST_WEIGHT from @brigadasos/nadeshiko-shared/accountLimits instead of assigning it.`,
      );
    }
  }

  const dictionarySettings = readFileSync(join(root, 'frontend/app/components/user/DictionarySettings.vue'), 'utf8');
  if (/60 \* 1024 \* 1024/.test(dictionarySettings)) {
    errors.push(
      'frontend/app/components/user/DictionarySettings.vue hardcodes the free zip cap (60 * 1024 * 1024). Use CUSTOM_DICTIONARY_LIMITS.free.zipBytes.',
    );
  }

  const developerSettings = readFileSync(join(root, 'frontend/app/components/user/DeveloperSettings.vue'), 'utf8');
  if (/quota(?:Limit|Remaining):\s*\d/.test(developerSettings)) {
    errors.push(
      'frontend/app/components/user/DeveloperSettings.vue hardcodes the free API quota. Use FREE_MONTHLY_API_REQUESTS from ~/utils/supportTiers.',
    );
  }

  const localesDir = join(root, 'frontend/i18n/locales');
  for (const fileName of readdirSync(localesDir).filter((name) => name.endsWith('.json'))) {
    const locale = JSON.parse(readFileSync(join(localesDir, fileName), 'utf8'));
    for (const path of LIMIT_COPY_PATHS) {
      const copy = valueAt(locale, path.split('.'));
      if (typeof copy !== 'string') {
        errors.push(`${fileName} is missing ${path}, which must interpolate an account limit.`);
        continue;
      }
      if (copyEmbedsLimitDigit(copy)) {
        errors.push(
          `${fileName} ${path} still embeds a number ("${copy}"). Pass it from @brigadasos/nadeshiko-shared/accountLimits with a {placeholder}. ` +
            'The previous wording said 10 dictionaries and 10/30 open requests after the code had moved to 15 and 5/15.',
        );
      }
    }
  }

  return errors;
}

function main() {
  const errors = findAccountLimitDrift(repoRoot);
  if (errors.length === 0) {
    console.log('Account-limit check passed: one source, no copied digits');
    return;
  }
  console.error(`Account-limit check FAILED (${errors.length}):\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}

const isEntrypoint = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isEntrypoint) main();
