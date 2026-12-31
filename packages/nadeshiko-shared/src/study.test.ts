import { describe, expect, it } from 'vitest';
import {
  applyReview,
  dealCards,
  DEFAULT_RULES,
  givenInterval,
  intervalRange,
  isCharacterTarget,
  isKanaTarget,
  isNoteTarget,
  interleave,
  intervalUnder,
  isSlipping,
  learnedSchedule,
  newSchedule,
  noteCard,
  noteTarget,
  parseStudyCardKey,
  previewReviews,
  replayReview,
  replayReviews,
  studyCardKey,
  vocabularyStateOf,
  type LastAnswer,
  type ReviewContext,
  type StudyRating,
  type StudyReview,
  type StudyRules,
  type StudySchedule,
} from './study';
import { type FsrsVersion, usualWeights } from './fsrs';
import { studyDayOf, studyWeekday } from './studyDay';

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOON = Date.parse('2026-12-21T12:00:00Z');
const context: ReviewContext = { rules: DEFAULT_RULES, seed: '1358280:たべる:reading' };
/** With FSRS-6, for what is told by its days. */
const SIX: StudyRules = { ...DEFAULT_RULES, weights: usualWeights(6) };
const six: ReviewContext = { ...context, rules: SIX };

/** Answers in a row, each when the card is due. */
function answer(ratings: StudyRating[], from: StudySchedule = newSchedule(), ctx = context): StudySchedule {
  let card = from;
  for (const rating of ratings) card = applyReview(card, rating, Math.max(NOON, card.dueAt), ctx);
  return card;
}

