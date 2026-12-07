// frontend/package.json `test:e2e:dev` ran `bash scripts/run-e2e.sh staging`, and
// run-e2e.sh treated the name `dev` as staging (https://stg.nadeshiko.co).
// A local check under that name talks to staging and can load the staging password.
//
// Fix: delete the test:e2e:dev script. Local is test:e2e:local. Staging is
// test:e2e:staging. run-e2e.sh accepts local, staging, or prod.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_JSON = 'frontend/package.json';
const RUN_E2E = 'frontend/scripts/run-e2e.sh';

/**
 * @param {string} packageJson
 * @param {string} runE2e
 * @returns {string[]}
 */
export function e2eDevAliasProblems(packageJson, runE2e) {
  /** @type {string[]} */
  const errors = [];
  const scripts = JSON.parse(packageJson).scripts ?? {};
  if (Object.hasOwn(scripts, 'test:e2e:dev')) {
    errors.push(
      `${PACKAGE_JSON} defines test:e2e:dev (${scripts['test:e2e:dev']}). That name runs staging. Delete the script. Local is test:e2e:local; staging is test:e2e:staging.`,
    );
  }
  if (/^\s*(?:staging\|dev|dev\|staging)\s*\)/m.test(runE2e) || /^\s*dev\)/m.test(runE2e)) {
    errors.push(
      `${RUN_E2E} accepts "dev" as an environment. "dev" was an alias for https://stg.nadeshiko.co, not a local server. Remove the alias so the usage line (local|staging|prod) is the whole list.`,
    );
  }
  return errors;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findE2eDevAlias(root) {
  return e2eDevAliasProblems(readFileSync(join(root, PACKAGE_JSON), 'utf8'), readFileSync(join(root, RUN_E2E), 'utf8'));
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findE2eDevAlias(root);
  if (errors.length > 0) {
    console.error(`E2E target check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('E2E target check passed: no dev alias for staging');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
