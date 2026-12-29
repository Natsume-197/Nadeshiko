#!/usr/bin/env node
/**
 * Whether a kana reading applies to a kanji spelling is one rule, `kanaAppliesTo`.
 *
 * `readingOfForm` and `InMemoryLexicon.addWord` each copied JMdict's `appliesTo` test
 * (`!appliesTo || includes('*') || includes(form)`). #818 packed readings in `addWord` while
 * `readingOfForm` still decided pins. A later edit of one copy would show いちげつ on ひと月
 * in one path and not the other.
 *
 * Fix: keep the test in `kanaAppliesTo` in backend/app/services/parser/combine/lexicon.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const HOME = 'backend/app/services/parser/combine/lexicon.ts';
const RULE = /appliesTo\.includes\(\s*['"]\*['"]\s*\)/g;

/**
 * @param {string} source
 * @returns {number}
 */
export function appliesToStarChecks(source) {
  return [...source.matchAll(RULE)].length;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findKanaAppliesDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const source = readFileSync(join(root, HOME), 'utf8');
  if (!/export function kanaAppliesTo\b/.test(source)) {
    errors.push(
      `${HOME} must export kanaAppliesTo. readingOfForm and addWord each copied the appliesTo test after #818.`,
    );
  }
  const copies = appliesToStarChecks(source);
  if (copies !== 1) {
    errors.push(
      `${HOME} tests appliesTo.includes('*') ${copies} time(s). Keep that test in kanaAppliesTo only, so packed readings and pinned forms cannot disagree.`,
    );
  }
  if (!/readingOfForm[\s\S]*kanaAppliesTo\(/.test(source) || !/addWord[\s\S]*kanaAppliesTo\(/.test(source)) {
    errors.push(`${HOME}: readingOfForm and addWord must both call kanaAppliesTo.`);
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findKanaAppliesDrift(root);
  if (errors.length > 0) {
    console.error(`Kana appliesTo check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Kana appliesTo check passed: one rule for packed readings and pinned forms');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
