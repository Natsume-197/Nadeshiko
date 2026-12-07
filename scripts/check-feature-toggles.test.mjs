import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { featureToggleNames, findFeatureToggles } from './check-feature-toggles.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the Smart Search kill switch and beta flag from 96a57536', () => {
  const enabled = featureToggleNames("  return process.env.SMART_SEARCH_ENABLED === 'true';", 'env');
  assert.deepEqual(enabled, ['SMART_SEARCH_ENABLED']);
  const beta = featureToggleNames("  return process.env.SMART_SEARCH_BETA_OPEN === 'true';", 'env');
  assert.deepEqual(beta, ['SMART_SEARCH_BETA_OPEN']);
  const schema = featureToggleNames('  SMART_SEARCH_ENABLED: booleanString,', 'schema');
  assert.deepEqual(schema, ['SMART_SEARCH_ENABLED']);
  assert.deepEqual(featureToggleNames('  return config.DICTIONARY_REFRESH_ENABLED;', 'env'), []);
  assert.deepEqual(featureToggleNames('  // process.env.SMART_SEARCH_ENABLED', 'env'), []);
});

test('the working tree has no product feature toggle', () => {
  assert.deepEqual(findFeatureToggles(repoRoot), []);
});