describe('a card between reviews', () => {
  it('leaves the new pile with days when known, and returns in ten minutes when not', () => {
    const known = applyReview(newSchedule(), 3, NOON, context);
    expect(known).toMatchObject({ state: 'review', intervalDays: 6, reps: 1, lapses: 0 });
    expect(new Date(known.dueAt).toISOString()).toBe('2026-12-27T04:00:00.000Z');
    // With FSRS-6 it was two.
    expect(applyReview(newSchedule(), 3, NOON, six).intervalDays).toBe(2);

    const failed = applyReview(newSchedule(), 1, NOON, context);
    expect(failed).toMatchObject({ state: 'learning', intervalDays: 0, reps: 1, lapses: 0 });
    expect(failed.dueAt - NOON).toBe(10 * MINUTE);
  });

  it('counts a lapse once, keeps the word in relearning, then gives it fewer days than before', () => {
    const grown = answer([3, 3, 3, 3]);
    expect(grown.intervalDays).toBeGreaterThan(30);
    const failed = answer([1], grown);
    expect(failed).toMatchObject({ state: 'relearning', lapses: 1 });
    const failedAgain = answer([1], failed);
    expect(failedAgain.lapses).toBe(1);
    const back = answer([3], failedAgain);
    expect(back.state).toBe('review');
    expect(back.intervalDays).toBeGreaterThanOrEqual(1);
    expect(back.intervalDays).toBeLessThan(grown.intervalDays);
  });

  it('walks every learning step before giving days', () => {
    const ctx = { ...context, rules: { ...DEFAULT_RULES, learningSteps: [1, 10, 60] } };
    const first = applyReview(newSchedule(), 3, NOON, ctx);
    expect([first.state, first.step, first.dueAt - NOON]).toEqual(['learning', 1, 10 * MINUTE]);
    const second = applyReview(first, 3, first.dueAt, ctx);
    expect([second.state, second.step, second.dueAt - first.dueAt]).toEqual(['learning', 2, 60 * MINUTE]);
    expect(applyReview(second, 3, second.dueAt, ctx).state).toBe('review');
    expect(applyReview(newSchedule(), 2, NOON, ctx).dueAt - NOON).toBe(5.5 * MINUTE);
    expect(applyReview(newSchedule(), 4, NOON, ctx).state).toBe('review');
  });

  it.each([
    [[10], 15 / 1440],
    [[1, 10], 5.5 / 1440],
    // Halfway to a step of a day is not a day yet.
    [[10, 1440], 725 / 1440],
    // From a day on, whole ones. A single step gives half as long again, but not more than a day over it.
    [[1440], 2],
    [[2880], 3],
    [[10_080], 8],
    [[1440, 4320], 2],
    [[1440, 5760], 3],
  ])('repeats the first of the steps %j after "Hard" in %d days', (learningSteps, days) => {
    const ctx = { ...context, rules: { ...DEFAULT_RULES, learningSteps } };
    const hard = applyReview(newSchedule(), 2, NOON, ctx);
    expect(hard).toMatchObject({ state: 'learning', step: 0 });
    expect((hard.dueAt - NOON) / DAY).toBeCloseTo(days, 6);
  });

  it('works without learning steps: a failed new card returns the next day', () => {
    const ctx = { ...context, rules: { ...DEFAULT_RULES, learningSteps: [], relearningSteps: [] } };
    expect(applyReview(newSchedule(), 1, NOON, ctx)).toMatchObject({ state: 'review', intervalDays: 1 });
  });

  it('never gives a better answer fewer days than a worse one', () => {
    let card = newSchedule();
    for (let i = 0; i < 12; i++) {
      const next = previewReviews(card, Math.max(NOON, card.dueAt), context);
      expect(next[2].intervalDays).toBeLessThanOrEqual(next[3].intervalDays);
      if (next[3].intervalDays > 0 && next[3].intervalDays < 36_500)
        expect(next[4].intervalDays).toBeGreaterThan(next[3].intervalDays);
      if (card.state === 'review' && next[3].intervalDays < 36_000) {
        expect(next[3].intervalDays).toBeGreaterThan(card.intervalDays);
      }
      card = next[3];
    }
  });

  it('gives an overdue card credit for being remembered late', () => {
    const card = answer([3, 3]);
    const onTime = applyReview(card, 3, card.dueAt, context);
    const late = applyReview(card, 3, card.dueAt + 60 * DAY, context);
    expect(late.stability ?? 0).toBeGreaterThan(onTime.stability ?? 0);
  });

  it('uses the study day, not 24 hours: a review after midnight is still the same day', () => {
    const evening = Date.parse('2026-12-21T23:50:00Z');
    const first = applyReview(newSchedule(), 1, evening, six);
    const afterMidnight = applyReview(first, 3, evening + 20 * MINUTE, six);
    const sameEvening = applyReview(first, 3, evening + 5 * MINUTE, six);
    expect(afterMidnight.stability).toBe(sameEvening.stability);
    expect(afterMidnight.dueAt).toBe(sameEvening.dueAt);
  });

  it('accepts a clock that runs behind without going back in time', () => {
    const card = answer([3]);
    const behind = applyReview(card, 3, (card.lastReviewAt ?? 0) - 5 * MINUTE, context);
    expect(behind.lastReviewAt).toBe(card.lastReviewAt);
    expect(Number.isFinite(behind.stability)).toBe(true);
  });
});

