#!/usr/bin/env node
/**
 * Backend tests share one server per app.
 *
 * caa95e9b replaced per-request supertest binds after they reused draining ports and came back as
 * timeouts, resets, or a response from the wrong app. 47a40874 added searchLanguageIntegration.test.ts
 * with `import request from 'supertest'` again. Import the default from backend/tests/helpers/http.ts.
 * A type-only import of a supertest type is fine.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = 'backend/tests';
const HELPER = 'backend/tests/helpers/http.ts';

/**
 * @param {string} source
 * @returns {string[]} import lines that construct a supertest agent
 */
export function rawSupertestImports(source) {
  /** @type {string[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '');
    if (!/from\s+['"]supertest(?:\/[^'"]*)?['"]/.test(line)) continue;
    if (/^\s*import\s+type\b/.test(line)) continue;
    hits.push(raw.trim());
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findRawSupertest(root) {
  /** @type {string[]} */
  const errors = [];
  for (const file of walk(join(root, TESTS))) {
    const rel = relative(root, file);
    if (rel === HELPER) continue;
    for (const line of rawSupertestImports(readFileSync(file, 'utf8'))) {
      errors.push(
        `${rel}: \`${line}\` opens its own supertest server. Import request from backend/tests/helpers/http.ts. ` +
          'Fresh bind/close cycles reused draining ports across the suite (caa95e9b); searchLanguageIntegration.test.ts brought the raw import back (47a40874).',
      );
    }
  }
  return errors;
}

/**
 * @param {string} dir
 * @returns {Generator<string>}
 */
function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|mts|js|mjs)$/.test(entry)) yield path;
  }
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findRawSupertest(root);
  if (errors.length > 0) {
    console.error(`Pooled supertest check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Pooled supertest check passed: tests share helpers/http.ts');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
