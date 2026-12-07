import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { e2eDevAliasProblems, findE2eDevAlias } from './check-e2e-dev-alias.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const HISTORICAL_PACKAGE = JSON.stringify({
  scripts: { 'test:e2e:dev': 'bash scripts/run-e2e.sh staging', 'test:e2e:local': 'bash scripts/run-e2e.sh local' },
});

const HISTORICAL_RUN = `
case "$environment" in
  local)
    base_url="\${E2E_BASE_URL:-http://localhost:3000}"
    ;;
  staging|dev)
    base_url="https://stg.nadeshiko.co"
    ;;
esac
`;

test('flags the test:e2e:dev script and the staging|dev case', () => {
  const errors = e2eDevAliasProblems(HISTORICAL_PACKAGE, HISTORICAL_RUN);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /test:e2e:local/);
  assert.match(errors[1], /stg\.nadeshiko\.co/);
});

test('the working tree has no dev alias', () => {
  assert.deepEqual(findE2eDevAlias(repoRoot), []);
});
