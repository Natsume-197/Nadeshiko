import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { disallowedEnvReads, findEnvBypass } from './check-env-access.mjs';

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

test('the working tree reads config from the schema', () => {
  assert.deepEqual(findEnvBypass(repoRoot), []);
});