describe('where an interval lands', () => {
  it('spreads long intervals and leaves short ones alone', () => {
    expect(intervalRange(2, 1, 1000)).toEqual([2, 2]);
    expect(intervalRange(10, 1, 1000)).toEqual([8, 12]);
    expect(intervalRange(100, 1, 1000)).toEqual([93, 107]);
    expect(intervalRange(100, 1, 90)).toEqual([90, 90]);
  });

  it('brings a word that was just failed back the next day, whatever "Hard" would have given', () => {
    expect(answer([1, 3])).toMatchObject({ state: 'review', intervalDays: 1 });
  });

  it('never shortens by chance an interval that the model leaves as it was', () => {
    const card = { ...answer([3, 3]), intervalDays: 12, stability: 11.9, difficulty: 9.9 };
    for (let i = 0; i < 40; i++) {
      const next = applyReview(card, 2, (card.lastReviewAt ?? 0) + DAY, { ...six, seed: `${i}` });
      expect(next.intervalDays).toBeGreaterThanOrEqual(12);
    }
  });

  it('without steps, brings a weak card back within hours when its rules say so', () => {
    const rules = { ...SIX, learningSteps: [], relearningSteps: [] };
    expect(applyReview(newSchedule(), 1, NOON, { ...six, rules })).toMatchObject({
      state: 'review',
      intervalDays: 1,
    });

    const anki = { ...six, rules: { ...rules, asAnki: true } };
    const failed = applyReview(newSchedule(), 1, NOON, anki);
    expect(failed).toMatchObject({ state: 'learning', intervalDays: 0 });
    expect((failed.dueAt - NOON) / DAY).toBeCloseTo(0.212, 3);
    expect(applyReview(newSchedule(), 3, NOON, anki)).toMatchObject({ state: 'review', intervalDays: 2 });

    // The weights of an older FSRS say nothing of a second answer on the same day.
    const weights = SIX.weights.map((weight, i) => (i === 17 || i === 18 ? 0 : weight));
    const older = { ...anki, rules: { ...anki.rules, weights } };
    expect(applyReview(newSchedule(), 1, NOON, older)).toMatchObject({ state: 'review', intervalDays: 1 });
  });

  it('gives a card that fails without steps the same days in all of their Anki, and spreads those of here', () => {
    const rules = { ...DEFAULT_RULES, relearningSteps: [], retention: 0.7 };
    const card = learnedSchedule(400, NOON, rules);
    const daysOf = (own: Partial<StudyRules>) =>
      new Set(
        Array.from({ length: 60 }, (_, i) => {
          const failed = applyReview(card, 1, card.dueAt, { rules: { ...rules, ...own }, seed: `${i}` });
          expect(failed).toMatchObject({ state: 'review', lapses: 1 });
          return failed.intervalDays;
        }),
      );
    expect(daysOf({}).size).toBeGreaterThan(3);
    const [days = 0, ...others] = daysOf({ asAnki: true });
    expect(others).toEqual([]);
    expect(Math.min(...daysOf({}))).toBeLessThan(days);
    expect(Math.max(...daysOf({}))).toBeGreaterThan(days);
    expect([...daysOf({ asAnki: true, maxIntervalDays: 5 })]).toEqual([5]);
  });

  it('gives cards learned together different days', () => {
    const days = new Set<number>();
    for (let i = 0; i < 40; i++)
      days.add(answer([3, 3, 3], newSchedule(), { ...context, seed: `${i}:あ:reading` }).dueAt);
    expect(days.size).toBeGreaterThan(5);
  });

  it('picks the quietest day in range, and skips rest days while another day fits', () => {
    const card = answer([3, 3, 3]);
    const today = studyDayOf(card.dueAt, 'UTC', 4);
    const free = applyReview(card, 3, card.dueAt, context).intervalDays;
    const quiet = free > 40 ? free - 1 : free + 1;
    const load = (day: number) => (day === today + quiet ? 0 : 50);
    expect(applyReview(card, 3, card.dueAt, { ...context, load }).intervalDays).toBe(quiet);

    const restOnWeekends = { ...DEFAULT_RULES, weekdayLoad: [0, 1, 1, 1, 1, 1, 0] };
    for (let i = 0; i < 40; i++) {
      const next = applyReview(card, 3, card.dueAt, { rules: restOnWeekends, seed: `${i}`, load: () => 0 });
      expect([1, 2, 3, 4, 5]).toContain(studyWeekday(studyDayOf(next.dueAt, 'UTC', 4)));
    }
  });

  it('gives a light day its share of the cards, and always the same ones', () => {
    const lightSundays = { ...DEFAULT_RULES, weekdayLoad: [0.5, 1, 1, 1, 1, 1, 1] };
    const card = { ...learnedSchedule(30, NOON, DEFAULT_RULES), reps: 5 };
    const sundays = (rules: StudyRules, load?: (day: number) => number) =>
      Array.from({ length: 2000 }, (_, i) => `${i}:あ:reading`).filter((seed) => {
        const { dueAt } = applyReview(card, 3, card.dueAt, { rules, seed, load });
        return studyWeekday(studyDayOf(dueAt, 'UTC', 4)) === 0;
      });
    const usual = sundays(DEFAULT_RULES);
    const light = sundays(lightSundays);
    expect(light.length / usual.length).toBeGreaterThan(0.4);
    expect(light.length / usual.length).toBeLessThan(0.6);
    // Nobody else comes, however busy the other days are.
    const crowded = (day: number) => (studyWeekday(day) === 0 ? 0 : 50);
    expect(sundays(lightSundays, crowded).length).toBeLessThan(sundays(DEFAULT_RULES, crowded).length * 0.6);
  });

  it('never goes past the longest interval, whatever the button', () => {
    const rules = { ...DEFAULT_RULES, maxIntervalDays: 90 };
    const card = learnedSchedule(90, NOON, rules);
    const next = previewReviews(card, card.dueAt, { ...context, rules });
    expect([2, 3, 4].map((rating) => next[rating as StudyRating].intervalDays)).toEqual([90, 90, 90]);
  });

  it('keeps a rest day free at the longest interval too', () => {
    const rules = { ...DEFAULT_RULES, maxIntervalDays: 30, weekdayLoad: [0, 1, 1, 1, 1, 1, 1] };
    const given = Array.from({ length: 7 }, (_, day) => {
      const card = learnedSchedule(30, NOON + (day - 30) * DAY, rules);
      const next = previewReviews(card, NOON + day * DAY, { ...context, rules });
      const isSunday = studyWeekday(studyDayOf(NOON, 'UTC', 4) + day + 30) === 0;
      return [isSunday, ...([2, 3, 4] as const).map((rating) => next[rating].intervalDays)];
    });
    expect(given.filter(([isSunday]) => isSunday)).toEqual([[true, 29, 29, 29]]);
    expect(given.filter(([isSunday]) => !isSunday)).toEqual(Array(6).fill([false, 30, 30, 30]));
  });

  it.each([
    ['one rest day', [0, 1, 1, 1, 1, 1, 1]],
    ['a free weekend', [0, 1, 1, 1, 1, 1, 0]],
    ['a single day to study', [0, 0, 0, 1, 0, 0, 0]],
  ])('keeps even intervals of a day or two off the rest days: %s', (_, weekdayLoad) => {
    const steps = { learningSteps: [], relearningSteps: [] };
    const usual = { ...context, rules: { ...DEFAULT_RULES, ...steps } };
    const resting = { ...context, rules: { ...usual.rules, weekdayLoad } };
    const weekday = (card: StudySchedule) => studyWeekday(studyDayOf(card.dueAt, 'UTC', 4));
    for (let day = 0; day < 7; day++) {
      const before = previewReviews(newSchedule(), NOON + day * DAY, usual);
      const after = previewReviews(newSchedule(), NOON + day * DAY, resting);
      const days = ([1, 2, 3, 4] as const).map((rating) => after[rating].intervalDays);
      for (const rating of [1, 2, 3, 4] as const) expect(weekdayLoad[weekday(after[rating])]).toBe(1);
      expect(days[0]).toBeGreaterThanOrEqual(1);
      // Two buttons can share the only day there is, but none comes back before the one below it.
      expect(days[1]).toBeLessThanOrEqual(days[2] ?? 0);
      expect(days[2]).toBeLessThanOrEqual(days[3] ?? 0);
      // A day that was not a rest day stays.
      for (const rating of [1, 2, 3, 4] as const) {
        if (weekdayLoad[weekday(before[rating])] === 1) expect(after[rating]).toEqual(before[rating]);
      }
    }
  });

  const SUNDAY = Date.UTC(2026, 11, 20, 12);

  it('leaves a card of their Anki on an easy day when its range has no other', () => {
    const rules = { ...SIX, weekdayLoad: [0, 1, 1, 1, 1, 1, 1] };
    // Two days from Friday is a Sunday.
    const friday = SUNDAY - 2 * DAY;
    expect(applyReview(newSchedule(), 3, friday, { ...six, rules }).intervalDays).toBe(1);
    expect(applyReview(newSchedule(), 3, friday, { ...six, rules: { ...rules, asAnki: true } }).intervalDays).toBe(2);
    const card = learnedSchedule(30, NOON, rules);
    for (let i = 0; i < 60; i++) {
      const next = applyReview(card, 3, card.dueAt, { rules: { ...rules, asAnki: true }, seed: `${i}` });
      expect(studyWeekday(studyDayOf(next.dueAt, 'UTC', 4))).not.toBe(0);
    }
  });

  it.each([
    // The usual two days, whatever happens to the buttons the reader may not even see.
    ['Sunday off', [0, 1, 1, 1, 1, 1, 1], { Sat: 2, Fri: 1, Thu: 2 }],
    ['three days a week', [0, 1, 0, 1, 0, 1, 0], { Mon: 2, Wed: 2, Fri: 3 }],
    ['two days a week', [0, 0, 1, 0, 0, 0, 1], { Tue: 4, Sat: 3 }],
    ['one day a week', [1, 0, 0, 0, 0, 0, 0], { Sun: 7 }],
  ])('brings a new word back on the study day closest to its own: %s', (_, weekdayLoad, expected) => {
    const rules = { ...SIX, weekdayLoad };
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const given = Object.keys(expected).map((name) => {
      const at = SUNDAY + names.indexOf(name) * DAY;
      return [name, applyReview(newSchedule(at), 3, at, { ...six, rules }).intervalDays];
    });
    expect(Object.fromEntries(given)).toEqual(expected);
  });
});

