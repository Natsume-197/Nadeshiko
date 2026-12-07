// backend/main.ts used to call server.listen(port) with no host (2e2f4a95).
// That binds every interface. Setting HOST=127.0.0.1 does not change the call.
// Local development has to pass 127.0.0.1 from listenHost(). Development and
// production keep the no-host listen so the process still accepts the proxy.
//
// Fix: call listenHost(environment) and pass that host into server.listen.
// Do not read HOST.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = 'backend/main.ts';
const HOST = 'backend/config/listenHost.ts';

/**
 * @param {string} mainSource
 * @param {string} listenHostSource
 * @returns {string[]}
 */
export function localListenProblems(mainSource, listenHostSource) {
  /** @type {string[]} */
  const errors = [];
  if (!mainSource.includes('listenHost(')) {
    errors.push(
      `${MAIN} never calls listenHost(). server.listen(port) with no host binds every interface, and HOST= in the environment does not change that call (the line at 2e2f4a95). Pass listenHost(environment) into server.listen.`,
    );
  }
  if (!/if\s*\(\s*host\s*\)/.test(mainSource)) {
    errors.push(
      `${MAIN} must pass the listenHost() result into server.listen when it is set, and keep the no-host listen only for development and production.`,
    );
  }
  if (!listenHostSource.includes("'127.0.0.1'") && !listenHostSource.includes('"127.0.0.1"')) {
    errors.push(
      `${HOST} must return 127.0.0.1 for environment "local". That is the bind that keeps a local API off every interface.`,
    );
  }
  if (!/environment\s*===\s*['"]local['"]/.test(listenHostSource)) {
    errors.push(`${HOST} must key the loopback bind on environment === 'local', not on HOST.`);
  }
  return errors;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findLocalListenGaps(root) {
  return localListenProblems(readFileSync(join(root, MAIN), 'utf8'), readFileSync(join(root, HOST), 'utf8'));
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findLocalListenGaps(root);
  if (errors.length > 0) {
    console.error(`Local listen check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Local listen check passed: local binds 127.0.0.1, deployed environments stay wildcard');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
