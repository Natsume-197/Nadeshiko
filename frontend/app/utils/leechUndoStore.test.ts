// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from 'vitest';
import {
  clearMemoryLeechUndos,
  deleteLeechUndo,
  LEECH_UNDO_TTL_MS,
  listLeechUndos,
  saveLeechUndo,
  type LeechUndoRecord,
} from './leechUndoStore';

function makeRecord(overrides: Partial<LeechUndoRecord> = {}): LeechUndoRecord {
  return {
    noteId: 1001,
    wordId: 500,
    headword: '勇気',
    previousFields: { Sentence: 'old sentence', SentenceAudio: '[sound:old.mp3]' },
    removedLeechTag: true,
    unsuspendedCardIds: [2001],
    segmentPublicId: 'seg-1',
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('leechUndoStore', () => {
  beforeEach(() => {
    clearMemoryLeechUndos();
  });

  test('saves, lists, and deletes undo records', async () => {
    const now = 1_700_000_005_000;
    await saveLeechUndo(makeRecord({ noteId: 10, updatedAt: now - 1000 }));
    await saveLeechUndo(makeRecord({ noteId: 20, updatedAt: now }));

    const listed = await listLeechUndos(now);
    expect(listed.map((r) => r.noteId)).toEqual([20, 10]);

    await deleteLeechUndo(20);
    expect((await listLeechUndos(now)).map((r) => r.noteId)).toEqual([10]);
  });

  test('prunes records older than 7 days', async () => {
    const now = 1_700_000_000_000 + LEECH_UNDO_TTL_MS + 1000;
    await saveLeechUndo(makeRecord({ noteId: 10, updatedAt: 1_700_000_000_000 }));
    await saveLeechUndo(makeRecord({ noteId: 20, updatedAt: now - 5000 }));

    const listed = await listLeechUndos(now);
    expect(listed.map((r) => r.noteId)).toEqual([20]);
  });
});
