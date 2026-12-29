#!/usr/bin/env node
/**
 * `/v1/user/vocabulary/states/lookup` takes one batch size. The API, the book reader, and the episode pages
 * have to agree on it.
 *
 * The controller rejected more than 5,000 ids (#814). The book reader copied that cap as `LOOKUP_MAX = 5_000`,
 * and the episode page and prep panel copied it again as `.slice(0, 5000)`. Raising or lowering one copy
 * would 400 the others, or silently drop words the API would still accept.
 *
 * Fix: import VOCABULARY_LOOKUP_MAX_IDS from @brigadasos/nadeshiko-shared/vocabularyLookup.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const IMPORT = '@brigadasos/nadeshiko-shared/vocabularyLookup';
export const HOME = 'packages/nadeshiko-shared/src/vocabularyLookup.ts';
export const CONSUMERS = [
  'backend/app/controllers/vocabularyController.ts',
  'frontend/app/composables/useReaderColors.ts',
  'frontend/app/pages/media/[slug]/episodes/[episode].vue',
  'frontend/app/components/media/EpisodePrepPanel.vue',
];

const COPIED = [/\b5_000\b/g, /\b5000\b/g, /\b5_001\b/g, /\b5001\b/g];

/**
 * @param {string} source
 * @returns {string[]}
 */
export function copiedLookupLiterals(source) {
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
export function findVocabularyLookupDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const home = readFileSync(join(root, HOME), 'utf8');
  if (!/export const VOCABULARY_LOOKUP_MAX_IDS\s*=/.test(home)) {
    errors.push(`${HOME} must export VOCABULARY_LOOKUP_MAX_IDS. That is the only place the lookup batch size lives.`);
  }
  for (const rel of CONSUMERS) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes(IMPORT) && !source.includes('VOCABULARY_LOOKUP_MAX_IDS')) {
      errors.push(
        `${rel} must import ${IMPORT}. The 5,000-id cap was copied from lookupVocabularyWordStates into the book reader (#814) and the episode pages.`,
      );
    }
    for (const literal of copiedLookupLiterals(source)) {
      errors.push(
        `${rel} hardcodes ${literal}. Use VOCABULARY_LOOKUP_MAX_IDS from ${IMPORT} so the API and the pages cannot drift apart.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findVocabularyLookupDrift(root);
  if (errors.length > 0) {
    console.error(`Vocabulary lookup check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Vocabulary lookup check passed: one batch size for states/lookup');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
