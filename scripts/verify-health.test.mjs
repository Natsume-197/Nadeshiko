import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backendUpProblems, frontendUpProblems } from './verify-health.mjs';

const noStore = { 'cache-control': 'no-store', 'cdn-cache-control': 'no-store' };

test('HTTP 200 with elasticsearch down is not a corpus pass', () => {
  const problems = backendUpProblems({
    status: 200,
    headers: noStore,
    body: { status: 'ok', database: 'up', elasticsearch: 'down', releaseSha: 'abc' },
    expectedSha: 'abc',
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /elasticsearch/);
  assert.match(problems[0], /HTTP 200/);
});

test('a healthy backend body passes', () => {
  assert.deepEqual(
    backendUpProblems({
      status: 200,
      headers: noStore,
      body: { status: 'ok', database: 'up', elasticsearch: 'up', releaseSha: 'abc' },
      expectedSha: 'abc',
    }),
    [],
  );
});

test('frontend /up is liveness: status, no-store, and the checkout SHA', () => {
  assert.deepEqual(
    frontendUpProblems({
      status: 200,
      headers: { 'cache-control': 'no-store' },
      body: { status: 'ok', releaseSha: 'abc' },
      expectedSha: 'abc',
    }),
    [],
  );
  const problems = frontendUpProblems({
    status: 200,
    headers: {},
    body: { status: 'ok', releaseSha: 'other' },
    expectedSha: 'abc',
  });
  assert.ok(problems.some((problem) => problem.includes('no-store')));
  assert.ok(problems.some((problem) => problem.includes('releaseSha')));
});
