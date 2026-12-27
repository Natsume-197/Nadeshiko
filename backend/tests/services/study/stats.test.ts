import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { studyDayIso } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ByKind, StatsRange } from '@brigadasos/nadeshiko-shared/studyApi';
import type { User } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { onlyDeck } from '@app/services/study/decks';
import { loadStudySettings, type StudySettings } from '@app/services/study/settings';
import {
  latestAnswers,
  spreadOut,
  studyCalendar,
  studyHistory,
  studyStats,
  wordsKnown,
} from '@app/services/study/stats';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  dayInAnki,
  KAO,
  keyOf,
  NOMU,
  seedAnkiDeck,
  seedAnkiLog,
  seedDeck,
  type SeedWord,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

setupTestSuite();

const NANI: SeedWord = { id: 1577100, kanji: ['何'], kana: ['なに', 'なん'], gloss: 'what' };

let reader: User;
let other: User;

const settings = async (changes: Partial<StudySettings> = {}) => ({
  ...(await loadStudySettings(TestDataSource, reader.id)),
  ...changes,
});
/** Of a deck, or of all of them. */
interface Asked extends Partial<StudySettings> {
  deck?: number;
}
const only = (deck: number | undefined) => onlyDeck(TestDataSource, reader.id, deck ?? null);
const stats = async (range: StatsRange = 30, { deck, ...changes }: Asked = {}) =>
  studyStats(TestDataSource, reader.id, await settings(changes), range, await only(deck));
const history = async ({ deck, ...changes }: Asked = {}) =>
  studyHistory(TestDataSource, reader.id, await settings(changes), await only(deck));

