import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models';
import { loadCardsByKey } from '@app/services/study/cards';
import { deleteDeck, restoreDeck } from '@app/services/study/deckChanges';
import { cardHistories } from '@app/services/study/export';
import { clearForgotten, forgetHistory, rememberHistory } from '@app/services/study/forget';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, todayOf } from '@app/services/study/settings';
import { answerPage } from '@app/services/study/answers';
import { studyCalendar, studyStats, wordsKnown } from '@app/services/study/stats';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  dayInAnki,
  KAO,
  keyOf,
  knew,
  NOMU,
  seedAnkiDeck,
  seedAnkiLog,
  seedDeck,
  seedWords,
  TABERU,
} from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
let other: User;
let now: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const calendar = async (user = reader) => {
  const { since, streak, days } = await studyCalendar(TestDataSource, user.id, await settings());
  return { since, streak, answers: days.reduce((sum, [, count]) => sum + count, 0) };
};
const NOTHING = { since: null, streak: 0, answers: 0 };
const latest = async () => {
  const asked = { before: null, limit: 9, locale: 'en' } as const;
  return (await answerPage(TestDataSource, reader.id, await settings(), asked)).answers.map(({ key }) => key);
};
const cardOf = async (word: typeof TABERU) => {
  const card = (await loadCardsByKey(TestDataSource, reader.id, [keyOf(word)])).get(keyOf(word));
  if (!card) throw new Error('no card');
  return card;
};
const putIn = (deck: number, word: typeof TABERU) =>
  TestDataSource.query(`UPDATE "StudyCard" SET deck_id = $1 WHERE user_id = $2 AND word_id = $3`, [
    deck,
    reader.id,
    word.id,
  ]);
const reviewsLeft = async (): Promise<number> =>
  (await TestDataSource.query(`SELECT count(*)::int AS n FROM "StudyReview" WHERE user_id = $1`, [reader.id]))[0].n;
const monthsPass = () =>
  TestDataSource.query(`UPDATE "StudyReview" SET forgotten_at = forgotten_at - interval '31 days'`);

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
  await saveReviews(TestDataSource, reader.id, [
    knew(TABERU, now - 3 * DAY),
    knew(TABERU, now - 2 * DAY),
    knew(TABERU, now - DAY),
    knew(NOMU, now - DAY + 1000),
  ]);
});

