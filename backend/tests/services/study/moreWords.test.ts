import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, keyOf, knew, seedDeck, type SeedWord, seedWords } from '../../helpers/studyFixtures';

const { pickScenes, search } = vi.hoisted(() => ({ pickScenes: vi.fn(), search: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import { changeDeck } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import { deleteDeck, restoreDeck, updateDeck } from '@app/services/study/deckChanges';
import { askForMoreWords } from '@app/services/study/moreWords';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import { nextStudyCards } from '@app/services/study/session';
import { loadStudySettings, todayOf, updateStudySettings } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { studySummary } from '@app/services/study/summary';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

/** The new words that each deck brings today: its own amount and what is asked for in it, and nothing of another one. The
 * numbers are the ones that Anki 26.11 gives for the same story. */

const LIMIT = 10;
/** Words enough for any day of these, a list each. */
const wordsFrom = (first: number, count: number): SeedWord[] =>
  Array.from({ length: count }, (_, n) => ({
    id: first + n,
    kana: [`あ${String.fromCodePoint(0x3042 + n)}`],
    jlpt: 5,
  }));
const LISTS = {
  'jlpt-n5': wordsFrom(9_000_000, 60),
  'jlpt-n4': wordsFrom(9_100_000, 60),
  'jlpt-n3': wordsFrom(9_200_000, 4),
};

let reader: User;
let now: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const summary = async () => studySummary(TestDataSource, reader, await settings());
/** What each deck says that it has, by its name. */
const fresh = async () => Object.fromEntries((await summary()).decks.map(({ name, today }) => [name, today.fresh]));
const learnFrom = async (name: string, list: keyof typeof LISTS) =>
  (await seedDeck(reader.id, [{ kind: 'word_set', list }], { name })).deck;
const next = async (deck: number | null = null, have: string[] = []) =>
  nextStudyCards(TestDataSource, reader, await settings(), {
    have,
    inDecks: have.map(() => deck),
    limit: 60,
    locale: 'en',
    deck,
  });
/** Begins so many of the words that a deck gives, each done with for today. */
async function study(deck: number, count: number): Promise<string[]> {
  const { cards } = await next(deck);
  expect(cards.length).toBeGreaterThanOrEqual(count);
  const words = Object.values(LISTS).flat();
  const answers = cards.slice(0, count).map((card) => {
    const word = words.find((one) => keyOf(one) === card.key);
    if (!word) throw new Error('A card of no list came');
    return knew(word, now, { deckId: deck, sourceId: card.source });
  });
  await saveReviews(TestDataSource, reader.id, answers);
  return answers.map(({ key }) => key);
}
const askFor = async (count: number) => askForMoreWords(TestDataSource, reader, await settings(), count);
const remove = (deck: number, moveTo: number | null = null) =>
  deleteDeck(TestDataSource, reader.id, deck, { moveTo, lose: false });
/** Makes today a day without new words. */
async function rest() {
  const weekdayLoad = [1, 1, 1, 1, 1, 1, 1];
  weekdayLoad[studyWeekday(todayOf(await settings()))] = 0;
  await updateStudySettings(TestDataSource, reader.id, { options: { weekdayLoad } });
}

beforeEach(async () => {
  pickScenes.mockReset().mockResolvedValue(new Map());
  search.mockReset().mockResolvedValue({ aggregations: { words: { buckets: [] } } });
  resetStudySourceCaches();
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords(Object.values(LISTS).flat());
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  for (const [slug, words] of Object.entries(LISTS)) {
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], $3)`,
      [slug, words.map(({ id }) => id), words.length],
    );
  }
  resetWordSetCache();
  await updateStudySettings(TestDataSource, reader.id, { newPerDay: LIMIT });
  now = Date.now();
});

describe('a new deck', () => {
  it('begins with its own amount after another one with extra words is deleted', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await study(deck, LIMIT);
    expect(await fresh()).toEqual({ A: 0 });
    await askFor(20);
    expect(await fresh()).toEqual({ A: 20 });
    await study(deck, 6);
    expect(await fresh()).toEqual({ A: 14 });

    await remove(deck);
    const other = await learnFrom('New', 'jlpt-n4');
    expect(await fresh()).toEqual({ New: LIMIT });
    expect((await summary()).counts).toMatchObject({ newLeft: LIMIT, newDone: 16 });
    expect((await next()).cards).toHaveLength(LIMIT);
    expect((await next(other)).cards).toHaveLength(LIMIT);
  });

  it('takes no part of what was asked for in the one beside it', async () => {
    await study(await learnFrom('A', 'jlpt-n5'), LIMIT);
    await askFor(5);
    await learnFrom('New', 'jlpt-n4');
    expect(await fresh()).toEqual({ A: 5, New: LIMIT });
  });

  it('gives nothing over its amount because of an extra that was kept for no deck', async () => {
    // How it was written before each deck had its own.
    await TestDataSource.query(
      `UPDATE "StudySettings" SET options = options || jsonb_build_object('extraNew', $2::jsonb) WHERE user_id = $1`,
      [reader.id, JSON.stringify({ day: todayOf(await settings()), count: 23 })],
    );
    await learnFrom('New', 'jlpt-n4');
    expect(await fresh()).toEqual({ New: LIMIT });
  });
});

describe('the words asked for', () => {
  it('stay on top of the amount of their deck when it is lowered', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await study(deck, LIMIT);
    await askFor(20);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5 });
    expect(await fresh()).toEqual({ A: 15 });
    await study(deck, 6);
    expect(await fresh()).toEqual({ A: 9 });
  });

  it('come even if the amount was lowered below what is done', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await study(deck, LIMIT);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 2 });
    await askFor(5);
    expect(await fresh()).toEqual({ A: 5 });
    await askFor(5);
    expect(await fresh()).toEqual({ A: 10 });
  });

  it('come back with their deck, and are for one day', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await study(deck, LIMIT);
    await askFor(20);
    await study(deck, 6);
    await remove(deck);
    await restoreDeck(TestDataSource, reader.id, deck, null);
    expect(await fresh()).toEqual({ A: 14 });

    vi.useFakeTimers({ toFake: ['Date'], now: now + DAY });
    try {
      expect(await fresh()).toEqual({ A: LIMIT });
    } finally {
      vi.useRealTimers();
    }
  });

  it('are of the first decks that have them, one after another', async () => {
    // The last one made goes first.
    const second = await learnFrom('B', 'jlpt-n5');
    const first = await learnFrom('A', 'jlpt-n3');
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 3 });
    await study(first, 3);
    await study(second, 3);
    expect((await askFor(5)).options.extraNew?.decks).toEqual({ [first]: 1, [second]: 4 });
    expect(await fresh()).toEqual({ A: 1, B: 4 });
    // What a page holds of a deck leaves the room of the other as it is.
    const { cards } = await next(second);
    expect(
      (
        await next(
          second,
          cards.map(({ key }) => key),
        )
      ).cards,
    ).toEqual([]);
    expect((await next(first)).cards).toHaveLength(1);
  });

  it('are not of a deck that brings none today', async () => {
    const second = await learnFrom('B', 'jlpt-n5');
    const first = await learnFrom('A', 'jlpt-n4');
    await study(first, LIMIT);
    await study(second, LIMIT);
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() - interval '1 minute' WHERE deck_id = $1`, [
      first,
    ]);
    await updateDeck(TestDataSource, reader.id, first, { own: { pauseNewAbove: 1 }, usual: [] });
    await askFor(5);
    expect(await fresh()).toEqual({ A: 0, B: 5 });
  });

  it('are none while they catch up', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await study(deck, LIMIT);
    await askFor(5);
    const day = todayOf(await settings());
    await updateStudySettings(TestDataSource, reader.id, { options: { catchUp: { perDay: 20, since: day } } });
    expect(await fresh()).toEqual({ A: 0 });
  });

  it('go on top of the saved ones that are still to come on a day of rest', async () => {
    const deck = await learnFrom('A', 'jlpt-n5');
    await rest();
    await addCards(
      TestDataSource,
      reader.id,
      LISTS['jlpt-n4'].slice(0, 2).map(({ id, kana }) => ({
        wordId: id,
        reading: kana[0] ?? '',
        origin: 'word',
        deckId: deck,
      })),
    );
    expect(await fresh()).toEqual({ A: 2 });
    await askFor(5);
    expect(await fresh()).toEqual({ A: 7 });
  });
});

