import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anonymousVerifyEnvProblems } from './check-anonymous-verify-env.mjs';

const clear = {
  E2E_BASE_URL: 'http://127.0.0.1:4173',
  E2E_USER_PASSWORD: '',
  E2E_SMOKE: '',
  E2E_RATE_LIMIT_BYPASS_SECRET: '',
  E2E_CI_BYPASS_SECRET: '',
};

test('a password in the environment is the teardown hazard', () => {
  const problems = anonymousVerifyEnvProblems({ ...clear, E2E_USER_PASSWORD: 'from-dotenv' });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /E2E_USER_PASSWORD/);
  assert.match(problems[0], /global-teardown/);
});

test('a staging base URL is rejected', () => {
  const problems = anonymousVerifyEnvProblems({ ...clear, E2E_BASE_URL: 'https://stg.nadeshiko.co' });
  assert.match(problems.join('\n'), /loopback/);
});

test('the cleared loopback environment passes', () => {
  assert.deepEqual(anonymousVerifyEnvProblems(clear), []);
});
