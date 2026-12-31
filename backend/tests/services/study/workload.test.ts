import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fsrs6Retrievability, FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import { studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  failed,
  KAO,
  keyOf,
  knew,
  MINUTE,
  NOMU,
  review,
  seedDeck,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';
import { bringIn, dice, lookupOf, manyWords, sendFile, storeWords, studiedCard } from './import/files';

vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes: async () => new Map(),
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search: async () => ({ aggregations: {} }) },
}));

import { actOnCards } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import { updateSource } from '@app/services/study/deckChanges';
import { saveReviews } from '@app/services/study/reviews';
import { nextStudyCards } from '@app/services/study/session';
import { loadStudySettings, todayOf, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { studySummary, usualDay } from '@app/services/study/summary';
import { endCatchUp, planCatchUp } from '@app/services/study/workload';

setupTestSuite();

let reader: User;
let now: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const set = (options: Partial<StudyOptions>) => updateStudySettings(TestDataSource, reader.id, { options });
const summary = async () => studySummary(TestDataSource, reader, await settings());
const plan = async () => planCatchUp(TestDataSource, reader.id, await settings());
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);
const next = async (have: string[] = [], { limit = 30, ahead = false } = {}) =>
  nextStudyCards(TestDataSource, reader, await settings(), { have, limit, locale: 'en', ahead });
const keysOf = ({ cards }: Awaited<ReturnType<typeof next>>) => cards.map((card) => card.key);