describe('what was begun today', () => {
  it('counts in its deck, wherever its cards go', async () => {
    const second = await learnFrom('B', 'jlpt-n4');
    const first = await learnFrom('A', 'jlpt-n5');
    const keys = await study(first, LIMIT);
    expect(await fresh()).toEqual({ A: 0, B: LIMIT });
    await changeDeck(TestDataSource, reader.id, keys, second);
    expect(await fresh()).toEqual({ A: 0, B: LIMIT });
  });

  it('takes nothing from the deck that gets the cards of a deleted one', async () => {
    const second = await learnFrom('B', 'jlpt-n4');
    const first = await learnFrom('A', 'jlpt-n5');
    await study(first, LIMIT);
    await remove(first, second);
    expect(await fresh()).toEqual({ B: LIMIT });
    await restoreDeck(TestDataSource, reader.id, first, null);
    expect(await fresh()).toEqual({ A: 0, B: LIMIT });
  });

  it('counts so for the reviews of a deck that wants only some a day', async () => {
    const second = await learnFrom('B', 'jlpt-n4');
    const first = await learnFrom('A', 'jlpt-n5');
    const [done, left, other] = [...LISTS['jlpt-n5'].slice(0, 2), ...LISTS['jlpt-n4']] as [
      SeedWord,
      SeedWord,
      SeedWord,
    ];
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 0, options: { maxReviews: 1 } });
    await saveReviews(TestDataSource, reader.id, [
      ...[done, left].map((word) => knew(word, now - 9 * DAY, { deckId: first })),
      knew(other, now - 9 * DAY, { deckId: second }),
    ]);
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() - interval '1 minute' WHERE user_id = $1`, [
      reader.id,
    ]);
    const due = async () => Object.fromEntries((await summary()).decks.map(({ name, today }) => [name, today.due]));
    expect(await due()).toEqual({ A: 1, B: 1 });
    await saveReviews(TestDataSource, reader.id, [knew(done, now, { deckId: first })]);
    expect(await due()).toEqual({ A: 0, B: 1 });
    await changeDeck(TestDataSource, reader.id, [keyOf(done)], second);
    expect(await due()).toEqual({ A: 0, B: 1 });
  });

  it('gives its place back when it is undone after its card moved', async () => {
    const second = await learnFrom('B', 'jlpt-n4');
    const first = await learnFrom('A', 'jlpt-n5');
    const word = LISTS['jlpt-n5'][0] as SeedWord;
    const answer = knew(word, now, { deckId: first });
    await saveReviews(TestDataSource, reader.id, [answer]);
    await changeDeck(TestDataSource, reader.id, [answer.key], second);
    expect(await fresh()).toEqual({ A: 9, B: LIMIT });
    await undoReview(TestDataSource, reader.id, answer.clientId);
    // Its card waits in the other one now, as one more of its words.
    expect(await fresh()).toEqual({ A: LIMIT, B: LIMIT });
  });

  it('counts where its card is when the answer is from before each one said its deck', async () => {
    const second = await learnFrom('B', 'jlpt-n4');
    const first = await learnFrom('A', 'jlpt-n5');
    const keys = await study(first, 4);
    await TestDataSource.query(`UPDATE "StudyReview" SET deck_id = NULL WHERE user_id = $1`, [reader.id]);
    expect(await fresh()).toEqual({ A: 6, B: LIMIT });
    await changeDeck(TestDataSource, reader.id, keys, second);
    expect(await fresh()).toEqual({ A: LIMIT, B: 6 });
  });
});
