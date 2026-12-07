#!/usr/bin/env node
/**
 * Hand-mounted routes must not parse request numbers with Number() and then clamp.
 *
 * vocabularyController.ts (9007da37) did `Math.min(100, Math.max(1, Number(req.query.limit ?? 40)))`.
 * Number('abc') is NaN, and Math.min/Math.max keep NaN, so LIMIT/OFFSET went to SQL. Use
 * readBoundedInt / readPositiveInt from backend/app/controllers/readRequestInt.ts, and answer 400
 * when they return null.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = 'backend/app';
const RAW = /Number\(\s*req\.(query|params|body)\b/;

/**
 * @param {string} source
 * @returns {string[]}
 */
export function rawRequestNumbers(source) {
  /** @type {string[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '');
    if (RAW.test(line)) hits.push(raw.trim());
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findRawRequestNumbers(root) {
  /** @type {string[]} */
  const errors = [];
  for (const file of walk(join(root, ROOT))) {
    if (/\.(test|spec)\.[jt]sx?$/.test(file)) continue;
    for (const line of rawRequestNumbers(readFileSync(file, 'utf8'))) {
      errors.push(
        `${relative(root, file)}: \`${line}\` parses a request number with Number(). Use readBoundedInt or readPositiveInt from backend/app/controllers/readRequestInt.ts. ` +
          "Number('abc') stays NaN through Math.min/Math.max and was sent to SQL as LIMIT (9007da37, vocabularyController.ts).",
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
    if (entry === 'node_modules' || entry === 'generated' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|mts)$/.test(entry)) yield path;
  }
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findRawRequestNumbers(root);
  if (errors.length > 0) {
    console.error(`Request integer check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Request integer check passed: NaN cannot reach LIMIT or OFFSET');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
