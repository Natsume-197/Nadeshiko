#!/usr/bin/env node
/**
 * The word card asks by `WordRef`. `LookupRef` is that same shape.
 *
 * `tokenEnrichment.ts` defined `WordRef` for prefetch (#806/#807). `useWordLookup.ts` kept a second
 * interface with the same four fields. A later field on one copy would let the card look up a
 * different word than the prefetch cache keyed.
 *
 * Fix: `export type LookupRef = WordRef` in frontend/app/composables/useWordLookup.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const CARD = 'frontend/app/composables/useWordLookup.ts';
export const HOME = 'frontend/app/utils/tokenEnrichment.ts';

/**
 * @param {string} source
 * @returns {boolean}
 */
export function lookupRefRedeclaresWordRef(source) {
  return /export interface LookupRef\s*\{/.test(source);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findWordRefDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const home = readFileSync(join(root, HOME), 'utf8');
  if (!/export interface WordRef\s*\{/.test(home)) {
    errors.push(`${HOME} must export WordRef. That is the lookup shape prefetch and the card share.`);
  }
  const card = readFileSync(join(root, CARD), 'utf8');
  if (lookupRefRedeclaresWordRef(card)) {
    errors.push(
      `${CARD} redeclares LookupRef. Use \`export type LookupRef = WordRef\` so the card cannot drift from the prefetch key (#806/#807).`,
    );
  }
  if (!/export type LookupRef = WordRef/.test(card) || !/import type \{[^}]*WordRef/.test(card)) {
    errors.push(`${CARD} must import WordRef and export \`type LookupRef = WordRef\`.`);
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findWordRefDrift(root);
  if (errors.length > 0) {
    console.error(`WordRef check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('WordRef check passed: the card looks up the same shape prefetch caches');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
