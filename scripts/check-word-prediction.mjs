#!/usr/bin/env node
/**
 * Word prediction has one contract: batch size, field lengths, and the per-minute budgets.
 *
 * #807 already shared WORDS_PER_PREDICTION, then left the zod limits, the client prefilter, and the
 * 12/14-a-minute budgets as copies. A longer lemma on the client would 400 the whole batch; a client
 * budget at or over `floor(dictionaryMax / 8)` would 429 and pause every prediction.
 *
 * Fix: import the names from frontend/shared/utils/wordPrediction.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const HOME = 'frontend/shared/utils/wordPrediction.ts';
export const IMPORT = '#shared/utils/wordPrediction';
export const CONSUMERS = [
  'frontend/server/api/dictionary/words/prefetch.post.ts',
  'frontend/app/utils/wordLookup.ts',
  'frontend/app/utils/visibleSentences.ts',
];
export const ENV = 'frontend/config/env.ts';

const HOME_EXPORTS = [
  'WORDS_PER_PREDICTION',
  'PREDICTION_LEMMA_MAX',
  'PREDICTION_SURFACE_MAX',
  'PREDICTION_READING_MAX',
  'PREDICTION_POS_MAX',
  'PREDICTION_RATE_DIVISOR',
  'DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE',
  'PREDICTIONS_PER_MINUTE',
  'VISIBLE_PREDICTIONS_PER_MINUTE',
];

/** Copied contract digits, not every number that happens to appear in these files. */
const COPIED = [
  { file: 'frontend/server/api/dictionary/words/prefetch.post.ts', pattern: /hint\(\s*(100|200|16)\s*\)/g },
  { file: 'frontend/server/api/dictionary/words/prefetch.post.ts', pattern: /dictionaryLookupLimit\.max\s*\/\s*8/g },
  {
    file: 'frontend/app/utils/wordLookup.ts',
    pattern: /length\s*<=\s*(100|200|16)\b/g,
  },
  { file: 'frontend/app/utils/wordLookup.ts', pattern: /PREDICTIONS_PER_MINUTE\s*=\s*14\b/g },
  { file: 'frontend/app/utils/visibleSentences.ts', pattern: /REQUESTS_PER_MINUTE\s*=\s*12\b/g },
];

/**
 * @param {string} source
 * @param {RegExp} pattern
 * @returns {string[]}
 */
export function copiedPredictionLiterals(source, pattern) {
  pattern.lastIndex = 0;
  return [...source.matchAll(pattern)].map((match) => match[0]);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findWordPredictionDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const home = readFileSync(join(root, HOME), 'utf8');
  for (const name of HOME_EXPORTS) {
    if (!home.includes(`export const ${name}`) && !home.includes(`export function ${name}`)) {
      errors.push(`${HOME} must export ${name}. That is the only place the prediction contract lives.`);
    }
  }
  const env = readFileSync(join(root, ENV), 'utf8');
  if (!/NUXT_RATE_LIMIT_DICTIONARY_MAX:[\s\S]*?default\(120\)/.test(env)) {
    errors.push(
      `${ENV} must keep NUXT_RATE_LIMIT_DICTIONARY_MAX default 120, matching DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE. The client budgets were copied from that default in #806/#807.`,
    );
  }
  for (const rel of CONSUMERS) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes(IMPORT)) {
      errors.push(
        `${rel} must import ${IMPORT}. #807 shared the batch size and left the field lengths and per-minute budgets as copies.`,
      );
    }
  }
  for (const { file, pattern } of COPIED) {
    const source = readFileSync(join(root, file), 'utf8');
    for (const literal of copiedPredictionLiterals(source, pattern)) {
      errors.push(
        `${file} hardcodes \`${literal}\`. Import the prediction contract from ${IMPORT} so the route and the client cannot drift apart.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findWordPredictionDrift(root);
  if (errors.length > 0) {
    console.error(`Word prediction check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Word prediction check passed: one batch size, field lengths, and per-minute budget');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