describe('a card is what its reviews say', () => {
  it('comes out the same from its history, in any order', () => {
    const reviews: Array<{ rating: StudyRating; reviewedAt: number }> = [];
    let card = newSchedule();
    for (const rating of [1, 3, 3, 1, 3, 3, 3] as StudyRating[]) {
      const reviewedAt = Math.max(NOON, card.dueAt) + 3 * MINUTE;
      reviews.push({ rating, reviewedAt });
      card = applyReview(card, rating, reviewedAt, context);
    }
    expect(replayReviews(reviews, context)).toEqual(card);
    expect(replayReviews([...reviews].reverse(), context)).toEqual(card);
    expect(replayReviews([], context)).toEqual(newSchedule());
  });

  it('keeps the dates it was given when the settings or the load change afterwards', () => {
    const load = (day: number) => (day % 2 === 0 ? 30 : 0);
    const reviews: StudyReview[] = [];
    let card = newSchedule();
    for (const rating of [1, 3, 3, 3, 1, 3, 3] as StudyRating[]) {
      const reviewedAt = Math.max(NOON, card.dueAt) + MINUTE;
      card = applyReview(card, rating, reviewedAt, { ...context, load });
      reviews.push({ rating, reviewedAt, interval: givenInterval(card) });
    }
    const later = { ...context, rules: { ...DEFAULT_RULES, retention: 0.95, learningSteps: [1, 10, 30] } };
    const again = replayReviews(reviews, later);
    expect(again).toMatchObject({
      state: card.state,
      intervalDays: card.intervalDays,
      dueAt: card.dueAt,
      stability: card.stability,
      difficulty: card.difficulty,
      lapses: card.lapses,
      reps: 7,
    });
    expect(reviews[0]?.interval).toBe(-600);
    expect(reviews[1]?.interval).toBeGreaterThan(0);
  });

  it('goes on from an interval when a card arrives without its reviews', () => {
    const card = learnedSchedule(40, NOON, DEFAULT_RULES);
    expect(card).toMatchObject({ state: 'review', intervalDays: 40, reps: 0, lapses: 0 });
    expect(new Date(card.dueAt).toISOString()).toBe('2027-01-30T04:00:00.000Z');
    expect(applyReview(card, 3, card.dueAt, context).intervalDays).toBeGreaterThan(60);
  });

  it('remembers the same however often the reader wants to review', () => {
    const strict = learnedSchedule(40, NOON, { ...DEFAULT_RULES, retention: 0.97 });
    expect(strict.stability).toBe(learnedSchedule(40, NOON, DEFAULT_RULES).stability);
  });

  it('tells the vocabulary what it knows: nothing, learning, then known from 21 days', () => {
    expect(vocabularyStateOf(newSchedule())).toBeNull();
    expect(vocabularyStateOf(answer([3]))).toBe('learning');
    expect(vocabularyStateOf({ state: 'review', intervalDays: 20 })).toBe('learning');
    expect(vocabularyStateOf({ state: 'review', intervalDays: 21 })).toBe('known');
    expect(vocabularyStateOf({ state: 'relearning', intervalDays: 0 })).toBe('learning');
  });
});

