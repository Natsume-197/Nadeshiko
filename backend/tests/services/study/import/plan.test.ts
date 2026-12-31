import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type StudyRules, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { studyDayIso, studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import { historyOf, joinHistories, type AddedEvent, type StoredEvent } from '@app/services/study/import/plan';

const KEY = '1358280:たべる:reading';
const DAY = 86_400_000;
const rules: StudyRules = { ...DEFAULT_RULES, timeZone: 'America/Bogota' };
/** Noon in Bogotá on 21 December 2026. */
const NOW = Date.UTC(2026, 11, 21, 17);

const daysAgo = (days: number, more = 0) => NOW - days * DAY + more;
const isoDay = (ms: number) => studyDayIso(studyDayOf(ms, rules.timeZone, rules.dayStartHour));
const dayOf = (schedule: StudySchedule) => isoDay(schedule.dueAt);

const card = (over: Partial<ImportedCard>): ImportedCard => ({ word: '食べる', state: 'review', ...over });
const stored = (id: string, at: number, rating: number, interval: number, undone = false): StoredEvent => ({
  id,
  at,
  rating,
  interval,
  undone,
});
const join = (cards: ImportedCard[], here: StoredEvent[] = [], now = NOW) =>
  joinHistories(
    KEY,
    here,
    cards.map((file) => historyOf(KEY, file, rules, now)),
    rules,
    now,
  );
/** What an import would leave stored, to bring something else in afterwards. */
const storedOf = (added: readonly AddedEvent[]): StoredEvent[] =>
  added.map(({ id, at, rating, interval }) => ({ id, at, rating, interval, undone: false }));
const told = (added: readonly AddedEvent[]) => added.map(({ at, rating, interval }) => [at, rating, interval]);

/** Learned in ten minutes, then a day, four, eleven and thirty, as Anki writes it. */
const ANKI: ImportedReview[] = [
  [daysAgo(50), 3, 8_000, -600],
  [daysAgo(50, 600_000), 3, 4_000, 1],
  [daysAgo(49), 3, 3_000, 4],
  [daysAgo(45), 3, 3_500, 11],
  [daysAgo(34), 3, 2_500, 30],
];

describe('one card of another app', () => {
  it('keeps every answer with what it gave, and comes back on the day the file says', () => {
    // Anki moved this one two days later than its last answer said.
    const { added, schedule } = join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })]);

    expect(told(added)).toEqual([
      ...ANKI.slice(0, 4).map(([at, rating, , given]) => [at, rating, given]),
      [daysAgo(34), 3, 32],
    ]);
    expect(added.map((event) => event.ms)).toEqual([8_000, 4_000, 3_000, 3_500, 2_500]);
    expect(added.map((event) => event.stateBefore)).toEqual([0, 1, 2, 2, 2]);
    expect(schedule).toMatchObject({
      state: 'review',
      intervalDays: 32,
      reps: 5,
      lapses: 0,
      lastReviewAt: daysAgo(34),
    });
    expect(dayOf(schedule)).toBe('2026-12-19');
  });

  it('stays in its learning step, with the minutes it had left', () => {
    const reviews: ImportedReview[] = [...ANKI, [NOW - 120_000, 1, 9_000, -600]];

    const { added, schedule } = join([card({ state: 'learning', dueAt: NOW + 480_000, reviews })]);

    expect(added.at(-1)).toMatchObject({ rating: 1, interval: -600, stateBefore: 2 });
    expect(schedule).toMatchObject({ state: 'relearning', dueAt: NOW + 480_000, lapses: 1 });
  });

  it('works out the days that the file does not say, but not the last ones', () => {
    // Jiten keeps when and what, and the date it comes back.
    const reviews = ANKI.map(([at, rating, ms]): ImportedReview => [at, rating, ms, 0]);

    const { added, schedule } = join([card({ dueAt: NOW + 5 * DAY, days: 39, reviews })]);

    expect(
      added
        .map((event) => event.interval)
        .slice(0, 4)
        .every((days) => days > 0),
    ).toBe(true);
    expect(added.at(-1)?.interval).toBe(39);
    expect(dayOf(schedule)).toBe('2026-12-26');
  });

  it('gets its days from our own rules when the file has no dates at all', () => {
    // jpdb only keeps when and what.
    const reviews: ImportedReview[] = [
      [daysAgo(20), 3, 0, 0],
      [daysAgo(17), 3, 0, 0],
    ];

    const { added, schedule } = join([card({ reviews })]);

    expect(added.map((event) => event.interval)).toEqual([6, 22]);
    expect(schedule).toMatchObject({ state: 'review', intervalDays: 22 });
    expect(dayOf(schedule)).toBe('2026-12-26');
  });

  it('arrives learned when it comes without its answers', () => {
    const { added, schedule } = join([card({ dueAt: NOW + 10 * DAY, days: 30 })]);

    expect(added).toEqual([
      expect.objectContaining({
        rating: 0,
        interval: 30,
        at: studyDayStart(studyDayOf(daysAgo(20), 'America/Bogota', 4), 'America/Bogota', 4),
      }),
    ]);
    expect(schedule).toMatchObject({ state: 'review', intervalDays: 30, reps: 0 });
    expect(dayOf(schedule)).toBe('2026-12-31');
  });

  it('keeps its date when that is further away than its interval', () => {
    const { schedule } = join([card({ dueAt: NOW + 60 * DAY, days: 10 })]);

    expect(dayOf(schedule)).toBe('2027-02-19');
    expect(schedule.lastReviewAt).toBeLessThanOrEqual(NOW);
  });

  it('is new when the other app started it over, whether or not it wrote it down', () => {
    const silent = join([card({ state: 'new', reviews: ANKI })]);
    const written = join([card({ state: 'new', reviews: [...ANKI, [daysAgo(3), 0, 0, 0]] })]);

    expect(silent.schedule.state).toBe('new');
    expect(silent.added).toHaveLength(6);
    expect(silent.added.at(-1)).toMatchObject({ rating: 0, interval: 0, at: daysAgo(34, 1_000) });
    expect(written.schedule.state).toBe('new');
    expect(written.added.at(-1)).toMatchObject({ rating: 0, at: daysAgo(3) });
  });

  it('has nothing to bring when it is new', () => {
    expect(join([card({ state: 'new' })])).toMatchObject({ added: [], schedule: { state: 'new' } });
  });

  it('puts the answers of a clock that runs ahead in the present, in their order', () => {
    const reviews: ImportedReview[] = [
      [NOW + 5_000, 1, 0, -600],
      [NOW + 700_000, 3, 0, 1],
    ];

    const { added } = join([card({ dueAt: NOW + DAY, days: 1, reviews })]);

    expect(added.map((event) => [event.at, event.rating])).toEqual([
      [NOW - 1, 1],
      [NOW, 3],
    ]);
  });

  it('keeps two different answers of the same moment, and one of the same written twice', () => {
    const at = daysAgo(3);
    const reviews: ImportedReview[] = [
      [at, 1, 0, -600],
      [at, 3, 0, 4],
      [at, 3, 0, 4],
    ];

    const { added } = join([card({ dueAt: NOW + DAY, days: 4, reviews })]);

    expect(told(added)).toEqual([
      [at - 1, 1, -600],
      [at, 3, 4],
    ]);
  });
});

