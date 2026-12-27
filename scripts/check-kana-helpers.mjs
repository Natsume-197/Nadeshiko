#!/usr/bin/env node
/**
 * Kana conversion has one home per runtime, and one in the package that both share, which can import neither.
 * 6162b9cf copied toHiragana into the difficulty sort and the word-frequency seed script, and a741e164 copied
 * toKatakana into the empty-search suggestions.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['backend', 'frontend', 'packages', 'discord'];
const SKIP = new Set(['node_modules', 'generated', '.nuxt', '.output', 'dist', 'coverage']);
const HOMES = {
  backend: 'backend/app/services/parser/combine/kana.ts',
  frontend: 'frontend/shared/utils/wordEntry.ts',
  packages: 'packages/nadeshiko-shared/src/kana.ts',
};
const DEFINITION = /^[ \t]*(?:export\s+)?(?:function|const)\s+(toHiragana|toKatakana)\b/gm;

/**
 * @param {string} path
 * @param {string} source
 * @returns {string[]}
 */
export function kanaCopies(path, source) {
  if (Object.values(HOMES).includes(path)) return [];
  let home = `#shared/utils/wordEntry (${HOMES.frontend})`;
  if (path.startsWith('backend/')) home = `@app/services/parser/combine/kana (${HOMES.backend})`;
  if (path.startsWith('packages/')) home = `./kana (${HOMES.packages})`;
  /** @type {string[]} */
  const errors = [];
  for (const match of source.matchAll(DEFINITION)) {
    const line = source.slice(0, match.index).split('\n').length;
    errors.push(`${path}:${line} defines ${match[1]}. Import it from ${home}.`);
  }
  return errors;
}

/**
 * @param {string} dir
 * @param {string[]} out
 * @returns {string[]}
 */
function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|vue|mjs)$/.test(entry) && !/\.test\.ts$/.test(entry)) out.push(path);
  }
  return out;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findKanaCopies(root) {
  return ROOTS.flatMap((dir) => sourceFiles(join(root, dir))).flatMap((path) =>
    kanaCopies(relative(root, path).split('\\').join('/'), readFileSync(path, 'utf8')),
  );
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findKanaCopies(root);
  if (errors.length > 0) {
    console.error(`Kana helper check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('Kana helper check passed: toHiragana and toKatakana are defined once per runtime');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