describe('clearing all the history', () => {
  it('empties the days and the figures, and leaves the cards as they are', async () => {
    await saveReviews(TestDataSource, other.id, [knew(TABERU, now - DAY)]);
    const before = await cardOf(TABERU);
    expect(await calendar()).toMatchObject({ answers: 4 });

    await forgetHistory(TestDataSource, reader.id);

    expect(await calendar()).toEqual(NOTHING);
    expect(await latest()).toEqual([]);
    expect((await studyStats(TestDataSource, reader.id, await settings(), 30)).studied).toBe(0);
    expect((await cardHistories(TestDataSource, [before.id])).get(before.id)).toBeUndefined();
    expect((await cardHistories(TestDataSource, [before.id], true)).get(before.id)).toHaveLength(3);
    expect(await cardOf(TABERU)).toEqual(before);
    expect(await calendar(other)).toMatchObject({ answers: 1 });
  });

  it('counts again from the next answer', async () => {
    await forgetHistory(TestDataSource, reader.id);
    await saveReviews(TestDataSource, reader.id, [knew(KAO, now)]);
    expect(await calendar()).toEqual({ since: todayOf(await settings()), streak: 1, answers: 1 });
    expect(await latest()).toEqual([keyOf(KAO)]);
  });

  it('can be taken back, without what was cleared before', async () => {
    await forgetHistory(TestDataSource, reader.id);
    await saveReviews(TestDataSource, reader.id, [knew(KAO, now)]);
    await new Promise((done) => setTimeout(done, 2));
    const { at } = await forgetHistory(TestDataSource, reader.id);
    expect(await calendar()).toEqual(NOTHING);
    await rememberHistory(TestDataSource, reader.id, at);
    expect(await calendar()).toMatchObject({ answers: 1 });
  });

  it('is for good a month later, but for the last answer of each card, which has its date', async () => {
    await forgetHistory(TestDataSource, reader.id);
    await clearForgotten(TestDataSource);
    expect(await reviewsLeft()).toBe(4);
    await monthsPass();
    await clearForgotten(TestDataSource);
    expect(await reviewsLeft()).toBe(2);
    expect(await calendar()).toEqual(NOTHING);
  });

  it('has the days that their Anki told too, until it tells of new ones', async () => {
    await forgetHistory(TestDataSource, reader.id);
    const today = todayOf(await settings());
    const anki = await seedAnkiDeck(reader.id, [{ word: KAO, state: 2, days: 40 }], {
      history: [dayInAnki(today - 1, [['mature', 3, 5]], { learned: 1 })],
    });
    await seedAnkiLog(reader.id, anki, [{ at: now - DAY, card: 1 }]);
    expect(await calendar()).toMatchObject({ answers: 5 });
    expect(await latest()).toEqual(['anki:1']);

    const { at } = await forgetHistory(TestDataSource, reader.id);
    expect(await calendar()).toEqual(NOTHING);
    expect(await latest()).toEqual([]);
    // What is known stays known.
    const { points } = await wordsKnown(TestDataSource, reader.id, await settings(), 30);
    expect(points.at(-1)?.known).toBe(2);

    await rememberHistory(TestDataSource, reader.id, at);
    expect(await calendar()).toMatchObject({ answers: 5 });
  });
});

describe('clearing the history of a deck that goes', () => {
  const remove = (deck: number, { moveTo = null, forget = true }: { moveTo?: number | null; forget?: boolean } = {}) =>
    deleteDeck(TestDataSource, reader.id, deck, { moveTo, lose: false, forget });

  it('is only the one of its cards, and comes back with it', async () => {
    const { deck } = await seedDeck(reader.id);
    await putIn(deck, TABERU);
    await remove(deck);
    expect(await calendar()).toMatchObject({ answers: 1 });
    expect(await latest()).toEqual([keyOf(NOMU)]);
    await restoreDeck(TestDataSource, reader.id, deck, null);
    expect(await calendar()).toMatchObject({ answers: 4 });
  });

  it('is kept unless they ask', async () => {
    const { deck } = await seedDeck(reader.id);
    await putIn(deck, TABERU);
    await remove(deck, { forget: false });
    expect(await calendar()).toMatchObject({ answers: 4 });
  });

  it('goes also when the cards go to another deck', async () => {
    const [{ deck }, { deck: next }] = [await seedDeck(reader.id), await seedDeck(reader.id)];
    await putIn(deck, TABERU);
    await remove(deck, { moveTo: next });
    expect(await calendar()).toMatchObject({ answers: 1 });
    expect((await cardOf(TABERU)).deck_id).toBe(next);
  });

  it('has what was answered in the deck of their Anki that was in it', async () => {
    const today = todayOf(await settings());
    const anki = await seedAnkiDeck(reader.id, [{ word: NOMU, state: 2, days: 40 }], {
      history: [dayInAnki(today - 1, [['mature', 3, 5]])],
    });
    // The answer that came from there to the card that they have here of the same word.
    await TestDataSource.query(
      `UPDATE "StudyReview" SET origin = 1 WHERE card_id = (SELECT id FROM "StudyCard" WHERE user_id = $1 AND word_id = $2)`,
      [reader.id, NOMU.id],
    );
    expect(await calendar()).toMatchObject({ answers: 8 });
    const [{ id: deck }] = await TestDataSource.query(`SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1`, [anki]);
    await remove(deck);
    expect(await calendar()).toMatchObject({ answers: 3 });
  });
});
