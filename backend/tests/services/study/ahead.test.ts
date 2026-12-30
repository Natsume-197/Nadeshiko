import { beforeEach, describe, expect, it, vi } from 'vitest';
import { studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { studyDayStart, studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { failed, KAO, keyOf, knew, MINUTE, seedDeck, seedWords, TABERU } from '../../helpers/studyFixtures';
import { manyWords, storeWords } from './import/files';

const pickScenes = vi.hoisted(() => vi.fn());
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search: async () => ({ aggregations: {} }) },
}));

import { actOnCards } from '@app/services/study/actions';
import { AHEAD_CARDS, studyAhead } from '@app/services/study/ahead';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, todayOf, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

let reader: User;
let today: number;
/** The deck that all the cards here are in, unless it says another thing. */
let deck: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const set = (options: Partial<StudyOptions>, more: { newPerDay?: number } = {}) =>
  updateStudySettings(TestDataSource, reader.id, { options, ...more });
const ahead = async () => studyAhead(TestDataSource, reader, await settings(), 'en');

/** One word per item: reviewed ten days before the day it is due, `due` days from today. Null has never been seen. */
async function have(due: ReadonlyArray<number | null>, from = 0, deckId = deck): Promise<string[]> {
  const words = manyWords(from + due.length).slice(from);
  await storeWords(words);
  const startOf = (day: number) => new Date(studyDayStart(day, 'UTC', 4)).toISOString();
  await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, state, stability, difficulty, due_at, last_review_at,
                              interval_days, reps, added_from, deck_id)
     SELECT $1, v.word_id, v.reading, CASE WHEN v.seen IS NULL THEN 0 ELSE 2 END, 10, 5, COALESCE(v.due_at, now()),
            v.seen, 10, 3, 'word', $6
       FROM unnest($2::int[], $3::text[], $4::timestamptz[], $5::timestamptz[]) AS v(word_id, reading, due_at, seen)`,
    [
      reader.id,
      words.map((word) => word.id),
      words.map((word) => word.kana),
      due.map((day) => (day === null ? null : startOf(today + day))),
      due.map((day) => (day === null ? null : startOf(today + day - 10))),
      deckId,
    ],
  );
  return words.map((word) => studyCardKey(word.id, word.kana));
}

beforeEach(async () => {
  pickScenes.mockReset().mockResolvedValue(new Map());
  resetStudySourceCaches();
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, KAO]);
  resetWordSetCache();
  today = todayOf(await settings());
  ({ deck } = await seedDeck(reader.id));
});

const dealt = ({ cards }: Awaited<ReturnType<typeof ahead>>) =>
  Object.fromEntries(cards.map((card) => [card.key, card.day - today]));

it('gives what comes up on each of the next days, and new words for every one of them', async () => {
  await set({}, { newPerDay: 2 });
  const [late, now, tomorrow, after, far] = await have([-3, 0, 1, 2, 3]);
  const fresh = await have([null, null, null, null, null, null, null], 5);
  await saveReviews(TestDataSource, reader.id, [failed(KAO, Date.now() - MINUTE, { deckId: deck })]);

  const plan = await ahead();

  // KAO was new today, so one of the two new words of today is done.
  expect(plan.days).toEqual([
    { day: today, rooms: {}, fresh: { [deck]: 1 } },
    { day: today + 1, rooms: {}, fresh: { [deck]: 2 } },
    { day: today + 2, rooms: {}, fresh: { [deck]: 2 } },
  ]);
  expect(dealt(plan)).toEqual({
    [keyOf(KAO)]: 0,
    [late as string]: 0,
    [now as string]: 0,
    [tomorrow as string]: 1,
    [after as string]: 2,
    [fresh[0] as string]: 0,
    [fresh[1] as string]: 1,
    [fresh[2] as string]: 1,
    [fresh[3] as string]: 2,
    [fresh[4] as string]: 2,
  });
  expect(plan.cards[0]).toMatchObject({ key: keyOf(KAO), schedule: { state: 'learning' }, word: { headword: '顔' } });
  expect(dealt(plan)).not.toHaveProperty(far as string);
});

it('looks at what the reader knows in every card of each day, without Plus too', async () => {
  await have([...Array.from({ length: 12 }, () => 0), ...Array.from({ length: 12 }, () => 1)]);
  const days = dealt(await ahead());
  const looked = pickScenes.mock.calls.flatMap(([, requests, by]) =>
    by.personalized ? (requests as Array<{ key: string }>).map(({ key }) => days[key]) : [],
  );
  expect([0, 1].map((day) => looked.filter((of) => of === day).length)).toEqual([12, 12]);
});

it('leaves out what is paused or removed', async () => {
  const [paused, removed, left] = (await have([0, 0, 0])) as [string, string, string];
  await actOnCards(TestDataSource, reader.id, 'suspend', [paused]);
  await actOnCards(TestDataSource, reader.id, 'remove', [removed]);

  expect(dealt(await ahead())).toEqual({ [left]: 0 });
});

it('gives a card by ear from the first day on which its word is not read', async () => {
  const [asked, readToday, later, late] = (await have([0, 0, 2, 0])) as [string, string, string, string];
  /** The same word by ear, due that many days from today. */
  const byEar = async (key: string, due: number) => {
    await TestDataSource.query(
      `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, stability, difficulty, due_at, last_review_at,
                                interval_days, reps, added_from, deck_id)
       VALUES ($1, $2, $3, 1, 2, 10, 5, $4, now() - interval '9 days', 10, 3, 'word', $5)`,
      [
        reader.id,
        Number(key.split(':')[0]),
        key.split(':')[1],
        new Date(studyDayStart(today + due, 'UTC', 4)).toISOString(),
        deck,
      ],
    );
    return key.replace('reading', 'listening');
  };
  const ears = [await byEar(asked, 0), await byEar(readToday, -2), await byEar(later, 0), await byEar(late, -3)];
  await saveReviews(TestDataSource, reader.id, [{ ...knew(KAO, Date.now()), key: readToday }]);

  expect(dealt(await ahead())).toEqual({
    [asked]: 0,
    [ears[0] as string]: 1,
    [ears[1] as string]: 1,
    [later]: 2,
    [ears[2] as string]: 0,
    [late]: 0,
    [ears[3] as string]: 0,
  });
});

describe('what each day has room for', () => {
  it('is the calm pace after a break for all the decks together, less what was done today, and no new words', async () => {
    const { deck: other } = await seedDeck(reader.id, [], { name: 'Other', settings: { maxReviews: 1 } });
    const keys = [...(await have([-9, -8, -7])), ...(await have([-6, 1], 3, other))];
    await set({ catchUp: { perDay: 2, since: today } });
    await saveReviews(TestDataSource, reader.id, [{ ...knew(KAO, Date.now()), key: keys[0] as string }]);

    const { days, cards } = await ahead();

    expect(days.map(({ rooms, fresh }) => [rooms, fresh])).toEqual([
      [{ 0: 1 }, {}],
      [{ 0: 2 }, {}],
      [{ 0: 2 }, {}],
    ]);
    expect(cards).toHaveLength(4);
  });

  it('is less by each answer of today, when a failed word takes a place each time', async () => {
    const [failedToday] = await have([-2, -1, 0, 1]);
    await set({ maxReviews: 5, countFails: true });
    const answer = { ...failed(KAO, Date.now() - MINUTE), key: failedToday as string };
    await saveReviews(TestDataSource, reader.id, [answer]);

    // The device counts by itself the one that comes back.
    const rooms = async () => (await ahead()).days.map((day) => day.rooms[deck]);
    expect(await rooms()).toEqual([4, 5, 5]);
    await set({ countFails: false });
    expect(await rooms()).toEqual([4, 5, 5]);
    await saveReviews(TestDataSource, reader.id, [{ ...answer, ...failed(KAO, Date.now()), key: answer.key }]);
    expect((await rooms())[0]).toBe(4);
    await set({ countFails: true });
    expect((await rooms())[0]).toBe(3);
  });

  it('is what each deck says, with the settings that each one has for itself', async () => {
    const { deck: other } = await seedDeck(reader.id, [], { name: 'Other', settings: { maxReviews: 3, newPerDay: 2 } });
    await have([null, null, null, 0]);
    await have([null, null, null, 0], 4, other);
    await set({}, { newPerDay: 1 });

    const { days, decks } = await ahead();

    expect(days.map(({ rooms }) => rooms)).toEqual([{ [other]: 3 }, { [other]: 3 }, { [other]: 3 }]);
    // A deck whose words are over brings no more.
    expect(days.map(({ fresh }) => fresh)).toEqual([
      { [deck]: 1, [other]: 2 },
      { [deck]: 1, [other]: 1 },
      { [deck]: 1 },
    ]);
    expect(decks).toEqual([{ id: other, settings: { maxReviews: 3, newPerDay: 2 } }]);
  });

  it('is no new words for a deck where too many reviews wait, and on a day off only the ones the reader saved', async () => {
    const { deck: other } = await seedDeck(reader.id, [], { name: 'Other', settings: { pauseNewAbove: 0 } });
    const words = manyWords(15).slice(12);
    await storeWords(words);
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ('jlpt-n5', 'N5', '{}', $1, 3)
       ON CONFLICT (slug) DO UPDATE SET word_ids = $1, word_count = 3`,
      [words.map(({ id }) => id)],
    );
    const { deck: list } = await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n5' }], { name: 'List' });
    await have([null, null, null, 1, 1, 1]);
    await have([null, null, null, 1, 1, 1], 6, other);
    const weekdayLoad = [1, 1, 1, 1, 1, 1, 1];
    weekdayLoad[studyWeekday(today + 2)] = 0;
    await set({ weekdayLoad, pauseNewAbove: 2 }, { newPerDay: 1 });

    expect((await ahead()).days.map(({ fresh }) => fresh)).toEqual([
      { [list]: 1, [deck]: 1, [other]: 1 },
      { [list]: 1, [other]: 1 },
      { [deck]: 1, [other]: 1 },
    ]);
  });
});