describe('moving the cards a reader already has', () => {
  /** Cards with all kinds of histories, spread over quiet and busy days as in real use. */
  const cards = Array.from({ length: 60 }, (_, i) => {
    const ctx = { ...context, seed: `${i}:あ:reading`, load: (day: number) => (day * 7 + i) % 5 };
    const ratings: StudyRating[] = [3, 2, 4, 3, 1, 3, 3, 4, 2, 3].slice(i % 4, (i % 4) + 2 + (i % 6)) as StudyRating[];
    const before = answer(ratings.slice(0, -1), newSchedule(), ctx);
    const last: LastAnswer = { rating: ratings.at(-1) as StudyRating, before: before.intervalDays };
    return { ctx, last, card: answer([last.rating], before, ctx) };
  }).filter(({ card }) => card.state === 'review');
  /** One that has just come out of its steps. */
  const learned: LastAnswer = { rating: 3, before: 0 };

  it('moves nothing when nothing changed', () => {
    expect(cards.length).toBeGreaterThan(40);
    const moved = cards.filter(({ card, last, ctx }) => intervalUnder(card, last, ctx) !== card.intervalDays);
    expect(moved).toEqual([]);
  });

  /** Answers of all kinds, early and late, each with the card before it and after it. */
  function* answersUnder(rules: StudyRules) {
    const ratings: StudyRating[] = [3, 2, 3, 4, 3, 2, 1, 3, 3, 2, 4, 3];
    for (let n = 0; n < 300; n++) {
      const seed = `${n}:あ:reading`;
      const busy = (shift: number) => (day: number) => ((day + shift) * 7 + n) % 11;
      let before = newSchedule();
      let at = NOON;
      for (let i = 0; i < 9; i++) {
        const rating = ratings[(n + i * 5) % 12] as StudyRating;
        const card = applyReview(before, rating, at, { rules, seed, load: busy(0) });
        // The other cards are on other days by now.
        if (card.state === 'review') yield { before, rating, at, card, seed, load: busy(5) };
        // Half of them on their day, the rest much sooner or much later.
        const wait = card.dueAt - at;
        at = Math.round(at + wait * ([1, 1, 0.3, 1.8][(n + i) % 4] as number)) + MINUTE;
        before = card;
      }
    }
  }
  const VERSIONS = [6, 7] as const;

  it.each(
    VERSIONS.flatMap(
      (version): Array<[version: number, week: string, more: Partial<StudyRules>]> => [
        [version, 'every day alike', {}],
        [version, 'light and rest days', { weekdayLoad: [0.5, 1, 0, 1, 1, 0.5, 1] }],
        [version, 'a rest day and a longest interval', { weekdayLoad: [0, 1, 1, 1, 1, 1, 1], maxIntervalDays: 30 }],
      ],
    ),
  )('moves nothing either after early, late, hard and easy answers: FSRS-%i, %s', (version, _, more) => {
    const rules = { ...DEFAULT_RULES, weights: usualWeights(version as FsrsVersion), ...more };
    const moved: unknown[] = [];
    let given = 0;
    for (const { before, rating, card, seed, load } of answersUnder(rules)) {
      given++;
      const under = intervalUnder(card, { rating, before: before.intervalDays }, { rules, seed, load });
      if (under !== card.intervalDays) moved.push({ card, before, rating, under });
    }
    expect(given).toBeGreaterThan(1500);
    expect(moved).toEqual([]);
  });

  it.each(VERSIONS)('brings nearly all the ones a higher retention wants sooner: FSRS-%i', (version) => {
    const rules = { ...DEFAULT_RULES, weights: usualWeights(version) };
    const stricter = { ...rules, retention: 0.95 };
    let late = 0;
    let left = 0;
    for (const { before, rating, at, card, seed } of answersUnder(rules)) {
      // The most that the same answer could give now: with every day quieter than the one before it.
      const most = applyReview(before, rating, at, { rules: stricter, seed, load: (day) => -day }).intervalDays;
      if (card.intervalDays <= most) continue;
      late++;
      const under = intervalUnder(card, { rating, before: before.intervalDays }, { rules: stricter, seed });
      if (under >= card.intervalDays) left++;
    }
    expect(late).toBeGreaterThan(1500);
    expect(left / late).toBeLessThan(0.08);
  });

  it('brings cards sooner for a higher retention, later for a lower one', () => {
    const card = learnedSchedule(100, NOON, SIX);
    const under = (retention: number) => intervalUnder(card, learned, { ...six, rules: { ...SIX, retention } });
    expect(under(0.95)).toBeGreaterThanOrEqual(35);
    expect(under(0.95)).toBeLessThanOrEqual(50);
    expect(under(0.8)).toBeGreaterThan(250);
    expect(under(0.9)).toBe(100);
  });

  it('takes cards off a rest day, and leaves learning cards alone', () => {
    const rules = { ...DEFAULT_RULES, weekdayLoad: [0, 1, 1, 1, 1, 1, 1] };
    for (const { card, last, ctx } of cards) {
      const reviewed = studyDayOf(card.lastReviewAt ?? 0, 'UTC', 4);
      expect(studyWeekday(reviewed + intervalUnder(card, last, { ...ctx, rules }))).not.toBe(0);
    }
    const learning = answer([1]);
    expect(intervalUnder(learning, { rating: 1, before: 0 }, { ...context, rules })).toBe(0);
  });

  it('takes a short interval to the quieter side of a rest day', () => {
    const card = answer([3], newSchedule(), six);
    const today = studyDayOf(NOON, 'UTC', 4);
    const weekdayLoad = [1, 1, 1, 1, 1, 1, 1];
    weekdayLoad[studyWeekday(today + card.intervalDays)] = 0;
    const under = (busy: number) =>
      intervalUnder(card, learned, {
        ...six,
        rules: { ...SIX, weekdayLoad },
        load: (day) => (day === today + busy ? 30 : 0),
      });
    expect(card.intervalDays).toBe(2);
    expect(under(1)).toBe(3);
    expect(under(3)).toBe(1);
  });
});