describe('the same file again', () => {
  const first = join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })]);

  it('adds nothing', () => {
    expect(join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })], storedOf(first.added)).added).toEqual([]);
  });

  it('adds nothing a week later, for a card without answers and for one with a clock ahead', () => {
    for (const file of [
      card({ dueAt: NOW + 60 * DAY, days: 10 }),
      card({ dueAt: NOW + DAY, days: 1, reviews: [[NOW + 700_000, 3, 0, 1]] }),
      card({ state: 'new', reviews: ANKI }),
    ]) {
      expect(join([file], storedOf(join([file]).added), NOW + 7 * DAY).added).toEqual([]);
    }
  });

  it('adds only the answers given there since', () => {
    const reviews: ImportedReview[] = [...ANKI, [daysAgo(1), 3, 2_000, 70]];

    const { added, schedule } = join([card({ dueAt: NOW + 69 * DAY, days: 70, reviews })], storedOf(first.added));

    expect(told(added)).toEqual([[daysAgo(1), 3, 70]]);
    expect(dayOf(schedule)).toBe('2027-02-28');
  });

  it('leaves alone an answer the reader took back here', () => {
    const here = storedOf(first.added).map((event, i, all) => ({ ...event, undone: i === all.length - 1 }));

    const { added, schedule } = join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })], here);

    expect(added).toEqual([]);
    expect(schedule).toMatchObject({ reps: 4, intervalDays: 11 });
  });
});

