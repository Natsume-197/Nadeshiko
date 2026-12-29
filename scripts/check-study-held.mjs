#!/usr/bin/env node
/**
 * A study session request may name one number of cards already in hand.
 *
 * The API truncated `have` at 200 (`studyController.ts`). The review page copied that cap as
 * `MAX_HELD = 200` and `.slice(0, MAX_HELD)`. Raising or lowering one copy would drop cards the
 * other side still held, or send more keys than the session accepts.
 *
 * Fix: import STUDY_SESSION_MAX_HELD from @brigadasos/nadeshiko-shared/studyApi.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const IMPORT = '@brigadasos/nadeshiko-shared/studyApi';
export const HOME = 'packages/nadeshiko-shared/src/studyApi.ts';
export const CONSUMERS = ['backend/app/controllers/studyController.ts', 'frontend/app/composables/useReviewSession.ts'];

const COPIED = [/\bMAX_HELD\s*=\s*200\b/g, /\b200\b/g];

/**
 * @param {string} source
 * @returns {string[]}
 */
export function copiedHeldLiterals(source) {
  /** @type {string[]} */
  const hits = [];
  if (/\bMAX_HELD\s*=\s*200\b/.test(source)) hits.push('MAX_HELD = 200');
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findStudyHeldDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const home = readFileSync(join(root, HOME), 'utf8');
  if (!/export const STUDY_SESSION_MAX_HELD\s*=/.test(home)) {
    errors.push(`${HOME} must export STUDY_SESSION_MAX_HELD. That is the only place the in-hand session cap lives.`);
  }
  for (const rel of CONSUMERS) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes('STUDY_SESSION_MAX_HELD')) {
      errors.push(
        `${rel} must use STUDY_SESSION_MAX_HELD from ${IMPORT}. The 200-card cap was copied from the session controller into the review page.`,
      );
    }
    for (const literal of copiedHeldLiterals(source)) {
      errors.push(
        `${rel} hardcodes ${literal}. Use STUDY_SESSION_MAX_HELD from ${IMPORT} so the API and the review page cannot drift apart.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findStudyHeldDrift(root);
  if (errors.length > 0) {
    console.error(`Study held-card check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Study held-card check passed: one cap for cards a session request may name');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
