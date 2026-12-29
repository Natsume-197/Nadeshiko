import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findStudyUndoSettingsDrift, undoRebuildsWithImportedClock } from './check-study-undo-settings.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the loadRules rebuild that moved due_at from 2026-06-13 to 2026-06-14', () => {
  assert.equal(
    undoRebuildsWithImportedClock('const rebuilt = await rebuildCards(db, userId, left, await loadRules(db, userId));'),
    true,
  );
  assert.equal(
    undoRebuildsWithImportedClock(
      'const rebuilt = await rebuildCards(db, userId, left, await loadByDeck(db, userId, restored));',
    ),
    false,
  );
});

test('the working tree rebuilds undo on the restored clock', () => {
  assert.deepEqual(findStudyUndoSettingsDrift(repoRoot), []);
});
