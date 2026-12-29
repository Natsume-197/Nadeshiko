#!/usr/bin/env node
/**
 * Taking an import back rebuilds remaining cards with the settings that undo will restore, not with the
 * imported clock still sitting in StudySettings.
 *
 * `leaves the reader with exactly what they had` failed on main when CI ran at 08:01Z (03:01 in
 * America/Bogota): a card last answered then is still on the previous study day if the day starts at 4,
 * and already on the new one if it starts at 3. Undo rebuilt under the imported hour, then `moveDays`
 * put the card at 09:00Z on the wrong calendar day (`2026-06-14` instead of `2026-06-13`).
 *
 * Fix: compute the settings take-back will leave (`settingsAfterImportUndo`) and pass those rules into
 * `rebuildCards`. Do not call `loadRules` while the imported settings are still stored.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const UNDO = 'backend/app/services/study/import/undo.ts';
export const SETTINGS = 'backend/app/services/study/import/settings.ts';

/**
 * @param {string} source
 * @returns {boolean}
 */
export function undoRebuildsWithImportedClock(source) {
  return /\bloadRules\s*\(/.test(source);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findStudyUndoSettingsDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const undo = readFileSync(join(root, UNDO), 'utf8');
  const settings = readFileSync(join(root, SETTINGS), 'utf8');
  if (!/export function settingsAfterImportUndo\s*\(/.test(settings)) {
    errors.push(
      `${SETTINGS} must export settingsAfterImportUndo. Undo has to rebuild remaining cards with the settings take-back will restore.`,
    );
  }
  if (undoRebuildsWithImportedClock(undo)) {
    errors.push(
      `${UNDO} rebuilds with loadRules() while the imported dayStartHour is still stored. Use settingsAfterImportUndo so a 03:01 America/Bogota answer is not moved to the next calendar day.`,
    );
  }
  if (!undo.includes('settingsAfterImportUndo')) {
    errors.push(
      `${UNDO} must rebuild remaining cards with settingsAfterImportUndo, not with the imported settings still in the database.`,
    );
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findStudyUndoSettingsDrift(root);
  if (errors.length > 0) {
    console.error(`Study undo settings check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Study undo settings check passed: remaining cards rebuild on the restored clock');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
