import { describe, expect, it } from 'vitest';
import type { AnkiDeckRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { FSRS6_DEFAULT_WEIGHTS } from '@brigadasos/nadeshiko-shared/fsrs6';
import { studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { dayLimits, needsOf, presetRules, scheduleOf, zoneOf } from '@app/services/anki/deck/raw';

const NOON = Date.UTC(2026, 11, 23, 12);
const NONE = { front: [], back: [] };

describe('the rules of a preset', () => {
  it('are the ones Anki goes by', () => {
    const weights = FSRS6_DEFAULT_WEIGHTS.map((weight) => weight * 1.01);
    const preset = {
      fsrsParams6: weights,
      fsrsParams5: FSRS6_DEFAULT_WEIGHTS.slice(0, 19),
      desiredRetention: 0.8999999762,
      new: { delays: [1, 10, 4320] },
      lapse: { delays: [] },
      rev: { maxIvl: 180, perDay: 150 },
      autoplay: false,
    };
    expect(presetRules(preset, null)).toEqual({
      weights,
      retention: 0.9,
      learningSteps: [1, 10, 4320],
      relearningSteps: [],
      maxIntervalDays: 180,
      autoplay: false,
    });
  });

  it('take the retention of the deck before that of its preset, and the older parameters when there are no newer', () => {
    const old = FSRS6_DEFAULT_WEIGHTS.slice(0, 19);
    const rules = presetRules({ fsrsParams6: [], fsrsParams5: old, desiredRetention: 0.9 }, 85);
    expect(rules.retention).toBe(0.85);
    expect(rules.weights).toEqual([...old, 0, 0.5]);
  });

  it('have its easy days, from Sunday on, unless that Anki does not look for the quiet ones', () => {
    // From Monday on.
    const preset = { easyDaysPercentages: [1, 1, 1, 1, 0.25, 0, 0.5] };
    expect(presetRules(preset, null).weekdayLoad).toEqual([0.5, 1, 1, 1, 1, 0.5, 0]);
    expect(presetRules(preset, null, false).weekdayLoad).toBeUndefined();
    // All of them the same is as if there were none, and so is what is not a week.
    for (const easyDaysPercentages of [Array(7).fill(1), Array(7).fill(0), Array(7).fill(0.5), [], [0, 1], 'no']) {
      expect(presetRules({ easyDaysPercentages }, null)).not.toHaveProperty('weekdayLoad');
    }
  });

  it('are the usual ones for a preset that says nothing', () => {
    expect(presetRules(null, null)).toEqual({
      weights: FSRS6_DEFAULT_WEIGHTS,
      retention: 0.9,
      learningSteps: [],
      relearningSteps: [],
      maxIntervalDays: 36_500,
      autoplay: true,
    });
  });
});

it('the limits of a day are the ones of the deck, or else of its preset', () => {
  const preset = { new: { perDay: 20, bury: true }, rev: { perDay: 150, bury: false } };
  const own = { newLimit: null, reviewLimit: null };
  expect(dayLimits(preset, own, false)).toEqual({ fresh: 20, reviews: 150, newApart: false, buries: true });
  expect(dayLimits(preset, { newLimit: 5, reviewLimit: 0 }, true)).toEqual({
    fresh: 5,
    reviews: 0,
    newApart: true,
    buries: true,
  });
  const none = { fresh: 9_999, reviews: 9_999, newApart: false };
  expect(dayLimits({ rev: { bury: true } }, {}, false)).toEqual({ ...none, buries: true });
  expect(dayLimits(null, {}, false)).toEqual({ ...none, buries: false });
});

describe('where a card is', () => {
  const rules = presetRules({ new: { delays: [1, 10, 60] }, lapse: { delays: [10] } }, null);
  // The collection is on its day 1000, which is the 23rd.
  const today = Math.floor(NOON / 86_400_000);
  const dayAt = (day: number) => studyDayStart(today + day - 1000, 'UTC', 4);
  const at = (...row: AnkiDeckRow) => scheduleOf(row, rules, dayAt);

  it('says when a review is due, on the clock of the collection', () => {
    const seconds = Date.UTC(2026, 11, 13, 20) / 1000;
    expect(at(1, 7, 2, 2, 1002, 12, 0, 9, 1, seconds, 15.5, 6.2)).toEqual({
      state: 'review',
      step: 0,
      stability: 15.5,
      difficulty: 6.2,
      dueAt: Date.UTC(2026, 11, 25, 4),
      lastReviewAt: seconds * 1000,
      intervalDays: 12,
      reps: 9,
      lapses: 1,
    });
  });

  it('counts the steps from the end, as Anki does', () => {
    const due = NOON / 1000 + 600;
    const memory = [0.4, 6] as const;
    expect(at(1, 7, 1, 1, due, 0, 2002, 1, 0, NOON / 1000, ...memory)).toMatchObject({ state: 'learning', step: 1 });
    expect(at(1, 7, 1, 1, due, 0, 3, 1, 0, NOON / 1000, ...memory)).toMatchObject({ step: 0, dueAt: due * 1000 });
    // Its preset had more steps when it was last answered, or has none now.
    expect(at(1, 7, 1, 1, due, 0, 9, 1, 0, NOON / 1000, ...memory).step).toBe(0);
    expect(at(1, 7, 3, 1, due, 5, 1, 8, 2, NOON / 1000, ...memory)).toMatchObject({
      state: 'relearning',
      step: 0,
      intervalDays: 0,
      lapses: 2,
    });
  });

  it('gives a step of days its day, and a new card none', () => {
    expect(at(1, 7, 1, 3, 1001, 0, 1, 2, 0, NOON / 1000, 1, 5).dueAt).toBe(Date.UTC(2026, 11, 24, 4));
    expect(at(1, 7, 0, 0, 350, 0, 0, 0, 0, null, null, null)).toMatchObject({
      state: 'new',
      dueAt: 0,
      stability: null,
      lastReviewAt: null,
    });
  });

  it('works out a memory from the interval for a review that comes without one', () => {
    const { stability, difficulty, lastReviewAt } = at(1, 7, 2, 2, 1000, 30, 0, 4, 0, null, null, null);
    expect(stability).toBeCloseTo(30, 5);
    expect(difficulty).toBeGreaterThanOrEqual(1);
    expect(difficulty).toBeLessThanOrEqual(10);
    expect(lastReviewAt).toBe(Date.UTC(2026, 10, 23, 4));
  });
});

describe('the clock of the deck', () => {
  it('is the one of the reader when their computer is on it, summer and winter', () => {
    expect(zoneOf('Europe/Madrid', 60, NOON)).toBe('Europe/Madrid');
    expect(zoneOf('Europe/Madrid', 120, Date.UTC(2026, 6, 1))).toBe('Europe/Madrid');
  });

  it('is another with the same time when it is not', () => {
    expect(zoneOf('Europe/Madrid', 540, NOON)).toBe('Etc/GMT-9');
    expect(zoneOf('Asia/Tokyo', -300, NOON)).toBe('Etc/GMT+5');
    expect(zoneOf('Asia/Tokyo', 0, NOON)).toBe('UTC');
    expect(zoneOf('Asia/Tokyo', 330, NOON)).toBe('Asia/Kolkata');
    expect(zoneOf('Asia/Tokyo', 345, NOON)).toBe('Asia/Kathmandu');
  });
});

describe('what a card needs of Anki', () => {
  it.each([
    ['typing', '<b>猫</b> [[type:Reading]]', ''],
    ['math', '', 'x is \\(\\frac{1}{2}\\)'],
    ['math', '<script>1</script> \\[x^2\\]', ''],
    ['remote', '<img src="https://example.com/a.png">', ''],
    ['remote', "<script src='//cdn.example.com/x.js'></script>", ''],
    ['remote', '<link rel="stylesheet" href="https://fonts.example.com/css">', ''],
  ])('%s', (need, front, back) => {
    expect(needsOf({ front, back, sounds: NONE }, '')).toEqual([need]);
  });

  it('a voice, and a font from elsewhere', () => {
    expect(needsOf({ front: '', back: '', sounds: { front: [null], back: [] } }, '')).toEqual(['speech']);
    const css = '@import url("https://fonts.googleapis.com/css2?family=Noto");';
    expect(needsOf({ front: '', back: '', sounds: NONE }, css)).toEqual(['remote']);
  });

  it('nothing, for a card with its own files and a link', () => {
    const front = '<img src="猫.png"><a href="https://jisho.org/search/猫">猫</a> https://example.com';
    expect(needsOf({ front, back: '', sounds: { front: ['猫.mp3'], back: [] } }, 'p { src: url(_f.ttf) }')).toEqual([]);
  });

  it('nothing, for one of Senren: its script speaks of formulas, and its icons are here', () => {
    const icons =
      '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">';
    const front = `${icons}<SCRIPT type="module">${String.raw`const math = /\\[([^\\]]+)\\]/g;`}</SCRIPT>`;
    expect(needsOf({ front, back: `${front}<script>'\\(x\\)'`, sounds: NONE }, '')).toEqual([]);
    expect(needsOf({ front: `${front}<img src="https://example.com/a.png">`, back: '', sounds: NONE }, '')).toEqual([
      'remote',
    ]);
  });

  it('does not take long to say, whatever comes', () => {
    const started = performance.now();
    const hostile = [
      'src= '.repeat(200_000),
      '<link '.repeat(200_000),
      '\\('.repeat(500_000),
      '<script>'.repeat(200_000),
      `url(${' '.repeat(1e6)}`,
    ];
    for (const front of hostile) expect(needsOf({ front, back: '', sounds: NONE }, '')).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
