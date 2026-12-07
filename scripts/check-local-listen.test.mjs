import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findLocalListenGaps, localListenProblems } from './check-local-listen.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// The call in backend/main.ts at 2e2f4a95.
const HISTORICAL_MAIN = `
async function startServer(context, port) {
  const server = http.createServer(context.app);
  server.listen(port, () => resolve(server));
}
context.server = await startServer(context, config.PORT);
`;

const FIXED_MAIN = `
import { listenHost } from '@config/listenHost';
if (host) server.listen(port, host, onListening);
else server.listen(port, onListening);
context.server = await startServer(context, config.PORT, listenHost(environment));
`;

const FIXED_HOST = `
export function listenHost(environment: string): string | undefined {
  if (environment === 'local') return '127.0.0.1';
  return undefined;
}
`;

test('flags the no-host listen from 2e2f4a95', () => {
  const errors = localListenProblems(HISTORICAL_MAIN, FIXED_HOST);
  assert.ok(errors.some((error) => error.includes('listenHost')));
  assert.ok(errors.some((error) => error.includes('2e2f4a95')));
});

test('accepts loopback for local and a wildcard branch otherwise', () => {
  assert.deepEqual(localListenProblems(FIXED_MAIN, FIXED_HOST), []);
});

test('the working tree binds local to loopback', () => {
  assert.deepEqual(findLocalListenGaps(repoRoot), []);
});
