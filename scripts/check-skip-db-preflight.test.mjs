import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findFullSuiteSkips, fullSuiteSkip, skipPreflightProblems } from './check-skip-db-preflight.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('a full vitest run with the bypass is a violation', () => {
  assert.equal(fullSuiteSkip('SKIP_DB_PREFLIGHT=1 vitest run'), true);
  assert.equal(fullSuiteSkip('SKIP_DB_PREFLIGHT=1 npm test'), true);
  assert.equal(fullSuiteSkip('SKIP_DB_PREFLIGHT=true npm run test:coverage --workspace backend'), true);
});

test('an explicit test path is the allowed bypass', () => {
  assert.equal(fullSuiteSkip('SKIP_DB_PREFLIGHT=1 npx vitest run tests/controllers/searchController.test.ts'), false);
  assert.equal(fullSuiteSkip('vitest run'), false);
});

test('names the fix on a package script', () => {
  const errors = skipPreflightProblems('SKIP_DB_PREFLIGHT=1 vitest run', 'backend/package.json script test');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /explicit test path/);
  assert.match(errors[0], /backend\/package\.json script test/);
});

test('the working tree does not skip preflight for a full suite', () => {
  assert.deepEqual(findFullSuiteSkips(repoRoot), []);
});
