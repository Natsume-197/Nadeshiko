import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findLeakedFakeTimers, leaksFakeTimers } from './check-fake-timers.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags a fake clock that is never restored', () => {
  const source = `
    describe('the fatal handler', () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });
    });
  `;
  assert.equal(leaksFakeTimers(source), true);
  assert.equal(leaksFakeTimers(`${source}\n  afterEach(() => { vi.useRealTimers(); });`), false);
  assert.equal(leaksFakeTimers('// vi.useFakeTimers()\nvi.useFakeTimers is not called'), false);
});

test('the working tree restores every fake clock', () => {
  assert.deepEqual(findLeakedFakeTimers(repoRoot), []);
});
