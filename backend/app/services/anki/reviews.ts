import type { DataSource } from 'typeorm';
import { vocabularyStateOf } from '@brigadasos/nadeshiko-shared/study';
import type { ImportedCard } from '@brigadasos/nadeshiko-shared/studyImport';
import type { WordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import { saveSchedules, scheduleOfRow } from '@app/services/study/cards';
import { changeStudy, type Db } from '@app/services/study/db';
import { insertAnswers, planCards } from '@app/services/study/import/bring';
import { findWords } from '@app/services/study/import/words';
import { loadRules } from '@app/services/study/reviews';

/**
 * What the reader answers in Anki counts for the words they study here too. The add-on sends the whole history of every
 * card answered since the last time, so an answer that was missed, or synced late from a phone, comes with the next.
 */

/** Words whose answers go in together. */
const STEP_WORDS = 100;

type Found = Array<{ n: number; key: string; card: ImportedCard }>;

export async function addAnkiReviews(
  dataSource: DataSource,
  userId: number,
  cards: readonly ImportedCard[],
  lookup: WordAttributionLookup,
): Promise<{ cards: number; reviews: number; vocabularyChanged: boolean }> {
  const answered = cards.filter(({ reviews = [] }) => reviews.some(([, rating]) => rating > 0));
  const found = await findWords(dataSource, userId, answered, lookup);
  const words = new Map<string, Found>();
  for (const [n, card] of answered.entries()) {
    const word = found[n];
    if (typeof word === 'object') words.set(word.key, [...(words.get(word.key) ?? []), { n, key: word.key, card }]);
  }
  const total = { cards: 0, reviews: 0, vocabularyChanged: false };
  const waiting = [...words.values()];
  while (waiting.length > 0) {
    const step = waiting.splice(0, STEP_WORDS).flat();
    const added = await changeStudy(dataSource, userId, (db) => addStep(db, userId, step));
    total.cards += added.cards;
    total.reviews += added.reviews;
    total.vocabularyChanged ||= added.vocabularyChanged;
  }
  return total;
}

async function addStep(db: Db, userId: number, step: Found) {
  const plans = await planCards(db, userId, step, await loadRules(db, userId));
  // A word without a card is not studied here, and one the reader deleted is not theirs any more.
  const changed = plans.flatMap(({ row, added, schedule }) =>
    row && row.removed_at === null && added.length > 0 ? [{ id: row.id, row, added, schedule }] : [],
  );
  const answers = changed.flatMap(({ id, added }) => added.map((event) => ({ ...event, origin: 'anki', cardId: id })));
  await insertAnswers(db, { user_id: userId, id: null }, answers, new Map());
  await saveSchedules(db, changed);
  return {
    cards: changed.length,
    reviews: answers.filter((event) => event.rating > 0).length,
    vocabularyChanged: changed.some(
      ({ row, schedule }) => vocabularyStateOf(scheduleOfRow(row)) !== vocabularyStateOf(schedule),
    ),
  };
}
