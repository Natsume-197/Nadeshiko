import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import type { User } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { cardStats } from '@app/services/study/cardStats';
import { onlyDeck } from '@app/services/study/decks';
import { loadStudySettings, updateStudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  KAO,
  keyOf,
  NOMU,
  seedAnkiDeck,
  seedDeck,
  seedTitle,
  type SeedWord,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

setupTestSuite();

const NANI: SeedWord = { id: 1577100, kanji: ['何'], kana: ['なに'], gloss: 'what' };
const NEKO: SeedWord = { id: 1467640, kanji: ['猫'], kana: ['ねこ'], gloss: 'cat' };

let reader: User;
let other: User;

interface Card {
  /** 0 new, 1 learning, 2 in review, 3 learning again. */
  state?: number;
  days?: number;
  due?: string;
  last?: string | null;
  created?: string;
  stability?: number | null;
  difficulty?: number | null;
  owner?: User;
  deck?: number | null;
}
const card = (
  word: SeedWord,
  {
    state = 2,
    days = 0,
    due = '2026-04-05T04:00:00Z',
    last = state === 0 ? null : '2026-03-20T12:00:00Z',
    created = '2026-03-01T12:00:00Z',
    stability = state === 0 ? null : days,
    difficulty = state === 0 ? null : 5.5,
    owner = reader,
    deck = null,
  }: Card = {},
) =>
  TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, interval_days, due_at, last_review_at, created_at,
                              stability, difficulty, added_from, deck_id)
     VALUES ($1, $2, $3, 0, $4, $5, $6, $7, $8, $9, $10, 'list', $11)`,
    [owner.id, word.id, word.kana[0], state, days, due, last, created, stability, difficulty, deck],
  );
const stats = async (deck: number | null = null) =>
  cardStats(
    TestDataSource,
    reader.id,
    await loadStudySettings(TestDataSource, reader.id),
    await onlyDeck(TestDataSource, reader.id, deck),
  );
const NONE = { new: 0, learning: 0, relearning: 0, young: 0, mature: 0, known: 0, paused: 0, buried: 0 };
/** The percents that have something. */
const at = (percents: readonly number[]) => percents.flatMap((cards, percent) => (cards > 0 ? [[percent, cards]] : []));

beforeEach(async () => {
  // A Tuesday. The day ends at four in the morning, in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-03-31T10:00:00Z') });
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI, NANI, NEKO]);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('how the cards are', () => {
  it('is told by where each one stands, without the removed ones nor those of others', async () => {
    await card(TABERU, { state: 0, due: '2026-03-30T12:00:00Z' });
    await card(NOMU, { state: 1, due: '2026-03-31T10:05:00Z' });
    await card(KAO, { state: 3, due: '2026-03-31T10:05:00Z' });
    await card(YABAI, { days: 20 });
    await card(NANI, { days: 21 });
    await card(NEKO, { days: 90 });
    await card(NEKO, { days: 90, owner: other });
    expect((await stats()).counts).toEqual({ ...NONE, new: 1, learning: 1, relearning: 1, young: 1, mature: 2 });

    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NEKO)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(KAO)]);
    await actOnCards(TestDataSource, reader.id, 'known', [keyOf(TABERU)]);
    expect((await stats()).counts).toEqual({ ...NONE, learning: 1, young: 1, mature: 1, known: 1, paused: 1 });

    // A word marked as known without a StudyCard row is counted under known too, without counting as an added card.
    const markOnly: SeedWord = { id: 1051960, kana: ['コーヒー'], gloss: 'coffee' };
    await seedWords([markOnly]);
    const addedBefore = (await stats()).added;
    await actOnCards(TestDataSource, reader.id, 'known', [`${markOnly.id}:こーひー:reading`]);
    const after = await stats();
    expect(after.counts).toEqual({ ...NONE, learning: 1, young: 1, mature: 1, known: 2, paused: 1 });
    expect(after.added).toEqual(addedBefore);
  });

  it('counts apart the ones that wait for another day', async () => {
    await card(TABERU, { state: 0, due: '2026-03-30T12:00:00Z' });
    await card(NOMU, { days: 9, due: '2026-03-31T04:00:00Z' });
    await card(KAO, { days: 9, due: '2026-04-01T04:00:00Z', last: '2026-03-23T12:00:00Z' });
    await card(YABAI, { days: 30, due: '2026-03-31T04:00:00Z' });
    expect((await stats()).counts).toEqual({ ...NONE, new: 1, young: 2, mature: 1 });

    await actOnCards(TestDataSource, reader.id, 'later', [keyOf(TABERU), keyOf(NOMU)]);
    expect((await stats()).counts).toEqual({ ...NONE, young: 1, mature: 1, buried: 2 });
  });

  it('is told by days, by how hard they are and by how well they are remembered now', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 6 } });
    await card(TABERU, { days: 10, stability: 9.6, difficulty: 1, last: '2026-03-31T09:00:00Z' });
    await card(NOMU, { days: 10, stability: 40.2, difficulty: 10, last: '2026-02-19T12:00:00Z' });
    await card(KAO, { days: 200, stability: 0.3, difficulty: 5.5, last: '2025-03-31T12:00:00Z' });
    await card(YABAI, { state: 1, difficulty: 7, stability: 2 });
    await card(NANI, { state: 3, stability: 1.4, difficulty: 9.9 });
    await card(NEKO, { state: 0 });

    const { intervals, stability, difficulty, recall } = await stats();

    // What is being learned for the first time has no days yet, and what is learned again has none of its own.
    expect(intervals).toEqual([
      [10, 2],
      [200, 1],
    ]);
    expect(stability).toEqual([
      [1, 2],
      [10, 1],
      [40, 1],
    ]);
    expect(at(difficulty)).toEqual([
      [0, 1],
      [50, 1],
      [98, 1],
      [99, 1],
    ]);
    expect([difficulty.length, recall.length]).toEqual([100, 100]);
    const seen = at(recall).map(([percent]) => percent ?? 0);
    expect(at(recall).reduce((sum, [, cards]) => sum + (cards ?? 0), 0)).toBe(4);
    expect([seen[0], seen.at(-1)]).toEqual([expect.any(Number), 99]);
    // The one whose stability is up is remembered nine times in ten.
    expect(seen).toContain(90);
    expect(seen[0]).toBeLessThan(40);
  });

  it('knows how many days ago each one was added', async () => {
    await card(TABERU, { created: '2026-03-31T04:00:00Z' });
    await card(NOMU, { created: '2026-03-31T03:59:59Z' });
    await card(KAO, { created: '2026-03-30T04:00:00Z' });
    await card(YABAI, { created: '2020-03-31T12:00:00Z' });

    expect((await stats()).added).toEqual([
      [0, 1],
      [1, 2],
      [2191, 1],
    ]);
  });

  it('is all zeros without cards', async () => {
    expect(await stats()).toEqual({
      day: expect.any(Number),
      counts: NONE,
      due: [],
      load: 0,
      added: [],
      intervals: [],
      stability: [],
      difficulty: new Array(100).fill(0),
      recall: new Array(100).fill(0),
    });
  });
});

describe('when they come back', () => {
  it('is told by day, and by how late the late ones are', async () => {
    await card(TABERU, { days: 5, due: '2026-03-26T04:00:00Z' });
    await card(NOMU, { days: 4, due: '2026-04-01T03:59:59Z' });
    await card(KAO, { days: 2, due: '2026-04-01T04:00:00Z' });
    await card(YABAI, { days: 400, due: '2027-05-05T04:00:00Z' });
    await card(NANI, { state: 1, due: '2026-03-31T10:10:00Z' });
    await card(NEKO, { state: 0 });

    const { due, load } = await stats();

    expect(due).toEqual([
      [-5, 1],
      [0, 2],
      [1, 1],
      [400, 1],
    ]);
    // A fifth, a fourth, a half and a whole one, of each day.
    expect(load).toBe(2);
  });

  it('leaves out what does not come by itself', async () => {
    await card(TABERU, { days: 5 });
    await card(NOMU, { days: 5 });
    await card(YABAI, { days: 30, due: '2026-03-31T04:00:00Z' });
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(TABERU)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(NOMU)]);

    expect((await stats()).due).toEqual([[0, 1]]);
  });
});

describe('with a deck of their Anki', () => {
  const DAY = 86_400_000;
  let theirs: number;
  let deckOfTheirs: number;
  let own: number;
  beforeEach(async () => {
    const now = Date.now();
    own = (await seedDeck(reader.id)).deck;
    await card(TABERU, { days: 9, deck: own });
    await card(NANI, { days: 9, deck: own });
    theirs = await seedAnkiDeck(
      reader.id,
      [
        // It is in both, and it is asked there.
        { word: TABERU, state: 2, days: 40, dueAt: now + 5 * DAY, last: now - 35 * DAY },
        { word: TABERU, state: 2, days: 3, dueAt: now + 2 * DAY, last: now - DAY, second: true },
        { word: '顔を洗う', state: 3, dueAt: now + 60_000, last: now - 60_000 },
        { word: KAO, state: 2, days: 30, dueAt: now - 3 * DAY, last: now - 33 * DAY, suspended: true },
        { word: NOMU },
      ],
      { first: now - 20 * DAY },
    );
    [{ id: deckOfTheirs }] = await TestDataSource.query(`SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1`, [theirs]);
  });

  it('has its words too, once, and each of its cards on its day', async () => {
    const { counts, due, load, intervals, added } = await stats();

    expect(counts).toEqual({ ...NONE, new: 1, relearning: 1, young: 1, mature: 1, paused: 1 });
    expect(due).toEqual([
      [0, 1],
      [2, 1],
      [5, 2],
    ]);
    // One a day of the one being learned, and a third of another.
    expect(load).toBe(1);
    expect(intervals).toEqual([
      [9, 1],
      [30, 1],
      [40, 1],
    ]);
    expect(added).toEqual([
      [20, 4],
      [30, 1],
    ]);
  });

  it('can be looked at alone, as any other', async () => {
    const [mine, inAnki] = [await stats(own), await stats(deckOfTheirs)];

    expect([mine.counts, mine.due]).toEqual([{ ...NONE, young: 1 }, [[5, 1]]]);
    expect(inAnki.counts).toEqual({ ...NONE, new: 1, relearning: 1, mature: 1, paused: 1 });
    expect(inAnki.due).toEqual([
      [0, 1],
      [2, 1],
      [5, 1],
    ]);
    expect((await stats(own + 1000)).counts).toEqual(NONE);
  });

  it('says which ones Anki has left for tomorrow, and how firm they are', async () => {
    const until = (card: number, hours: number) =>
      TestDataSource.query(
        `UPDATE "AnkiEntry" SET buried_until = now() + $2 * interval '1 hour', due_at = $3 WHERE card_id = $1`,
        [Date.now() - 20 * DAY + card, hours, new Date(Date.now() - 2 * DAY)],
      );
    // 食べる waits. 飲む, which is new, was let go already.
    await until(0, 5);
    await until(4, -5);

    const { counts, due, stability } = await stats(deckOfTheirs);
    expect(counts).toEqual({ ...NONE, new: 1, relearning: 1, buried: 1, paused: 1 });
    expect(due).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(stability).toEqual([
      [1, 1],
      [30, 1],
      [40, 1],
    ]);
  });

  it('is remembered as its deck in Anki says', async () => {
    const share = async () =>
      (await stats(deckOfTheirs)).recall.flatMap((cards, percent) => (cards > 0 ? [percent] : []));
    const usual = await share();
    const weights = [...FSRS6_DEFAULT_WEIGHTS.slice(0, 20), 0.5];
    const setup = { utcOffset: 0, dayStartHour: 4, buttons: 4, presets: [{ weights }] };
    await TestDataSource.query(`UPDATE "AnkiDeck" SET rules = $2 WHERE id = $1`, [theirs, JSON.stringify(setup)]);
    expect(await share()).not.toEqual(usual);
  });

  it('gives no dates while it is paused', async () => {
    await TestDataSource.query(`UPDATE "AnkiDeck" SET status = 'paused' WHERE id = $1`, [theirs]);

    const { due } = await stats();

    expect(due).toEqual([[5, 2]]);
  });
});

describe('the cards of a paused source', () => {
  it('come no day when they wait too', async () => {
    const { media } = await seedTitle();
    const { deck, sources } = await seedDeck(reader.id, [{ kind: 'media', media: media.publicId }]);
    await card(TABERU, { days: 9, deck });
    await TestDataSource.query(`UPDATE "StudyCard" SET source_id = $2 WHERE user_id = $1`, [reader.id, sources[0]]);
    await TestDataSource.query(`UPDATE "StudySource" SET active = false WHERE id = $1`, [sources[0]]);
    await updateStudySettings(TestDataSource, reader.id, { options: { pausedWait: false } });
    expect((await stats()).due).toEqual([[5, 1]]);

    await updateStudySettings(TestDataSource, reader.id, { options: { pausedWait: true } });
    expect(await stats()).toMatchObject({ due: [], load: 0 });
  });
});