it('has no new words on the days that cannot take all the reviews, with the ones that the days before leave', async () => {
  await have([null, null, null, 0, 0, 0, 0, 1]);
  await set({ maxReviews: 2, pauseNewAbove: 'day' }, { newPerDay: 1 });
  const fresh = async () => (await ahead()).days.map((day) => day.fresh);
  // Four today and one tomorrow: two are left for tomorrow, and one for the day after it.
  expect(await fresh()).toEqual([{}, {}, { [deck]: 1 }]);

  await set({ maxReviews: 3 });
  expect(await fresh()).toEqual([{}, { [deck]: 1 }, { [deck]: 1 }]);
  await set({ maxReviews: 4 });
  expect(await fresh()).toEqual([{ [deck]: 1 }, { [deck]: 1 }, { [deck]: 1 }]);
});

it('fits the most cards a device keeps, and new words keep their place among them', async () => {
  await set({}, { newPerDay: 5 });
  await have(Array.from({ length: AHEAD_CARDS + 40 }, (_, i) => i % 2));
  await have(Array(20).fill(null), AHEAD_CARDS + 40);

  const { cards } = await ahead();

  expect(cards).toHaveLength(AHEAD_CARDS);
  const count = (isNew: boolean, day: number) =>
    cards.filter((card) => (card.schedule.state === 'new') === isNew && card.day === today + day).length;
  expect([0, 1, 2].map((day) => count(true, day))).toEqual([5, 5, 5]);
  // Today comes before tomorrow.
  expect([count(false, 0), count(false, 1)]).toEqual([120, AHEAD_CARDS - 15 - 120]);
});
