import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedKeepAliveLiterals, findKeepAliveDrift } from './check-server-keepalive.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the 120s and 90s copies that 3f04a7d1 left in place', () => {
  assert.deepEqual(copiedKeepAliveLiterals('const SERVER_KEEP_ALIVE_TIMEOUT_MS = 120000;'), ['120000']);
  assert.deepEqual(copiedKeepAliveLiterals('export const SERVER_KEEP_ALIVE_TIMEOUT_MS = 120_000;'), ['120_000']);
  assert.deepEqual(copiedKeepAliveLiterals('expect(server.keepAliveTimeout).toBeGreaterThan(90_000);'), ['90_000']);
});

test('the working tree has one keep-alive timeout', () => {
  assert.deepEqual(findKeepAliveDrift(repoRoot), []);
});
