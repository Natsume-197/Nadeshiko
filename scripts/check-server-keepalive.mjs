/**
 * The API and the Nuxt server share one keep-alive timeout.
 *
 * backend/main.ts picked 120s in 38f32c30. frontend/server/plugins/00-http-keepalive.ts
 * copied it in 3f04a7d1 (#666) so Nitro would stop closing sockets kamal-proxy still held,
 * and the test repeated the proxy's 90s as a literal. Change the numbers in
 * packages/nadeshiko-shared/src/serverKeepAlive.ts only.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMPORT = '@brigadasos/nadeshiko-shared/serverKeepAlive';
const SERVERS = ['backend/main.ts', 'frontend/server/plugins/00-http-keepalive.ts'];
const TEST = 'frontend/server/plugins/httpKeepAlive.test.ts';
const COPIED = [/120_000/g, /120000/g, /90_000/g, /90000/g];

export function copiedKeepAliveLiterals(source) {
  const hits = [];
  for (const pattern of COPIED) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) hits.push(match[0]);
  }
  return hits;
}

function read(root, rel) {
  return readFileSync(join(root, rel), 'utf8');
}

export function findKeepAliveDrift(root) {
  const errors = [];
  for (const rel of SERVERS) {
    const source = read(root, rel);
    if (!source.includes(IMPORT)) {
      errors.push(
        `${rel} must import ${IMPORT}. The 120s timeout was copied from backend/main.ts into the Nitro plugin (3f04a7d1) after Node's 5s default caused 502s behind kamal-proxy.`,
      );
    }
    for (const literal of copiedKeepAliveLiterals(source)) {
      errors.push(
        `${rel} hardcodes ${literal}. Set it in packages/nadeshiko-shared/src/serverKeepAlive.ts so the API and Nitro cannot drift apart again.`,
      );
    }
    if (/keepAliveTimeout\s*=\s*\d/.test(source) || /headersTimeout\s*=\s*\d/.test(source)) {
      errors.push(
        `${rel} assigns keepAliveTimeout or headersTimeout from a digit. Use SERVER_KEEP_ALIVE_TIMEOUT_MS and SERVER_HEADERS_TIMEOUT_MS.`,
      );
    }
  }
  for (const literal of copiedKeepAliveLiterals(read(root, TEST))) {
    errors.push(
      `${TEST} hardcodes ${literal}. Compare against KAMAL_PROXY_IDLE_MS from the shared module, the way the 90s floor was a second copy of the proxy idle.`,
    );
  }
  return errors;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findKeepAliveDrift(root);
  if (errors.length > 0) {
    console.error(`Keep-alive check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Keep-alive check passed: one timeout for the API and Nitro');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