it('a word brings help at its sixth failure, and at every third one after it', () => {
  const failures = Array.from({ length: 16 }, (_, lapses) => lapses);
  expect(failures.filter((lapses) => isSlipping(lapses))).toEqual([6, 9, 12, 15]);
  // Or from the one the reader says; never with 0.
  expect(failures.filter((lapses) => isSlipping(lapses, 1))).toEqual([1, 4, 7, 10, 13]);
  expect(failures.filter((lapses) => isSlipping(lapses, 0))).toEqual([]);
});

describe('a word failed too many times in a day', () => {
  const rules = { ...DEFAULT_RULES, failsToday: 3 };
  const card = answer([3]);
  const failedBefore = (failed: number, rating: StudyRating = 1) =>
    applyReview(card, rating, card.dueAt, { ...context, rules, failed });

  it('waits for the next one', () => {
    expect(failedBefore(1).dueAt).toBe(card.dueAt + 10 * MINUTE);
    const left = failedBefore(2);
    expect(left).toMatchObject({ state: 'relearning', lapses: 1 });
    expect(studyDayOf(left.dueAt, 'UTC', 4)).toBe(studyDayOf(card.dueAt, 'UTC', 4) + 1);
    expect(failedBefore(2, 3)).toEqual(failedBefore(0, 3));
  });

  it('is on the same date when its history is played again', () => {
    const left = failedBefore(2);
    const review = { rating: 1 as const, reviewedAt: card.dueAt, interval: givenInterval(left) };
    expect(replayReview(card, review, context)).toEqual(left);
  });
});