interface Given {
  at: string;
  /** What it gave: days when positive, seconds when negative. */
  gave: number;
  rating?: number;
  /** Before the answer: 0 new, 1 learning, 2 in review, 3 learning again. */
  state?: number;
  ms?: number;
  undone?: boolean;
  id?: string;
}
interface Where {
  owner?: User;
  kind?: number;
  dueAt?: string;
  deck?: number | null;
}
/** A card with these answers, as the last one left it. */
async function card(
  word: SeedWord,
  answers: Given[],
  { owner = reader, kind = 0, dueAt = '2026-04-01T04:00:00Z', deck = null }: Where = {},
): Promise<void> {
  const last = answers.filter((answer) => !answer.undone).at(-1);
  const state = !last || (last.rating === 0 && last.gave === 0) ? 0 : last.gave > 0 ? 2 : 3;
  const [{ id }] = await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, interval_days, due_at, added_from, deck_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'list', $8) RETURNING id`,
    [owner.id, word.id, word.kana[0], kind, state, Math.max(0, last?.gave ?? 0), dueAt, deck],
  );
  for (const { at, gave, rating = 3, state: before = 2, ms = 6_000, undone = false, id: clientId } of answers) {
    await TestDataSource.query(
      `INSERT INTO "StudyReview"
         (user_id, client_id, card_id, reviewed_at, interval, rating, state_before, duration_ms, undone_at)
       VALUES ($1, COALESCE($2::uuid, gen_random_uuid()), $3, $4, $5, $6, $7, $8, CASE WHEN $9 THEN now() END)`,
      [owner.id, clientId ?? null, id, at, gave, rating, before, ms, undone],
    );
  }
}

const NONE: ByKind = { learning: 0, relearning: 0, young: 0, mature: 0 };
/** The points with something in them, by the day they begin. */
const done = ({ points }: Awaited<ReturnType<typeof stats>>) =>
  points
    .filter(({ answers }) => Object.values(answers).some((count) => count > 0))
    .map(({ day, answers, minutes }) => [studyDayIso(day), answers, minutes]);

beforeEach(async () => {
  // A Tuesday. In Madrid the clocks had gone forward on Sunday the 29th.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-03-31T10:00:00Z') });
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI, NANI]);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('what was answered in a range', () => {
  it('is told by study day of the reader, also when the clocks change, and by where the card was', async () => {
    await card(TABERU, [
      { at: '2026-03-28T04:00:00+01:00', gave: -600, state: 0, ms: 90_000 },
      { at: '2026-03-29T03:59:59+02:00', gave: 1, state: 1, ms: 45_000 },
      { at: '2026-03-29T04:00:00+02:00', gave: -600, rating: 1, ms: 30_000 },
      { at: '2026-03-29T04:10:00+02:00', gave: 3, state: 3, ms: 0 },
    ]);
    await card(NOMU, [
      { at: '2026-01-02T12:00:00Z', gave: 21 },
      { at: '2026-03-31T09:00:00Z', gave: 50 },
    ]);

    const all = await stats(30, { timeZone: 'Europe/Madrid' });

    expect(done(all)).toEqual([
      ['2026-03-28', { ...NONE, learning: 2 }, { ...NONE, learning: 2.25 }],
      ['2026-03-29', { ...NONE, young: 1, relearning: 1 }, { ...NONE, young: 0.5 }],
      ['2026-03-31', { ...NONE, mature: 1 }, { ...NONE, mature: 0.1 }],
    ]);
    expect(all).toMatchObject({ range: 30, studied: 3, timed: { answers: 4, minutes: 2.85 } });
    expect(studyDayIso(all.day)).toBe('2026-03-31');
  });

  it.each([
    [30, 1, 30, '2026-03-02'],
    [90, 3, 30, '2026-01-01'],
    [364, 14, 26, '2025-04-02'],
  ] as const)('of %i days has points of %i days, %i of them', async (range, span, count, first) => {
    await card(TABERU, [
      { at: `${first}T04:00:00Z`, gave: 5 },
      { at: '2026-03-31T09:00:00Z', gave: 5 },
    ]);

    const { points, ...all } = await stats(range);

    expect(all).toMatchObject({ span, studied: 2 });
    expect(points).toHaveLength(count);
    expect([points[0], points.at(-1)]).toMatchObject([{ answers: { young: 1 } }, { answers: { young: 1 } }]);
    expect(points.map(({ day }) => day)).toEqual(points.map((_, i) => (points[0]?.day ?? 0) + i * span));
  });

  it('knows the time zones that Postgres does not', async () => {
    await card(TABERU, [
      { at: '2026-03-30T03:59:00+05:30', gave: 1 },
      { at: '2026-03-30T04:00:00+05:30', gave: 1 },
    ]);

    const all = await stats(30, { timeZone: 'Asia/Calcutta' });

    expect(done(all).map(([day]) => day)).toEqual(['2026-03-29', '2026-03-30']);
    expect([all.hours[3], all.hours[4]]).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it('leaves out what was undone, cards started over, other readers and what is older', async () => {
    await card(TABERU, [
      { at: '2026-03-02T03:00:00Z', gave: 5 },
      { at: '2026-03-20T12:00:00Z', gave: 9, undone: true },
      { at: '2026-03-21T12:00:00Z', gave: 0, rating: 0 },
      { at: '2026-03-22T12:00:00Z', gave: 1, state: 0 },
    ]);
    await card(TABERU, [{ at: '2026-03-23T12:00:00Z', gave: 4 }], { owner: other });

    expect(done(await stats())).toEqual([['2026-03-22', { ...NONE, learning: 1 }, { ...NONE, learning: 0.1 }]]);
  });

  it('says of which hour each answer was, on the clock of the reader', async () => {
    await card(TABERU, [
      // The clocks went forward at two.
      { at: '2026-03-29T01:30:00+01:00', gave: 1 },
      { at: '2026-03-29T03:30:00+02:00', gave: 1 },
      { at: '2026-03-28T23:59:59+01:00', gave: -600, rating: 1 },
      { at: '2026-03-30T23:00:00+02:00', gave: 1, rating: 2 },
    ]);

    const { hours } = await stats(30, { timeZone: 'Europe/Madrid', dayStartHour: 0 });

    expect(hours).toHaveLength(24);
    expect(hours.flatMap(([answers, right], hour) => (answers > 0 ? [[hour, answers, right]] : []))).toEqual([
      [1, 1, 1],
      [3, 1, 1],
      [23, 2, 1],
    ]);
  });

  it('counts the buttons of the ones being learned, of the young ones and of the mature', async () => {
    await card(TABERU, [
      { at: '2026-03-10T12:00:00Z', gave: -600, rating: 1, state: 0 },
      { at: '2026-03-10T12:10:00Z', gave: 5, state: 1 },
      { at: '2026-03-15T12:00:00Z', gave: 30, rating: 4 },
      { at: '2026-03-26T12:00:00Z', gave: -600, rating: 1 },
      { at: '2026-03-26T12:10:00Z', gave: 2, rating: 2, state: 3 },
    ]);

    expect((await stats()).buttons).toEqual({ learning: [1, 1, 1, 0], young: [0, 0, 0, 1], mature: [1, 0, 0, 0] });
  });

  it('is all zeros before the first answer', async () => {
    const all = await stats(90);

    expect(done(all)).toEqual([]);
    expect(all).toMatchObject({ studied: 0, timed: { answers: 0, minutes: 0 } });
    expect(all.hours).toEqual(Array.from({ length: 24 }, () => [0, 0]));
    expect(await stats('all')).toMatchObject({ span: 1, points: [{ answers: NONE }] });
  });
});

describe('everything', () => {
  /** The first and the last day each point stands for. */
  const covered = ({ span, points }: { span: number; points: Array<{ day: number }> }) =>
    points.map(({ day }) => [studyDayIso(day), studyDayIso(day + span - 1)]);

  it('goes back to the first answer in points of the same days, 30 at most', async () => {
    await card(TABERU, [
      { at: '2021-05-02T01:30:00Z', gave: -600, state: 0, ms: 30_000 },
      { at: '2021-05-02T01:40:00Z', gave: 1, state: 1, ms: 0 },
      { at: '2021-05-11T12:00:00Z', gave: 30 },
      { at: '2021-05-12T12:00:00Z', gave: 100, undone: true },
      { at: '2026-03-31T09:00:00Z', gave: -600, rating: 1 },
    ]);

    const all = await stats('all');

    expect(all).toMatchObject({ range: 'all', span: 91, studied: 3, timed: { answers: 3, minutes: 0.7 } });
    const days = covered(all);
    expect(days).toHaveLength(20);
    expect([days[0], days.at(-1)]).toEqual([
      ['2021-04-07', '2021-07-06'],
      ['2025-12-31', '2026-03-31'],
    ]);
    expect(done(all).map(([, answers]) => answers)).toEqual([
      { ...NONE, learning: 2, young: 1 },
      { ...NONE, mature: 1 },
    ]);
  });

  it('counts the words known at the end of each point', async () => {
    await card(TABERU, [
      { at: '2021-05-02T01:30:00Z', gave: 30 },
      { at: '2026-03-31T09:00:00Z', gave: 200 },
    ]);
    await card(NOMU, [
      { at: '2021-07-15T12:00:00Z', gave: 30 },
      { at: '2021-10-22T12:00:00Z', gave: -600, rating: 1 },
    ]);

    const { range, span, points } = await wordsKnown(TestDataSource, reader.id, await settings(), 'all');

    expect({ range, span }).toEqual({ range: 'all', span: 91 });
    expect(points).toHaveLength(21);
    expect(points.slice(0, 4).map(({ day, known }) => [studyDayIso(day), known])).toEqual([
      ['2021-04-06', 0],
      ['2021-07-06', 1],
      ['2021-10-05', 2],
      ['2022-01-04', 1],
    ]);
    expect(points.at(-1)).toMatchObject({ known: 1 });
  });

  it.each([
    ['2026-03-31T09:00:00Z', 1, 1],
    ['2026-03-01T09:00:00Z', 2, 16],
    ['2025-03-31T09:00:00Z', 14, 27],
    ['2025-02-05T04:00:00Z', 14, 30],
    ['2025-02-05T03:59:59Z', 28, 16],
    ['1990-01-01T12:00:00Z', 442, 30],
  ])('with a first answer on %s has points of %i days, %i of them', async (at, days, count) => {
    await card(TABERU, [{ at, gave: 5 }]);

    const { span, points } = await stats('all');

    expect([span, points.length]).toEqual([days, count]);
    expect(points[0]?.answers.young).toBe(1);
  });
});

describe('the days of the reader', () => {
  it('are every one with answers, with how many go in a row', async () => {
    await card(TABERU, [
      { at: '2024-02-10T12:00:00Z', gave: 5 },
      { at: '2026-03-28T12:00:00Z', gave: 5 },
      { at: '2026-03-29T12:00:00Z', gave: 5, undone: true },
      { at: '2026-03-30T12:00:00Z', gave: 5 },
      { at: '2026-03-31T09:00:00Z', gave: 5 },
      { at: '2026-03-31T09:01:00Z', gave: 5 },
    ]);

    const { days, since, streak, day } = await history();

    expect(days.map(([one, answers]) => [studyDayIso(one), answers])).toEqual([
      ['2024-02-10', 1],
      ['2026-03-28', 1],
      ['2026-03-30', 1],
      ['2026-03-31', 2],
    ]);
    expect([since ?? 0, day].map(studyDayIso)).toEqual(['2024-02-10', '2026-03-31']);
    expect(streak).toBe(2);
    const { options } = await settings();
    // The 29th was a Sunday.
    expect((await history({ options: { ...options, weekdayLoad: [0, 1, 1, 1, 1, 1, 1] } })).streak).toBe(3);
  });

  it('are none before the first answer', async () => {
    const { memory, ...all } = await history();

    expect(all).toMatchObject({ since: null, streak: 0, days: [], target: 0.9 });
    expect(all.today).toEqual({ answers: 0, seconds: 0, again: 0, kinds: NONE, right: 0 });
    expect(memory.all).toEqual({ young: { asked: 0, remembered: 0 }, mature: { asked: 0, remembered: 0 } });
  });

  it('say what is done today', async () => {
    await card(TABERU, [
      { at: '2026-03-31T03:59:59Z', gave: 30, ms: 60_000 },
      { at: '2026-03-31T04:00:00Z', gave: -600, rating: 1, ms: 5_000 },
      { at: '2026-03-31T04:10:00Z', gave: 5, state: 3, ms: 2_400 },
    ]);
    await card(NOMU, [
      { at: '2026-03-01T12:00:00Z', gave: 21 },
      { at: '2026-03-31T05:00:00Z', gave: 60, rating: 2, ms: 3_000 },
    ]);
    await card(KAO, [{ at: '2026-03-31T06:00:00Z', gave: -600, rating: 1, state: 0, ms: 9_000 }]);

    expect((await history()).today).toEqual({
      answers: 4,
      seconds: 19,
      again: 2,
      kinds: { learning: 1, relearning: 1, young: 0, mature: 2 },
      right: 1,
    });
  });
});

describe('how much is remembered', () => {
  const memory = async () => (await history()).memory;

  it('takes the first answer of each card a day, once it comes back in days', async () => {
    await card(TABERU, [
      { at: '2026-03-10T12:00:00Z', gave: -600, state: 0 },
      { at: '2026-03-10T12:10:00Z', gave: 5, state: 1 },
      { at: '2026-03-15T12:00:00Z', gave: -600, rating: 1 },
      { at: '2026-03-15T12:10:00Z', gave: 2, state: 3 },
      { at: '2026-03-15T20:00:00Z', gave: 3 },
      { at: '2026-03-18T12:00:00Z', gave: 7, rating: 2 },
    ]);

    expect((await memory()).all).toEqual({
      young: { asked: 2, remembered: 1 },
      mature: { asked: 0, remembered: 0 },
    });
  });

  it('tells the mature ones by the interval they had, also when they arrived with it', async () => {
    await card(TABERU, [
      { at: '2026-01-02T12:00:00Z', gave: 60 },
      { at: '2026-03-12T12:00:00Z', gave: -600, rating: 1 },
    ]);
    await card(NOMU, [
      { at: '2026-03-01T12:00:00Z', gave: 21, rating: 0, state: 0 },
      { at: '2026-03-22T12:00:00Z', gave: 50 },
    ]);
    await card(KAO, [
      { at: '2026-03-01T12:00:00Z', gave: 40, state: 0 },
      { at: '2026-03-02T12:00:00Z', gave: 20, undone: true },
      { at: '2026-03-03T12:00:00Z', gave: 20 },
      { at: '2026-03-23T12:00:00Z', gave: 45 },
    ]);

    expect((await memory()).month).toEqual({
      young: { asked: 1, remembered: 1 },
      mature: { asked: 3, remembered: 2 },
    });
  });

  it('is told of today, of yesterday and of longer and longer times', async () => {
    const days = ['2025-03-31', '2025-04-01', '2026-03-01', '2026-03-02', '2026-03-24', '2026-03-25', '2026-03-30'];
    for (const [i, word] of [TABERU, NOMU, KAO].entries()) {
      await card(
        word,
        [...days, '2026-03-31'].map((day) => ({ at: `${day}T0${i + 6}:00:00Z`, gave: 1 })),
      );
    }

    const asked = Object.entries(await memory()).map(([time, { young }]) => [time, young.asked / 3]);

    expect(asked).toEqual([
      ['today', 1],
      ['yesterday', 1],
      ['week', 3],
      ['month', 5],
      ['year', 7],
      ['all', 8],
    ]);
  });
});

describe('what comes in the next days', () => {
  beforeEach(async () => {
    const answers = [{ at: '2026-03-20T12:00:00Z', gave: 5 }];
    await card(TABERU, answers, { dueAt: '2026-03-25T04:00:00Z' });
    await card(NOMU, answers, { dueAt: '2026-04-01T03:59:59Z' });
    await card(KAO, answers, { dueAt: '2026-04-01T04:00:00Z' });
    await card(YABAI, answers, { dueAt: '2026-04-30T03:59:59Z' });
    await card(NANI, answers, { dueAt: '2026-04-30T04:00:00Z' });
  });
  const days = async (changes?: Partial<StudySettings>) =>
    (await studyCalendar(TestDataSource, reader.id, await settings(changes))).coming.flatMap(({ day, due }) =>
      due > 0 ? [[studyDayIso(day), due]] : [],
    );

  it('is each card on its day, and today what is overdue', async () => {
    expect(await days()).toEqual([
      ['2026-03-31', 2],
      ['2026-04-01', 1],
      ['2026-04-29', 1],
    ]);
  });

  it('leaves out new, paused and removed cards', async () => {
    await card(TABERU, [], { kind: 1, dueAt: '2026-03-25T04:00:00Z' });
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(TABERU)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(KAO)]);

    expect(await days()).toEqual([
      ['2026-03-31', 1],
      ['2026-04-29', 1],
    ]);
  });

  it('has a card by ear on the day after its word is read', async () => {
    await card(TABERU, [{ at: '2026-03-20T12:00:00Z', gave: 5 }], { kind: 1, dueAt: '2026-03-30T04:00:00Z' });

    expect((await days()).slice(0, 2)).toEqual([
      ['2026-03-31', 2],
      ['2026-04-01', 2],
    ]);
  });

  it('goes at the calm pace the reader chose', async () => {
    const { options } = await settings();

    expect(await days({ options: { ...options, catchUp: { perDay: 1, since: 20_000 } } })).toEqual([
      ['2026-03-31', 1],
      ['2026-04-01', 1],
      ['2026-04-02', 1],
      ['2026-04-29', 1],
    ]);
  });

  it('has room today for what is left of that pace, and for the words being learned', async () => {
    const { options } = await settings();
    // The review of today failed, and comes back in a while.
    const failedToday = [{ at: '2026-03-31T09:58:00Z', gave: -600, rating: 1 }];
    await card(NANI, failedToday, { kind: 1, dueAt: '2026-03-31T10:08:00Z' });

    expect(await days({ options: { ...options, catchUp: { perDay: 1, since: 20_000 } } })).toEqual([
      ['2026-03-31', 1],
      ['2026-04-01', 1],
      ['2026-04-02', 1],
      ['2026-04-03', 1],
      ['2026-04-29', 1],
    ]);
  });

  it('keeps to that pace until nothing is behind, and no longer', () => {
    expect(spreadOut([100, 20, 0, 5, 80], 60)).toEqual([60, 60, 0, 5, 80]);
    expect(spreadOut([10, 80], 60)).toEqual([10, 80]);
    expect(spreadOut([100, 20, 0, 5, 80], 60, 22)).toEqual([22, 60, 38, 5, 80]);
    expect(spreadOut([100, 20, 30], 60, 0)).toEqual([0, 60, 60]);
  });

  it('keeps to the most of a day also after that, when it is the limit of the reader', () => {
    expect(spreadOut([100, 20, 0, 5, 80], 60, 60, true)).toEqual([60, 60, 0, 5, 60]);
  });
});

describe('words known', () => {
  /** The days on which the number changed, from the day before the range on. */
  const known = async (range: StatsRange = 30) => {
    const { points } = await wordsKnown(TestDataSource, reader.id, await settings(), range);
    return points
      .filter((point, i) => point.known !== points[i - 1]?.known)
      .map((point) => [studyDayIso(point.day), point.known]);
  };

  it('go up when a word gets to three weeks, and down when it is forgotten or started over', async () => {
    await card(TABERU, [
      { at: '2026-01-10T12:00:00Z', gave: 30 },
      { at: '2026-03-10T12:00:00Z', gave: 70 },
      { at: '2026-03-25T12:00:00Z', gave: -600, rating: 1 },
    ]);
    await card(NOMU, [
      { at: '2026-03-08T12:00:00Z', gave: 20 },
      { at: '2026-03-28T12:00:00Z', gave: 21 },
    ]);
    await card(KAO, [
      { at: '2026-03-12T12:00:00Z', gave: 60, rating: 0, state: 0 },
      { at: '2026-03-20T12:00:00Z', gave: 90, undone: true },
      { at: '2026-03-30T12:00:00Z', gave: 0, rating: 0 },
    ]);

    expect(await known()).toEqual([
      ['2026-03-01', 1],
      ['2026-03-12', 2],
      ['2026-03-25', 1],
      ['2026-03-28', 2],
      ['2026-03-30', 1],
    ]);
    // Every third day: what went up and down again between two of them does not show.
    expect(await known(90)).toEqual([
      ['2025-12-31', 0],
      ['2026-01-12', 1],
      ['2026-03-13', 2],
      ['2026-03-25', 1],
      ['2026-03-28', 2],
      ['2026-03-31', 1],
    ]);
  });

  it('count a word by its reading card, paused ones too, and forget the removed ones', async () => {
    await card(TABERU, [
      { at: '2026-03-10T12:00:00Z', gave: 25 },
      { at: '2026-03-20T12:00:00Z', gave: -600, rating: 1 },
    ]);
    await card(TABERU, [{ at: '2026-03-15T12:00:00Z', gave: 25 }], { kind: 1 });
    await card(NOMU, [{ at: '2026-03-18T12:00:00Z', gave: 25 }]);
    await card(KAO, [{ at: '2026-03-19T12:00:00Z', gave: 25 }]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NOMU)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(KAO)]);

    expect(await known()).toEqual([
      ['2026-03-01', 0],
      ['2026-03-10', 1],
      ['2026-03-18', 2],
      ['2026-03-20', 1],
    ]);
  });
});

describe('a history brought from another app', () => {
  it('counts like the answers given here', async () => {
    await card(
      TABERU,
      [
        { at: '2021-05-02T01:30:00Z', gave: 1, state: 0, ms: 0 },
        { at: '2025-12-01T12:00:00Z', gave: 100 },
        { at: '2026-03-11T12:00:00Z', gave: 200, ms: 0 },
      ],
      { dueAt: '2026-04-02T04:00:00Z' },
    );
    await TestDataSource.query('UPDATE "StudyReview" SET origin = 2');

    const [all, { since, memory }] = [await stats(), await history()];
    const { points } = await wordsKnown(TestDataSource, reader.id, await settings(), 30);

    expect(studyDayIso(since ?? 0)).toBe('2021-05-01');
    expect(all).toMatchObject({ studied: 1, timed: { answers: 0, minutes: 0 } });
    expect(done(all)).toEqual([['2026-03-11', { ...NONE, mature: 1 }, NONE]]);
    expect(memory.month.mature).toEqual({ asked: 1, remembered: 1 });
    expect([points[0]?.known, points.at(-1)?.known]).toEqual([1, 1]);
  });
});

describe('one deck alone', () => {
  it('has the answers of its own cards, and the ones to the deck of their Anki that goes in it', async () => {
    const { deck } = await seedDeck(reader.id);
    const today = (await stats()).day;
    await card(TABERU, [{ at: '2026-03-30T12:00:00Z', gave: 30, ms: 60_000 }], { deck });
    await card(NOMU, [{ at: '2026-03-31T06:00:00Z', gave: 30, rating: 1 }]);
    const inTheirs = await seedAnkiDeck(reader.id, [{ word: KAO, state: 2, days: 40 }], {
      history: [
        dayInAnki(
          today - 1,
          [
            ['learning', 2, 2],
            ['relearning', 3],
            ['young', 1],
            ['young', 3, 3],
            ['mature', 1],
            ['mature', 4],
          ],
          { ms: 12_000, learned: 1, hour: 20 },
        ),
      ],
    });
    await seedAnkiLog(reader.id, inTheirs, [{ at: Date.parse('2026-03-30T20:00:00Z'), card: 1 }]);
    const [{ id: inAnki }] = await TestDataSource.query(
      `SELECT id FROM "StudyDeck" WHERE user_id = $1 AND anki_deck_id IS NOT NULL`,
      [reader.id],
    );
    const yesterday = studyDayIso(today - 1);
    const known = async (which?: number) =>
      (await wordsKnown(TestDataSource, reader.id, await settings(), 30, await only(which))).points.at(-1)?.known;
    const latest = async (which: number) => {
      const asked = { before: null, limit: 5, locale: 'en' } as const;
      return (await latestAnswers(TestDataSource, reader.id, asked, await only(which))).answers.map(({ key }) => key);
    };

    expect(done(await stats(30, { deck }))).toEqual([[yesterday, { ...NONE, young: 1 }, { ...NONE, young: 1 }]]);
    expect(await history({ deck })).toMatchObject({ days: [[today - 1, 1]], today: { answers: 0 } });
    expect([await known(deck), await latest(deck)]).toEqual([1, [keyOf(TABERU)]]);

    const theirs = await stats(30, { deck: inAnki });
    expect(done(theirs)).toEqual([
      [
        yesterday,
        { learning: 2, relearning: 1, young: 4, mature: 2 },
        { learning: 0.4, relearning: 0.2, young: 0.8, mature: 0.4 },
      ],
    ]);
    // What is learned again is learned, as in Anki.
    expect(theirs.buttons).toEqual({ learning: [0, 2, 1, 0], young: [1, 0, 3, 0], mature: [1, 0, 0, 1] });
    expect(theirs.hours[20]).toEqual([9, 7]);
    const both = await stats(30);
    expect(both.buttons.young).toEqual([2, 0, 4, 0]);
    expect([both.hours[12], both.hours[20]]).toEqual([
      [1, 1],
      [9, 7],
    ]);
    expect(await history({ deck: inAnki })).toMatchObject({
      days: [[today - 1, 9]],
      memory: { yesterday: { young: { asked: 4, remembered: 3 }, mature: { asked: 2, remembered: 1 } } },
    });
    expect([await known(inAnki), await latest(inAnki)]).toEqual([1, ['anki:1']]);

    expect((await history()).days).toEqual([
      [today - 1, 10],
      [today, 1],
    ]);
    expect(await known()).toBe(3);
    // One that is not theirs has nothing.
    expect(done(await stats(30, { deck: deck + 1000 }))).toEqual([]);
  });
});

describe('the latest answers', () => {
  const ids = ['1', '2', '3', '4'].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
  const latest = (before: string | null, limit = 2) =>
    latestAnswers(TestDataSource, reader.id, { before, limit, locale: 'en' });

  beforeEach(async () => {
    await card(NANI, [
      { at: '2026-03-20T12:00:00Z', gave: 3, id: ids[1] },
      { at: '2026-03-20T12:00:00Z', gave: 3, rating: 1, id: ids[2] },
      { at: '2026-03-21T12:00:00Z', gave: 3, undone: true },
      { at: '2026-03-22T12:00:00Z', gave: 0, rating: 0 },
    ]);
    await card(TABERU, [
      { at: '2026-03-19T12:00:00Z', gave: 3, id: ids[0] },
      { at: '2026-03-30T12:00:00Z', gave: 3, rating: 4, id: ids[3] },
    ]);
    await card(KAO, [{ at: '2026-03-31T09:00:00Z', gave: 3 }], { owner: other });
  });

  it('are the newest first, page after page, without what was undone', async () => {
    const first = await latest(null);
    const second = await latest(ids[2] ?? null);

    expect([first.more, second.more]).toEqual([true, false]);
    expect([...first.answers, ...second.answers].map(({ id, rating }) => [id, rating])).toEqual([
      [ids[3], 4],
      [ids[2], 1],
      [ids[1], 3],
      [ids[0], 3],
    ]);
  });

  it('carry the word as its card shows it', async () => {
    await TestDataSource.query(`UPDATE "StudyCard" SET meaning = 'my own' WHERE word_id = $1`, [TABERU.id]);
    await TestDataSource.query(`UPDATE "StudyCard" SET reading = 'なん' WHERE word_id = $1`, [NANI.id]);
    await TestDataSource.query(`UPDATE "StudyReview" SET origin = 1 WHERE client_id = $1`, [ids[2]]);

    expect((await latest(null)).answers).toMatchObject([
      { key: keyOf(TABERU), headword: '食べる', reading: 'たべる', meaning: 'my own', origin: 'web' },
      {
        key: `${NANI.id}:なん:reading`,
        headword: '何',
        reading: 'なん',
        furigana: null,
        meaning: 'what',
        origin: 'anki',
      },
    ]);
  });
});