/** Cards with days, one per item: each comes up `due` days from today, `interval` after its last review. */
async function haveReviews(
  cards: ReadonlyArray<{ due: number; interval?: number; stability?: number }>,
): Promise<string[]> {
  const words = manyWords(cards.length);
  await storeWords(words);
  const today = todayOf(await settings());
  const startOf = (day: number) => new Date(studyDayStart(day, 'UTC', 4)).toISOString();
  await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, state, stability, difficulty, due_at, last_review_at,
                              interval_days, reps, added_from)
     SELECT $1, v.word_id, v.reading, 2, v.stability, 5, v.due_at, v.last_review_at, v.days, 3, 'list'
       FROM unnest($2::int[], $3::text[], $4::float8[], $5::timestamptz[], $6::timestamptz[], $7::int[])
              AS v(word_id, reading, stability, due_at, last_review_at, days)`,
    [
      reader.id,
      words.map((word) => word.id),
      words.map((word) => word.kana),
      cards.map((card) => card.stability ?? 10),
      cards.map((card) => startOf(today + card.due)),
      cards.map((card) => startOf(today + card.due - (card.interval ?? 10))),
      cards.map((card) => card.interval ?? 10),
    ],
  );
  return words.map((word) => studyCardKey(word.id, word.kana));
}

/** So many of the reader's cards were reviewed that many days ago. */
async function didReviews(daysAgo: number, cards: number): Promise<void> {
  await TestDataSource.query(
    `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, duration_ms, rating, interval, state_before)
     SELECT user_id, gen_random_uuid(), id, now() - make_interval(hours => $2 * 24), 4000, 3, 10, 2
       FROM "StudyCard" WHERE user_id = $1 ORDER BY id LIMIT $3`,
    [reader.id, daysAgo, cards],
  );
}

/** A night goes by: everything this reader has is a day older. */
async function sleep(): Promise<void> {
  await TestDataSource.query(
    `UPDATE "StudyCard" SET due_at = due_at - interval '24 hours', last_review_at = last_review_at - interval '24 hours'
      WHERE user_id = $1`,
    [reader.id],
  );
  await TestDataSource.query(
    `UPDATE "StudyReview" SET reviewed_at = reviewed_at - interval '24 hours' WHERE user_id = $1`,
    [reader.id],
  );
}

/** Years in Anki until `away` days ago, brought here today. Returns the file. */
async function comeFromAnki(count: number, away: number) {
  const words = manyWords(count);
  const lookup = lookupOf(words);
  const roll = dice(11);
  const cards = words.map((word) => studiedCard(word, roll, now - away * DAY, 'UTC'));
  await storeWords(words);
  await bringIn(reader.id, await sendFile(reader.id, cards, lookup), lookup);
  return cards;
}

/** Answers everything a session gives, right or wrong as often as the memory says, and returns the reviews it gave. */
async function study(roll: () => number, ahead = false): Promise<number> {
  const reviewed = new Set<string>();
  let clock = now;
  for (;;) {
    const { cards } = await next([], { ahead });
    if (cards.length === 0) return reviewed.size;
    const answers = cards.map((card) => {
      const { state, stability, lastReviewAt } = card.schedule;
      if (state === 'review') reviewed.add(card.key);
      const away = Math.round((now - (lastReviewAt ?? now)) / DAY);
      const recalled = roll() < fsrs6Retrievability(FSRS6_DEFAULT_WEIGHTS, stability ?? 1, away);
      clock += 1;
      return review(TABERU, recalled ? 3 : 1, clock, { key: card.key });
    });
    await save(...answers);
  }
}

beforeEach(async () => {
  resetStudySourceCaches();
  reader = (await seedCoreFixtures()).users.regular;
  now = Date.now();
});

describe('someone who brings years of Anki and has hundreds waiting', () => {
  it('is offered a calm pace the same day, from the usual day they had there', async () => {
    const cards = await comeFromAnki(700, 45);
    // What they did on their last ten days there, as their file says it.
    const days = new Map<number, Set<string>>();
    for (const card of cards) {
      for (const [i, [at]] of (card.reviews ?? []).entries()) {
        if ((card.reviews?.[i - 1]?.[3] ?? 0) <= 0) continue;
        const day = studyDayOf(at, 'UTC', 4);
        days.set(day, (days.get(day) ?? new Set()).add(card.word));
      }
    }
    const last = [...days].sort(([a], [b]) => b - a).slice(0, 10);
    const middle = last.map(([, words]) => words.size).sort((a, b) => a - b)[5];

    const { behind, day } = await summary();
    const { waiting, usual, choices } = await plan();

    expect(usual).toBe(middle);
    expect(waiting).toBeGreaterThan(200);
    expect(behind).toEqual({ waiting });
    expect(choices.map((choice) => choice.perDay)).toEqual([20, 30, 50]);
    // The more a day, the sooner.
    const [slow = 0, middling = 0, fast = 0] = choices.map((choice) => (choice.doneBy ?? 0) - day);
    expect(fast).toBeGreaterThan(waiting / 50 - 1);
    expect(middling).toBeGreaterThan(fast);
    expect(slow).toBeGreaterThan(middling);
  });

  it.each([
    ['slowest', 0],
    ['fastest', 2],
  ])('is back to normal about the day it said, at the %s pace', async (_, i) => {
    await comeFromAnki(400, 45);
    const { day } = await summary();
    const { perDay = 0, doneBy } = (await plan()).choices[i] ?? {};
    await set({ catchUp: { perDay, since: day } });

    const roll = dice(5);
    let days = 0;
    for (; (await endCatchUp(TestDataSource, reader.id, await settings())).options.catchUp; days++) {
      const { counts, behind, minutes } = await summary();
      expect(behind).toBeNull();
      expect(counts).toMatchObject({ due: perDay, newLeft: 0 });
      expect(minutes).toBeGreaterThan(0);
      expect(await study(roll)).toBe(perDay);
      expect((await summary()).counts).toMatchObject({ due: 0, later: 0, canWait: counts.canWait });
      await sleep();
    }

    expect(Math.abs(days - ((doneBy ?? 0) - day))).toBeLessThanOrEqual(Math.max(1, days * 0.25));
    expect((await settings()).options).toMatchObject({ catchUp: null, caughtUp: day });
  });
});

describe('a usual day', () => {
  const usual = async () => usualDay(TestDataSource, reader.id, await settings());

  it('is the middle one of the last ten they studied before today', async () => {
    await haveReviews(Array.from({ length: 40 }, () => ({ due: -1 })));
    expect(await usual()).toBeNull();

    await didReviews(0, 40);
    expect(await usual()).toBeNull();

    // Three weeks away, two old days that no longer say anything, and one from another time.
    for (const [i, cards] of [5, 6, 7, 8, 9, 20, 21, 22, 23, 24, 1, 1].entries()) await didReviews(21 + i * 2, cards);
    await didReviews(200, 40);
    expect(await usual()).toBe(20);
  });

  it('counts each word once, and neither its repeats nor what was taken back', async () => {
    await haveReviews(Array.from({ length: 6 }, () => ({ due: -1 })));
    await didReviews(3, 4);
    await didReviews(3, 4);
    await didReviews(3, 5);
    await didReviews(3, 6);
    const change = (set: string, card: number) =>
      TestDataSource.query(
        `UPDATE "StudyReview" SET ${set} WHERE card_id =
           (SELECT id FROM "StudyCard" WHERE user_id = $1 ORDER BY id OFFSET $2 LIMIT 1)`,
        [reader.id, card],
      );
    await change('state_before = 3', 4);
    await change('undone_at = now()', 5);

    expect(await usual()).toBe(4);
  });
});

describe('a pile', () => {
  it.each([
    [49, null, false],
    [50, null, true],
    [60, 30, false],
    [61, 30, true],
  ])('is %i reviews for someone whose usual day is %s: %s', async (waiting, usual, isPile) => {
    await haveReviews(Array.from({ length: waiting }, () => ({ due: -1 })));
    if (usual) await didReviews(20, usual);

    expect((await summary()).behind).toEqual(isPile ? { waiting } : null);
  });
});

describe('catching up', () => {
  const today = async () => todayOf(await settings());
  const startAt = async (perDay: number) => set({ catchUp: { perDay, since: await today() } });

  beforeEach(async () => {
    await seedWords([TABERU, KAO]);
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word' }]);
  });

  it('shows and gives a part of the pile a day, and no new words', async () => {
    await haveReviews(Array.from({ length: 100 }, () => ({ due: -5 })));
    expect((await summary()).counts).toMatchObject({ due: 100, canWait: 0, newLeft: 1 });
    const offered = (await plan()).choices.find((choice) => choice.perDay === 30);

    await startAt(30);

    const { counts, minutes, behind, tomorrow } = await summary();
    expect(counts).toMatchObject({ due: 30, canWait: 70, newLeft: 0 });
    expect(minutes).toBe(offered?.minutes);
    expect(behind).toBeNull();
    expect(tomorrow).toEqual({ due: 30, fresh: 0 });
    // The page holds some and asks for more, and there are never more than thirty.
    const first = await next([], { limit: 20 });
    expect(first).toMatchObject({ more: 10, counts: { due: 30, canWait: 70, newLeft: 0 } });
    const second = await next(keysOf(first), { limit: 20 });
    expect(second.more).toBe(0);
    expect(new Set([...keysOf(first), ...keysOf(second)]).size).toBe(30);
    expect(keysOf(await next([...keysOf(first), ...keysOf(second)]))).toEqual([]);
  });

  it('begins with the words most likely to be remembered', async () => {
    const [forgotten, fresh, fading] = await haveReviews([
      { due: -20, stability: 3 },
      { due: -20, stability: 200 },
      { due: -2, stability: 6 },
    ]);
    await startAt(2);

    expect(keysOf(await next())).toEqual([fresh, fading]);
    await set({ catchUp: null });
    expect(keysOf(await next())).toContain(forgotten);
  });

  it('leaves the repeats of a day out of its amount', async () => {
    await haveReviews(Array.from({ length: 8 }, () => ({ due: -5 })));
    await startAt(4);
    const [first = '', ...others] = keysOf(await next());

    await save(failed(TABERU, now, { key: first }), ...others.map((key, i) => knew(TABERU, now + i, { key })));

    expect((await summary()).counts).toMatchObject({ due: 0, later: 1, canWait: 4 });
    // With nothing else left it is shown a little before its time.
    expect(keysOf(await next())).toEqual([first]);
  });

  it('goes on until a day when everything fits, and then new words are back', async () => {
    await haveReviews([...Array.from({ length: 50 }, () => ({ due: -5 })), { due: 1 }]);
    await startAt(30);
    expect((await summary()).tomorrow).toEqual({ due: 21, fresh: 1 });
    await save(...keysOf(await next()).map((key, i) => knew(TABERU, now + i, { key })));

    // Twenty wait and would fit, but thirty were done today.
    const same = await endCatchUp(TestDataSource, reader.id, await settings());
    expect(same.options).toMatchObject({ catchUp: { perDay: 30 }, caughtUp: null });
    expect((await summary()).counts).toMatchObject({ due: 0, canWait: 20, newLeft: 0 });

    await sleep();
    const after = await endCatchUp(TestDataSource, reader.id, await settings());
    expect(after.options).toMatchObject({ catchUp: null, caughtUp: await today() });
    expect((await summary()).counts).toMatchObject({ due: 21, canWait: 0, newLeft: 1 });
  });

  it('stops when the reader wants to see everything', async () => {
    await haveReviews(Array.from({ length: 70 }, () => ({ due: -5 })));
    await startAt(30);

    await set({ catchUp: null, everything: await today() });

    expect(await summary()).toMatchObject({ counts: { due: 70, canWait: 0, newLeft: 1 }, behind: { waiting: 70 } });
  });

  it('leaves out the cards of a paused source that wait too', async () => {
    await haveReviews(Array.from({ length: 200 }, () => ({ due: -5 })));
    const { deck, sources } = await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n5' }]);
    await TestDataSource.query(
      `UPDATE "StudyCard" SET deck_id = $2, source_id = $3
        WHERE id IN (SELECT id FROM "StudyCard" WHERE user_id = $1 AND state = 2 ORDER BY id LIMIT 130)`,
      [reader.id, deck, sources[0]],
    );
    await updateSource(TestDataSource, reader.id, sources[0] ?? 0, { active: false, options: null });
    await set({ pausedWait: true });
    const without = await plan();
    expect((await summary()).behind).toEqual({ waiting: 70 });

    await TestDataSource.query(`DELETE FROM "StudyCard" WHERE source_id IS NOT NULL AND user_id = $1`, [reader.id]);
    expect(without.choices.length).toBeGreaterThan(1);
    expect(without).toEqual(await plan());
  });

  it('has the pace of now among the ones to change to', async () => {
    await haveReviews(Array.from({ length: 200 }, () => ({ due: -5 })));
    await startAt(35);

    const { waiting, choices } = await plan();

    expect(waiting).toBe(200);
    expect(choices.map((choice) => choice.perDay)).toEqual([20, 30, 35, 50]);
  });
});

describe('"Not today"', () => {
  const act = (action: 'later' | 'today', word: { id: number; kana: string[] }) =>
    actOnCards(TestDataSource, reader.id, action, [studyCardKey(word.id, word.kana[0] ?? '')]);
  const card = async (word: { id: number }) => {
    const [row] = await TestDataSource.query(
      `SELECT state, step, stability, difficulty, due_at, last_review_at, interval_days, reps, lapses
         FROM "StudyCard" WHERE user_id = $1 AND word_id = $2`,
      [reader.id, word.id],
    );
    return row;
  };
  const tomorrow = async () => new Date(studyDayStart(todayOf(await settings()) + 1, 'UTC', 4));

  beforeEach(async () => {
    await seedWords([TABERU, NOMU, KAO, YABAI]);
    // A review whose day has come, and a word in its first minutes.
    await save(knew(TABERU, now - 30 * DAY), knew(TABERU, now - 30 * DAY + 11 * MINUTE), failed(NOMU, now - MINUTE));
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word' }]);
  });

  it.each([
    ['a review', TABERU, { due: 0, later: 1 }],
    ['a word being learned', NOMU, { due: 1, later: 0 }],
  ])('leaves %s for tomorrow with its history as it was, and can be taken back', async (_, word, left) => {
    const before = await card(word);
    expect((await summary()).counts).toMatchObject({ due: 1, later: 1 });

    expect((await act('later', word)).cards).toBe(1);

    expect(await card(word)).toEqual({ ...before, due_at: await tomorrow() });
    expect(await summary()).toMatchObject({ counts: left, tomorrow: { due: 1 }, ahead: 0 });
    expect(keysOf(await next())).not.toContain(keyOf(word));

    await act('today', word);
    expect(await card(word)).toEqual(before);
    expect(keysOf(await next())).toContain(keyOf(word));

    await act('later', word);
    await sleep();
    expect(keysOf(await next())).toContain(keyOf(word));
  });

  it('leaves a new word for tomorrow, still new', async () => {
    expect(await summary()).toMatchObject({ saved: 1, counts: { newLeft: 1 } });

    await act('later', KAO);

    expect(await card(KAO)).toMatchObject({ state: 0, due_at: await tomorrow() });
    expect(await summary()).toMatchObject({ saved: 0, counts: { newLeft: 0 }, tomorrow: { fresh: 1 } });
    expect(keysOf(await next())).not.toContain(keyOf(KAO));

    await act('today', KAO);
    expect((await card(KAO)).due_at.getTime()).toBeLessThanOrEqual(Date.now());

    await act('later', KAO);
    await sleep();
    expect(keysOf(await next())).toContain(keyOf(KAO));
  });

  it('works on a word of a list, which had no card yet', async () => {
    await act('later', YABAI);

    expect(await card(YABAI)).toMatchObject({ state: 0, due_at: await tomorrow() });
  });

  it('counts for the day it was said on, however late it arrives', async () => {
    await actOnCards(TestDataSource, reader.id, 'later', [keyOf(TABERU)], { at: now - DAY });

    expect(keysOf(await next())).toContain(keyOf(TABERU));
  });

  it('never brings a word closer', async () => {
    await save(knew(TABERU, now));
    const before = await card(TABERU);
    expect(before.due_at.getTime()).toBeGreaterThan((await tomorrow()).getTime());

    await act('later', TABERU);

    expect(await card(TABERU)).toEqual(before);
  });
});

describe('going ahead with tomorrow', () => {
  it('brings the reviews of tomorrow, without the ones left for it today', async () => {
    const [putOff = '', first, second] = await haveReviews([{ due: 0 }, { due: 1 }, { due: 1 }, { due: 2 }]);
    await actOnCards(TestDataSource, reader.id, 'later', [putOff]);
    expect(await summary()).toMatchObject({ counts: { due: 0 }, tomorrow: { due: 3 }, ahead: 2 });
    expect(keysOf(await next())).toEqual([]);

    const session = await next([], { ahead: true });
    expect(new Set(keysOf(session))).toEqual(new Set([first, second]));
    expect(session.more).toBe(0);
    expect((await next([], { ahead: true, limit: 1 })).more).toBe(1);

    await save(...keysOf(session).map((key, i) => knew(TABERU, now + i, { key })));
    expect(await summary()).toMatchObject({ tomorrow: { due: 1 }, ahead: 0 });
    expect(keysOf(await next([], { ahead: true }))).toEqual([]);
  });

  it('does not bring back what was answered today', async () => {
    const [key = ''] = await haveReviews([{ due: 0 }]);
    await save(failed(TABERU, now, { key }), knew(TABERU, now + 11 * MINUTE, { key }));

    expect(await summary()).toMatchObject({ tomorrow: { due: 1 }, ahead: 0 });
    expect(keysOf(await next([], { ahead: true }))).toEqual([]);
  });

  it('brings one more day of a catch-up, and no more', async () => {
    await haveReviews([...Array.from({ length: 60 }, () => ({ due: -5 })), { due: 1 }]);
    await set({ catchUp: { perDay: 20, since: todayOf(await settings()) } });
    const always = () => 0;
    expect(await study(always)).toBe(20);
    expect(await summary()).toMatchObject({ counts: { due: 0, canWait: 40 }, ahead: 20 });

    expect(await study(always, true)).toBe(20);

    // One of them was the word that comes back tomorrow.
    expect(await summary()).toMatchObject({ counts: { due: 0, canWait: 21 }, ahead: 0 });
    expect(await study(always, true)).toBe(0);
  });
});

describe('a word that does not stick', () => {
  const [word] = manyWords(1);
  const fails = async (lapses: number) => {
    await TestDataSource.query(`UPDATE "StudyCard" SET state = 2, lapses = $2, due_at = now() WHERE user_id = $1`, [
      reader.id,
      lapses - 1,
    ]);
    now += 1;
    await save(failed(TABERU, now, { key: studyCardKey(word?.id ?? 0, word?.kana ?? '') }));
    return (await next()).cards[0]?.slipping;
  };

  it('is told at its sixth failure and at every third one after it, until it is known again', async () => {
    const [key = ''] = await haveReviews([{ due: 0 }]);
    expect((await next()).cards[0]?.slipping).toBe(false);

    const told: number[] = [];
    for (let lapses = 1; lapses <= 13; lapses++) if (await fails(lapses)) told.push(lapses);
    expect(told).toEqual([6, 9, 12]);

    expect(await fails(6)).toBe(true);
    await save(knew(TABERU, now + 1, { key }));
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() WHERE user_id = $1`, [reader.id]);
    expect((await next()).cards[0]).toMatchObject({ slipping: false, schedule: { lapses: 6 } });
  });
});
