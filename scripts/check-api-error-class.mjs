#!/usr/bin/env node
/**
 * Frontend runtime must not classify API failures with `instanceof NadeshikoError`.
 *
 * The class is a different function in each bundle. Sentence permalinks checked it and rendered 500
 * for a missing id (8f9636c2^: frontend/app/pages/sentence/[id].vue). The media slug handler copied
 * the same check (4e847477) and so did activity tracking (d7b88d4b). Read `apiErrorStatus` /
 * `apiErrorFields` from frontend/app/utils/apiError.ts instead.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['frontend/app', 'frontend/server'];
const CLASS_CHECK = /\binstanceof\s+NadeshikoError\b/;

/**
 * @param {string} source
 * @returns {string[]} offending lines, comments removed
 */
export function classChecksIn(source) {
  /** @type {string[]} */
  const hits = [];
  for (const line of source.split('\n')) {
    const code = line
      .replace(/\/\/.*$/, '')
      .replace(/^\s*\*.*$/, '')
      .replace(/^\s*\/\*.*\*\/\s*$/, '');
    if (CLASS_CHECK.test(code)) hits.push(line.trim());
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findApiErrorClassChecks(root) {
  /** @type {string[]} */
  const errors = [];
  for (const relRoot of ROOTS) {
    const dir = join(root, relRoot);
    for (const file of walk(dir)) {
      if (/\.(test|spec)\.[jt]sx?$/.test(file) || file.endsWith('.d.ts')) continue;
      const source = readFileSync(file, 'utf8');
      for (const line of classChecksIn(source)) {
        const rel = relative(root, file);
        errors.push(
          `${rel}: \`${line}\` classifies an API error by its prototype. Use apiErrorStatus or apiErrorFields from frontend/app/utils/apiError.ts. ` +
            'instanceof NadeshikoError failed across SSR and turned missing sentences into 500s (8f9636c2), then the media slug handler (4e847477) and activity tracking (d7b88d4b) copied it.',
        );
      }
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
    if (entry === 'node_modules' || entry === 'generated' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|vue|mts|js|mjs)$/.test(entry)) yield path;
  }
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findApiErrorClassChecks(root);
  if (errors.length > 0) {
    console.error(`API error class check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('API error class check passed: status and code are read off the object');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