describe('a word with more than one history', () => {
  const mine = [stored('a', daysAgo(5), 3, 2), stored('b', daysAgo(3), 3, 9)];

  it('keeps the date of the last answer when it was given here', () => {
    const { added, schedule } = join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })], mine);

    expect(added).toHaveLength(5);
    // What the file's last answer gave is only history now.
    expect(added.at(-1)?.interval).toBe(30);
    expect(schedule).toMatchObject({ reps: 7, intervalDays: 9, lastReviewAt: daysAgo(3) });
    expect(dayOf(schedule)).toBe('2026-12-27');
  });

  it('takes the date of the file when its answer is the last one', () => {
    const reviews: ImportedReview[] = [...ANKI, [daysAgo(1), 3, 2_000, 70]];

    const { schedule } = join([card({ dueAt: NOW + 69 * DAY, days: 70, reviews })], mine);

    expect(schedule).toMatchObject({ reps: 8, intervalDays: 70 });
    expect(dayOf(schedule)).toBe('2027-02-28');
  });

  it('counts once an answer that two apps wrote down, a moment apart', () => {
    // Jiten keeps whole seconds of what it brought from Anki.
    const anki = card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI });
    const jiten = card({
      dueAt: NOW - 2 * DAY,
      days: 32,
      reviews: ANKI.map(([at, rating]): ImportedReview => [at - 400, rating, 0, 0]),
    });

    const { added, schedule } = join([jiten], storedOf(join([anki]).added));

    expect(added).toEqual([]);
    expect(schedule.reps).toBe(5);
    expect(join([anki, jiten]).added).toHaveLength(5);
  });

  it('joins the two cards of a note, each with its answers', () => {
    const recall = card({
      dueAt: NOW + 6 * DAY,
      days: 16,
      reviews: ANKI.map(([at, ...rest]) => [at + 60_000, ...rest]),
    });
    const sibling = card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI });

    const { added, schedule } = join([sibling, recall]);

    expect(added).toHaveLength(10);
    expect(added.map((event) => event.at)).toEqual([...added].map((event) => event.at).sort((a, b) => a - b));
    // The last answer was the recall card's, so it says when the word comes back.
    expect(dayOf(schedule)).toBe('2026-12-27');
  });

  it('does not lose what was learned here because the card was started over there', () => {
    const started = card({ state: 'new', reviews: [...ANKI, [daysAgo(1), 0, 0, 0]] });

    const { added, schedule } = join([started], mine);

    expect(added.map((event) => event.rating)).toEqual([3, 3, 3, 3, 3]);
    expect(schedule).toMatchObject({ state: 'review', reps: 7 });
    expect(dayOf(schedule)).toBe('2026-12-27');
  });

  it('starts over when both cards of a note were started over', () => {
    const [one, two] = [0, 90_000].map((later) =>
      card({
        state: 'new',
        reviews: [
          ...ANKI.map(([at, ...rest]): ImportedReview => [at + later, ...rest]),
          [daysAgo(2) + later, 0, 0, 0] as ImportedReview,
        ],
      }),
    ) as [ImportedCard, ImportedCard];

    const { added, schedule } = join([one, two]);

    expect(added.filter((event) => event.rating > 0)).toHaveLength(10);
    expect(schedule.state).toBe('new');
  });

  it('still starts over what it had brought itself', () => {
    const here = storedOf(join([card({ dueAt: NOW - 2 * DAY, days: 32, reviews: ANKI })]).added);
    const reviews: ImportedReview[] = [...ANKI, [daysAgo(4), 0, 0, 0], [daysAgo(4, 60_000), 3, 1_000, 6]];

    const { added, schedule } = join([card({ dueAt: NOW + 2 * DAY, days: 6, reviews })], here);

    expect(added.map((event) => event.rating)).toEqual([0, 3]);
    expect(schedule).toMatchObject({ reps: 1, intervalDays: 6 });
    expect(dayOf(schedule)).toBe('2026-12-23');
  });

  it('keeps what answers say over a card that comes without any', () => {
    const { added, schedule } = join([card({ dueAt: NOW + 4 * DAY, days: 5 })], mine);

    expect(added).toEqual([]);
    expect(dayOf(schedule)).toBe('2026-12-27');
  });
});

describe('our own backup', () => {
  it('comes back as the same answers, with their ids, scenes and days', () => {
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] as const;
    const reviews: ImportedReview[] = [
      [daysAgo(9), 1, 3_000, -600, ids[0], 'scene-1', 'web'],
      [daysAgo(8), 3, 2_000, 12, ids[1], null, 'anki'],
    ];

    // The clock of the backup was another one: the days its answers gave are what counts.
    const { added, schedule } = join([card({ key: KEY, dueAt: NOW + 5 * DAY, days: 12, reviews })]);

    expect(added).toMatchObject([
      { id: ids[0], segment: 'scene-1', origin: 'web', interval: -600, ms: 3_000 },
      { id: ids[1], segment: null, origin: 'anki', interval: 12, ms: 2_000 },
    ]);
    expect(dayOf(schedule)).toBe('2026-12-25');
  });
});
