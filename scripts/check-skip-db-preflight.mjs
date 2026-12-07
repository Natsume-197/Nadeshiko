// SKIP_DB_PREFLIGHT skips the Postgres reachability check in backend/tests/helpers/preflight.ts.
// It is for one DB-free file. Set on a full `vitest run` or `npm test`, it hides a
// suite that was supposed to touch the test database.
//
// Fix: delete the variable, or keep it and pass an explicit test path
// (`SKIP_DB_PREFLIGHT=1 npx vitest run tests/some.test.ts`).

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_JSONS = [
  'package.json',
  'backend/package.json',
  'frontend/package.json',
  'discord/package.json',
  'packages/nadeshiko-sdk/package.json',
  'packages/nadeshiko-shared/package.json',
];

/**
 * @param {string} command
 * @returns {boolean} true when this command skips preflight for a whole suite
 */
export function fullSuiteSkip(command) {
  if (!command.includes('SKIP_DB_PREFLIGHT')) return false;
  const runsSuite = /\bvitest\b|\bnpm\s+(?:run\s+)?test\b|\bnpm\s+run\s+test:coverage\b/.test(command);
  if (!runsSuite) return false;
  const namesAFile = /\b[\w./@-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/.test(command);
  return !namesAFile;
}

/**
 * @param {string} source
 * @param {string} label
 * @returns {string[]}
 */
export function skipPreflightProblems(source, label) {
  if (!fullSuiteSkip(source)) return [];
  return [
    `${label} sets SKIP_DB_PREFLIGHT around a full test run. Pass an explicit test path (` +
      '`SKIP_DB_PREFLIGHT=1 npx vitest run <file.test.ts>`) or drop the variable so the suite still checks Postgres.',
  ];
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findFullSuiteSkips(root) {
  /** @type {string[]} */
  const errors = [];
  for (const rel of PACKAGE_JSONS) {
    const pkg = JSON.parse(readFileSync(join(root, rel), 'utf8'));
    for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
      if (typeof command !== 'string') continue;
      errors.push(...skipPreflightProblems(command, `${rel} script ${name}`));
    }
  }
  for (const rel of workflowFiles(join(root, '.github/workflows'))) {
    errors.push(...skipPreflightProblems(readFileSync(join(root, rel), 'utf8'), rel));
  }
  for (const rel of shellFiles(root)) {
    errors.push(...skipPreflightProblems(readFileSync(join(root, rel), 'utf8'), rel));
  }
  return errors;
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function workflowFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => join('.github/workflows', name));
}

/**
 * @param {string} root
 * @returns {string[]}
 */
function shellFiles(root) {
  /** @type {string[]} */
  const found = [];
  for (const dir of ['scripts', 'frontend/scripts', 'backend/scripts', 'backend/bin']) {
    walk(join(root, dir), root, found);
  }
  return found;
}

/**
 * @param {string} dir
 * @param {string} root
 * @param {string[]} found
 */
function walk(dir, root, found) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) {
      walk(abs, root, found);
      continue;
    }
    if (name.endsWith('.sh')) found.push(abs.slice(root.length + 1));
  }
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findFullSuiteSkips(root);
  if (errors.length > 0) {
    console.error(`SKIP_DB_PREFLIGHT check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('SKIP_DB_PREFLIGHT check passed: the bypass is not wrapped around a full suite');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
