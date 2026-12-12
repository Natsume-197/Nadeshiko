import { expect, test, vi } from 'vitest';
import { readLeechMetadata } from './leechMetadata';

test('groups cards by note and ignores learning, relearning and successful reviews', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [{ cards: [1, 2] }] })
    .mockResolvedValueOnce({
      result: [
        { cardId: 1, note: 20, deckName: 'Mining' },
        { cardId: 2, note: 20, deckName: 'Anime' },
      ],
    })
    .mockResolvedValueOnce({
      result: {
        1: [
          { type: 1, ease: 1, id: 100 },
          { type: 1, ease: 3, id: 500 },
        ],
        2: [
          { type: 1, ease: 1, id: 200 },
          { type: 0, ease: 1, id: 400 },
          { type: 2, ease: 1, id: 300 },
        ],
      },
    });
  expect(await readLeechMetadata([20], invoke)).toEqual({ 20: { decks: ['Mining', 'Anime'], lastLapse: 200 } });
});

test('keeps the deck when AnkiConnect cannot return reviews', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [{ cards: [1] }] })
    .mockResolvedValueOnce({ result: [{ cardId: 1, note: 20, deckName: 'Mining' }] })
    .mockRejectedValueOnce(new Error('Unavailable'));
  expect(await readLeechMetadata([20], invoke)).toEqual({ 20: { decks: ['Mining'], lastLapse: null } });
});
