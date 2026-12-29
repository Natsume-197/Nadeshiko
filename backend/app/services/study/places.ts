import type { DataSource } from 'typeorm';
import { isAnkiDeck } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { WordPlace } from '@brigadasos/nadeshiko-shared/studyApi';
import { dueIn, studiedWords } from './cards';
import { loadStudySettings } from './settings';

/** Where the reader studies each of these words here: its card, its deck and when it comes back. */
export async function wordPlaces(
  db: DataSource,
  userId: number,
  wordIds: readonly number[],
): Promise<Map<number, WordPlace>> {
  const studied = await studiedWords(db, userId, wordIds);
  if (studied.size === 0) return new Map();
  const settings = await loadStudySettings(db, userId);
  return new Map(
    [...studied].map(([wordId, card]) => {
      const { deck } = card;
      const days = dueIn(card, settings);
      return [
        wordId,
        {
          [isAnkiDeck(card.source_id) ? 'anki' : 'card']: card.key,
          ...(card.suspended_at && { paused: true }),
          ...(deck && { deck }),
          ...(days !== null && { dueIn: days }),
        },
      ];
    }),
  );
}
