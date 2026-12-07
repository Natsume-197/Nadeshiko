// Anonymous Playwright recipes load frontend/e2e/playwright.config.ts, which loads
// backend/.env. global-teardown.ts then logs in and deletes e2e account data
// whenever E2E_USER_PASSWORD is non-empty, including after an About run.
// E2E_SMOKE drops specs that are not in the smoke list. A non-loopback
// E2E_BASE_URL points the run at staging or production.
//
// Fix: set E2E_BASE_URL=http://127.0.0.1:4173 and clear E2E_USER_PASSWORD,
// E2E_SMOKE, E2E_RATE_LIMIT_BYPASS_SECRET, and E2E_CI_BYPASS_SECRET.
// scripts/verify-anonymous-playwright.sh does that before it starts Playwright.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function anonymousVerifyEnvProblems(env) {
  /** @type {string[]} */
  const problems = [];
  if ((env.E2E_USER_PASSWORD ?? '') !== '') {
    problems.push(
      'Clear E2E_USER_PASSWORD. frontend/e2e/global-teardown.ts logs in and deletes e2e account data when it is set, including after anonymous specs. The Playwright config loads backend/.env, so an empty assignment in the command is what keeps the file from filling it back in.',
    );
  }
  if ((env.E2E_SMOKE ?? '') !== '') {
    problems.push(
      'Clear E2E_SMOKE. playwright.config.ts then runs only the smoke list, which drops about.spec.ts and the other full-suite specs.',
    );
  }
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(env.E2E_BASE_URL ?? '')) {
    problems.push(
      `Set E2E_BASE_URL to a loopback origin (got ${env.E2E_BASE_URL || '(unset)'}). An inherited staging or production URL is not a local check.`,
    );
  }
  if ((env.E2E_RATE_LIMIT_BYPASS_SECRET ?? '') !== '' || (env.E2E_CI_BYPASS_SECRET ?? '') !== '') {
    problems.push('Clear E2E_RATE_LIMIT_BYPASS_SECRET and E2E_CI_BYPASS_SECRET for a local anonymous run.');
  }
  return problems;
}

function main() {
  const problems = anonymousVerifyEnvProblems(process.env);
  if (problems.length > 0) {
    console.error(`Anonymous verify environment failed (${problems.length}):\n`);
    for (const problem of problems) console.error(`- ${problem}\n`);
    process.exit(1);
  }
  console.log('Anonymous verify environment is loopback and will not reset accounts');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
