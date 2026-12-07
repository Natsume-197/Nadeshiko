import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  disallowedEnvReads,
  disallowedFeatureToggles,
  findEnvBypass,
  findFeatureToggles,
  OPERATIONAL_TOGGLES,
} from './check-env-access.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const none = new Set();

test('flags the smart-search kill switch from 9007da37', () => {
  // backend/app/services/search/segmentDocument/comprehensionFilter.ts
  const hits = disallowedEnvReads("  return process.env.SMART_SEARCH_ENABLED === 'true';", none);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, 'SMART_SEARCH_ENABLED');
});

test('flags the PostHog fixture switch patched into the error handler in d5a6a15b', () => {
  const hits = disallowedEnvReads("    posthogPublicKey && process.env.NADESHIKO_POSTHOG_DISABLED !== '1'", none);
  assert.equal(hits[0].name, 'NADESHIKO_POSTHOG_DISABLED');
});

test('allows the test runner in the letter opener and nothing else', () => {
  const allowed = new Set(['NODE_ENV', 'VITEST']);
  assert.deepEqual(disallowedEnvReads("  if (!process.env.VITEST && process.env.NODE_ENV !== 'test') {", allowed), []);
  assert.equal(disallowedEnvReads('  return process.env.SMART_SEARCH_ENABLED === "true";', allowed).length, 1);
});

test('flags the smart-search schema key from d2daa875', () => {
  const hits = disallowedFeatureToggles('  SMART_SEARCH_ENABLED: booleanString,', { keys: true });
  assert.deepEqual(hits, ['SMART_SEARCH_ENABLED']);
  assert.deepEqual(disallowedFeatureToggles('  return config.USER_DICTIONARIES_ENABLED;'), [
    'USER_DICTIONARIES_ENABLED',
  ]);
  assert.deepEqual(disallowedFeatureToggles('  KEY_DISABLED: () => new AuthCredentialsExpiredError(),'), []);
});

test('operational toggles stay, and each one has a reason', () => {
  const source = `
    DICTIONARY_REFRESH_ENABLED: booleanString,
    LIFECYCLE_EMAILS_ENABLED: booleanString,
    NADESHIKO_POSTHOG_DISABLED: oneFlag,
  `;
  assert.deepEqual(disallowedFeatureToggles(source, { keys: true }), []);
  for (const reason of OPERATIONAL_TOGGLES.values()) assert.ok(reason.length > 20);
});

test('the working tree reads config from the schema and has no product feature toggles', () => {
  assert.deepEqual(findEnvBypass(repoRoot), []);
  assert.deepEqual(findFeatureToggles(repoRoot), []);
});
