import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ratchetCoverageThreshold } from './coverageThresholds.mjs';

test('sits one point under the measured integer', () => {
  assert.equal(ratchetCoverageThreshold(89.4, 0), 88);
  assert.equal(ratchetCoverageThreshold(90, 0), 89);
  assert.equal(ratchetCoverageThreshold(0.2, 0), 0);
});

test('raises when coverage improves and never lowers', () => {
  assert.equal(ratchetCoverageThreshold(91.2, 88), 90);
  assert.equal(ratchetCoverageThreshold(88.4, 88), 88);
  assert.equal(ratchetCoverageThreshold(87.2, 88), 88);
});

test('ignores a non-finite previous threshold', () => {
  assert.equal(ratchetCoverageThreshold(90.2, Number.NaN), 89);
});

test('workspace configs disable the ratchet when CI is set', () => {
  for (const path of ['backend/vitest.config.ts', 'frontend/vitest.config.ts']) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    assert.match(source, /autoUpdate: process\.env\.CI \? false : ratchetCoverageThreshold/);
  }
});
