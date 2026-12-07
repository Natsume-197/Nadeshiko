#!/usr/bin/env node
/**
 * A test file that freezes the clock has to put it back.
 *
 * discord/src/test/unit/lifecycle.test.ts (ef6ca1fe) calls vi.useFakeTimers() in the fatal-handler
 * block and never calls vi.useRealTimers(). Vitest does not reset the clock between files in one
 * worker, so the next file inherits a frozen clock and waits that never fire. A file that calls
 * useFakeTimers must also call useRealTimers, in an afterEach or at the end of the test.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['backend', 'frontend', 'discord'];
const FAKE = /\buseFakeTimers\s*\(/;
const REAL = /\buseRealTimers\s*\(/;

/**
 * @param {string} source
 * @returns {boolean}
 */
export function leaksFakeTimers(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return FAKE.test(code) && !REAL.test(code);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findLeakedFakeTimers(root) {
  /** @type {string[]} */
  const errors = [];
  for (const tree of ROOTS) {
    for (const file of walk(join(root, tree))) {
      if (leaksFakeTimers(readFileSync(file, 'utf8'))) {
        errors.push(
          `${relative(root, file)} calls useFakeTimers() and never calls useRealTimers(). Restore the clock in afterEach, or the next file in the worker waits on a frozen clock (ef6ca1fe, discord/src/test/unit/lifecycle.test.ts).`,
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
    if (entry === 'node_modules' || entry === '.nuxt' || entry === 'generated' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(test|spec)\.[jt]sx?$/.test(entry)) yield path;
  }
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findLeakedFakeTimers(root);
  if (errors.length > 0) {
    console.error(`Fake-timer check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Fake-timer check passed: every frozen clock is restored');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
