import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findRawSupertest, rawSupertestImports } from './check-pooled-supertest.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the raw import 47a40874 added after the pooled helper', () => {
  // backend/tests/controllers/searchLanguageIntegration.test.ts at 47a40874
  assert.deepEqual(rawSupertestImports("import request from 'supertest';"), ["import request from 'supertest';"]);
});

test('allows a type-only import and the helper itself', () => {
  assert.deepEqual(rawSupertestImports("import type { Response as SupertestResponse } from 'supertest';"), []);
  assert.deepEqual(findRawSupertest(repoRoot), []);
});
