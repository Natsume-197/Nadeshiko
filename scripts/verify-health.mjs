// Doctor for a local verify run. Frontend /up is liveness only. Backend /up returns
// HTTP 200 when Elasticsearch is down (backend/config/routes.ts healthCheck);
// the body has to be read.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {string} name
 * @returns {string}
 */
function header(headers, name) {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value.join(',');
  return value ?? '';
}

/**
 * @param {{ status: number, headers: Record<string, string | string[] | undefined>, body: { status?: string, releaseSha?: string } | null, expectedSha?: string }} input
 * @returns {string[]}
 */
export function frontendUpProblems(input) {
  /** @type {string[]} */
  const problems = [];
  if (input.status !== 200) problems.push(`frontend /up returned HTTP ${input.status}; expected 200`);
  if (!header(input.headers, 'cache-control').includes('no-store')) {
    problems.push('frontend /up must send Cache-Control: no-store');
  }
  if (input.body?.status !== 'ok') problems.push('frontend /up JSON status must be "ok"');
  if (input.expectedSha && input.body?.releaseSha !== input.expectedSha) {
    problems.push(`frontend releaseSha ${input.body?.releaseSha ?? '(missing)'} != ${input.expectedSha}`);
  }
  return problems;
}

/**
 * @param {{ status: number, headers: Record<string, string | string[] | undefined>, body: { status?: string, database?: string, elasticsearch?: string, releaseSha?: string } | null, expectedSha?: string }} input
 * @returns {string[]}
 */
export function backendUpProblems(input) {
  /** @type {string[]} */
  const problems = [];
  if (input.status !== 200) problems.push(`backend /up returned HTTP ${input.status}; expected 200`);
  if (!header(input.headers, 'cache-control').includes('no-store')) {
    problems.push('backend /up must send Cache-Control: no-store');
  }
  if (!header(input.headers, 'cdn-cache-control').includes('no-store')) {
    problems.push('backend /up must send CDN-Cache-Control: no-store');
  }
  if (input.body?.status !== 'ok') problems.push('backend /up JSON status must be "ok"');
  if (input.body?.database !== 'up') problems.push('backend /up database is not "up"');
  if (input.body?.elasticsearch !== 'up') {
    problems.push(
      'backend /up elasticsearch is not "up". HTTP 200 is not a corpus pass: routes.ts still returns 200 when Elasticsearch is down.',
    );
  }
  if (input.expectedSha && input.body?.releaseSha !== input.expectedSha) {
    problems.push(`backend releaseSha ${input.body?.releaseSha ?? '(missing)'} != ${input.expectedSha}`);
  }
  return problems;
}

/**
 * @param {string[]} argv
 */
function main(argv) {
  const file = argv[2];
  const kind = argv[3];
  const expectedSha = argv[4];
  if (!file || (kind !== 'frontend' && kind !== 'backend')) {
    console.error('Usage: node scripts/verify-health.mjs <json-file> <frontend|backend> [expected-sha]');
    console.error('The JSON file is { "status": number, "headers": {}, "body": {} }.');
    process.exit(2);
  }
  const input = JSON.parse(readFileSync(file, 'utf8'));
  input.expectedSha = expectedSha;
  const problems = kind === 'frontend' ? frontendUpProblems(input) : backendUpProblems(input);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(`${kind} /up matches the doctor`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main(process.argv);
