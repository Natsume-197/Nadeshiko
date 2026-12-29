#!/usr/bin/env node
/**
 * Lookup ranks stop at one frequency ceiling. The book reader's "most common" choices cannot go past it.
 *
 * `/v1/user/vocabulary/states/lookup` returns ranks only for `rank <= 10_000`. The reader offers
 * `LIMITS = [10_000, 5_000]`. Raising the reader without the ceiling would colour words whose rank
 * lookup answers as Infinity, so the common-word filter would hide them.
 *
 * Fix: import VOCABULARY_LOOKUP_MAX_RANK from @brigadasos/nadeshiko-shared/vocabularyLookup.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const IMPORT = '@brigadasos/nadeshiko-shared/vocabularyLookup';
export const HOME = 'packages/nadeshiko-shared/src/vocabularyLookup.ts';
export const CONSUMERS = [
  'backend/app/controllers/vocabularyController.ts',
  'backend/tests/controllers/vocabularyController.test.ts',
  'frontend/app/composables/useReaderSettings.ts',
];

const COPIED = [/\b10_000\b/g, /\b10000\b/g];

/**
 * @param {string} source
 * @returns {string[]}
 */
export function copiedRankLiterals(source) {
  /** @type {string[]} */
  const hits = [];
  for (const pattern of COPIED) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) hits.push(match[0]);
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findVocabularyRankDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const home = readFileSync(join(root, HOME), 'utf8');
  if (!/export const VOCABULARY_LOOKUP_MAX_RANK\s*=/.test(home)) {
    errors.push(
      `${HOME} must export VOCABULARY_LOOKUP_MAX_RANK. That is the only place the lookup rank ceiling lives.`,
    );
  }
  for (const rel of CONSUMERS) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes('VOCABULARY_LOOKUP_MAX_RANK')) {
      errors.push(
        `${rel} must use VOCABULARY_LOOKUP_MAX_RANK from ${IMPORT}. The 10,000-rank ceiling was copied from lookup into the book reader.`,
      );
    }
    for (const literal of copiedRankLiterals(source)) {
      errors.push(
        `${rel} hardcodes ${literal}. Use VOCABULARY_LOOKUP_MAX_RANK from ${IMPORT} so the reader cannot offer a rank the lookup will not return.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findVocabularyRankDrift(root);
  if (errors.length > 0) {
    console.error(`Vocabulary rank check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Vocabulary rank check passed: one ceiling for lookup ranks and the reader');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
