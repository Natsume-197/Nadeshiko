import { expect, test, vi } from 'vitest';
import { scanLeeches } from './liveLeeches';

const scope = { decks: 'deck:Mining', word: 'Term', reading: 'Kana', threshold: 4 };

test('batches by note, preserving duplicate spellings and the worst sibling lapse count', async () => {
  const ids = Array.from({ length: 21 }, (_, i) => i + 1);
  const invoke = vi.fn(async (action: string, params: { notes?: number[]; cards?: number[] }) => {
    if (action === 'findNotes') return { result: ids };
    if (action === 'notesInfo')
      return {
        result: params.notes!.map((noteId) => ({
          noteId,
          cards: [noteId * 2, noteId * 2 + 1],
          tags: ['Leech'],
          fields: { Term: { value: '<b>勇気</b>' }, Kana: { value: '勇気[ゆうき]' } },
        })),
      };
    if (action === 'cardsInfo')
      return {
        result: params.cards!.map((cardId) => ({
          cardId,
          note: Math.floor(cardId / 2),
          deckName: 'Mining',
          queue: cardId % 2 ? -1 : 2,
          lapses: cardId % 2 ? 7 : 3,
        })),
      };
    return { result: { 2: [{ id: 100, ease: 1, type: 1 }] } };
  });
  const progress: number[][] = [];
  const result = await scanLeeches(
    scope,
    invoke,
    () => false,
    (rows, _, completed, total) => {
      progress.push([rows.length, completed, total]);
    },
  );
  expect(progress).toEqual([[20, 20, 21]]);
  expect(invoke).toHaveBeenCalledWith(
    'findNotes',
    { query: '(deck:Mining) (tag:leech OR prop:lapses>=4)' },
    { silent: true },
  );
  expect(invoke.mock.calls.filter(([action]) => action === 'notesInfo')).toHaveLength(2);
  expect(result?.rows).toHaveLength(21);
  expect(result?.rows[0]).toMatchObject({
    headword: '勇気',
    reading: 'ゆうき',
    isLeech: true,
    lapses: 7,
    suspendedCount: 1,
    details: { decks: ['Mining'], lastLapse: 100 },
  });
  expect(result?.snapshots[21]?.suspendedCardIds).toEqual([43]);
});

test('a failed batch cannot replace the cache with a partial list', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [1, 2] })
    .mockResolvedValueOnce({ result: [] });
  await expect(scanLeeches(scope, invoke, () => false)).rejects.toThrow('Incomplete notesInfo');
});

test('keeps first paint small and bounds round trips on a large collection', async () => {
  const ids = Array.from({ length: 2232 }, (_, i) => i + 1);
  const batches: number[] = [];
  const result = await scanLeeches(
    scope,
    async (action, raw) => {
      const params = raw as { notes: number[]; cards: number[] };
      if (action === 'findNotes') return { result: ids };
      if (action === 'notesInfo') {
        batches.push(params.notes.length);
        return {
          result: params.notes.map((noteId) => ({
            noteId,
            cards: [noteId],
            fields: { Term: { value: '猫' } },
          })),
        };
      }
      if (action === 'cardsInfo')
        return { result: params.cards.map((cardId) => ({ cardId, note: cardId, lapses: 4 })) };
      return { result: {} };
    },
    () => false,
  );
  expect(batches[0]).toBe(20);
  expect(batches.length).toBeLessThanOrEqual(15);
  expect(result?.rows.map((row) => row.noteId)).toEqual(ids);
});