describe('card keys', () => {
  it('schedules the same dictionary entry by word, reading and skill', () => {
    for (const kind of ['reading', 'writing'] as const) {
      expect(parseStudyCardKey(studyCardKey(123, 'がっこう', kind))).toEqual({
        wordId: 123,
        reading: 'がっこう',
        kind,
      });
    }
  });
  it('keeps the two skills distinct for a character outside the BMP', () => {
    const keys = ['kanji:𠮷:writing', 'kanji:𠮷:recognition'];
    const targets = keys.map((key) => {
      const card = parseStudyCardKey(key);
      if (!card) throw new Error(key);
      expect(studyCardKey(card.wordId, card.reading, card.kind)).toBe(key);
      expect(card.wordId).toBeLessThan(0);
      return card.wordId;
    });
    expect(new Set(targets).size).toBe(2);
    for (const invalid of ['kanji:山川:writing', 'kanji:山:reading', 'kanji:a:recognition', '123:山:recognition']) {
      expect(parseStudyCardKey(invalid)).toBeNull();
    }
  });

  it('tells the cards of no word by their note and their place in it', () => {
    const NOTE = 1_622_548_800_123;
    const keys = [0, 1, 11].map((ord) => studyCardKey(noteTarget(NOTE), noteCard(NOTE, ord), 'card'));
    expect(keys).toEqual(['note:kpdznurf.1', 'note:kpdznurf.2', 'note:kpdznurf.12']);
    const cards = keys.map((key) => parseStudyCardKey(key));
    expect(cards.map((card) => card?.kind)).toEqual(['card', 'card', 'card']);
    expect(new Set(cards.map((card) => card?.wordId))).toEqual(new Set([noteTarget(NOTE)]));
    expect(cards.map((card) => card && studyCardKey(card.wordId, card.reading, card.kind))).toEqual(keys);
    for (const bad of ['note:', 'note:0.1', 'note:kpdznurf', 'note:kpdznurf.0', 'note:KPD.1', 'note:zzzzzzzzzzz.1']) {
      expect(parseStudyCardKey(bad)).toBeNull();
    }
  });

  it('never takes one of those for a kanji or a kana, nor the other way round', () => {
    for (const note of [1, 2 ** 24, 2 ** 31, 1_798_648_413_518, Number.MAX_SAFE_INTEGER]) {
      const id = noteTarget(note);
      expect(id).toBeGreaterThanOrEqual(-(2 ** 31));
      expect([isNoteTarget(id), isCharacterTarget(id), isKanaTarget(id)]).toEqual([true, false, false]);
    }
    for (const key of ['kanji:𠮷:writing', 'kana:きゃ:recognition', 'kana:ア:writing', 'kanji:一:recognition']) {
      const { wordId = 0 } = parseStudyCardKey(key) ?? {};
      expect([isNoteTarget(wordId), isCharacterTarget(wordId)]).toEqual([false, true]);
    }
    expect([isNoteTarget(1358280), isCharacterTarget(1358280)]).toEqual([false, false]);
  });

  it('round-trips and refuses anything else', () => {
    expect(parseStudyCardKey(studyCardKey(1358280, 'たべる'))).toEqual({
      wordId: 1358280,
      reading: 'たべる',
      kind: 'reading',
    });
    expect(parseStudyCardKey(studyCardKey(1358280, 'たべる', 'writing'))).toEqual({
      wordId: 1358280,
      reading: 'たべる',
      kind: 'writing',
    });
    for (const bad of [
      '',
      '0:あ:reading',
      '1:あ:recognition',
      '99999999999:あ:reading',
      '1::reading',
      '1:\0:reading',
      5,
    ]) {
      expect(parseStudyCardKey(bad)).toBeNull();
    }
  });
});

it('spreads new words among the reviews', () => {
  const mixed = ['r1', 'r2', 'n1', 'r3', 'r4', 'r5', 'n2', 'r6'];
  expect(interleave(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'], ['n1', 'n2'])).toEqual(mixed);
  expect(interleave([], ['n1', 'n2'])).toEqual(['n1', 'n2']);
  expect(interleave(['r1'], [])).toEqual(['r1']);
});

it('or before them or after them, with what is being learned always first', () => {
  const card = (name: string, state: StudySchedule['state']) => ({ name, schedule: { state } });
  const due = [card('l1', 'relearning'), card('r1', 'review'), card('r2', 'review')];
  const fresh = [card('n1', 'new'), card('n2', 'new')];
  const dealt = (place: Parameters<typeof dealCards>[2]) => dealCards(due, fresh, place).map(({ name }) => name);
  expect(dealt('first')).toEqual(['l1', 'n1', 'n2', 'r1', 'r2']);
  expect(dealt('last')).toEqual(['l1', 'r1', 'r2', 'n1', 'n2']);
  expect(dealt('mixed')).toEqual(interleave(['l1', 'r1', 'r2'], ['n1', 'n2']));
});
