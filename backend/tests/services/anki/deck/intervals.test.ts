import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { studiedOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { AnkiDeckRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import {
  applyReview,
  givenInterval,
  replayReview,
  type StudyRating,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { type Deck, deckRules } from '@app/services/anki/deck/deck';
import { dayLimits, dayStarts, type PresetRules, presetRules, scheduleOf } from '@app/services/anki/deck/raw';
import { historyOf, joinHistories } from '@app/services/study/import/plan';

/** A card that was answered for years in a real Anki: see `anki-addon/tests/intervals.py`. */
interface PlayedCard {
  dayStartHour: number;
  deck: { preset: unknown; retention: number | null };
  answers: Array<[seconds: number, today: number, card: AnkiDeckRow, offered: number[], rating: StudyRating]>;
  /** The card after them, and its rows in the history of Anki. */
  last: AnkiDeckRow;
  log: Array<[seconds: number, ease: number, interval: number, lastInterval: number, factor: number, kind: number]>;
}

const cards = readFileSync(new URL('../../../../../anki-addon/tests/intervals.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((line): PlayedCard => JSON.parse(line));

function rulesOf({ dayStartHour, deck }: PlayedCard): StudyRules & PresetRules {
  const preset = presetRules(deck.preset, deck.retention);
  const setup = {
    utcOffset: 0,
    dayStartHour,
    buttons: 4 as const,
    limits: dayLimits(deck.preset, {}, false),
    presets: [preset],
  };
  const [rules] = deckRules({ setup, sentAt: 1 } as Deck, 'UTC');
  if (!rules) throw new Error('No rules');
  return { ...preset, ...rules };
}

/** Whole days when positive and seconds when negative, as Anki writes it: a second more or less is its rounding. */
const isNear = (ours: number, theirs: number) => ours === theirs || (theirs < 0 && Math.abs(ours - theirs) <= 1);

it('a card of their Anki gets what Anki offers on each button, and is then as it is there', () => {
  let answers = 0;
  /** Where in our range Anki's own day was, 0 to 1. */
  const places: number[] = [];
  for (const [number, played] of cards.entries()) {
    const { dayStartHour, answers: given } = played;
    const rules = rulesOf(played);
    let here: StudySchedule | null = null;
    for (const [seconds, today, row, offered, rating] of given) {
      const now = seconds * 1000;
      const day = studyDayOf(now, 'UTC', dayStartHour);
      const ends = studyDayStart(day + 1, 'UTC', dayStartHour);
      const card = scheduleOf(row, rules, dayStarts({ today, ends }, 'UTC', dayStartHour));
      const about = { card: number, answer: answers, row, offered, rules };

      if (here) {
        const { state, step, reps, lapses, intervalDays } = card;
        expect({ ...about, now: here }).toMatchObject({ ...about, now: { state, step, reps, lapses, intervalDays } });
        if (row[4] < 1e9) {
          // Of a step that goes on to another day there is only the day: see `deckQueue`.
          expect(studyDayOf(here.dueAt, 'UTC', dayStartHour), JSON.stringify(about)).toBe(day + row[4] - today);
        } else {
          // Anki makes one of minutes up to a quarter longer, and five minutes at most, so that cards do not go together.
          const longest = Math.min(300_000, (here.dueAt - (here.lastReviewAt ?? 0)) / 4);
          expect(card.dueAt - here.dueAt, JSON.stringify(about)).toBeGreaterThanOrEqual(-1000);
          expect(card.dueAt - here.dueAt, JSON.stringify(about)).toBeLessThanOrEqual(longest + 1000);
        }
        // What Anki keeps of its numbers.
        expect(Math.abs((here.stability ?? 0) - (card.stability ?? 0))).toBeLessThan(
          0.0002 * (card.stability ?? 1) + 1e-4,
        );
        expect(Math.abs((here.difficulty ?? 0) - (card.difficulty ?? 0))).toBeLessThan(0.002);
      }

      for (const [index, theirs] of offered.entries()) {
        const button = (index + 1) as StudyRating;
        // The first day that it can be, and the last: each time all the days have more reviews than one of them.
        const [first = 0, last = 0] = [1, -1].map((way) => {
          const load = (on: number) => way * (on - day) * 1000 + 1e9;
          return givenInterval(applyReview(card, button, now, { rules, seed: String(row[0]), load }));
        });
        // With no steps, Anki forgets the longest interval of a card that fails.
        const asked = Math.min(theirs, rules.maxIntervalDays);
        const isGiven = asked > 0 && first > 0 ? asked >= first && asked <= last : isNear(first, asked);
        expect(isGiven, `${JSON.stringify(about)} on ${button}: from ${first} to ${last}`).toBe(true);
        // Anki does not spread the ones that fail.
        if (button === 1 && card.state === 'review') expect(last, JSON.stringify(about)).toBe(first);
        if (last > first) places.push((asked - first) / (last - first));
      }
      const interval = offered[rating - 1] as number;
      here = replayReview(card, { rating, reviewedAt: now, interval }, { rules, seed: '' });
      answers += 1;
    }
  }
  expect(answers).toBeGreaterThan(300);
  // Nor is there any day here that Anki would not give: its own are all over the range, up to both ends.
  expect(places.length).toBeGreaterThan(400);
  expect(places.filter((place) => place === 0).length).toBeGreaterThan(60);
  expect(places.filter((place) => place === 1).length).toBeGreaterThan(60);
  expect(places.reduce((sum, place) => sum + place, 0) / places.length).toBeCloseTo(0.5, 1);
});

it('a card brought in from there, of which only its answers come, has the memory and the date that Anki gave it', () => {
  /** Answers in a step of days, which Anki writes like the interval of a learned card. */
  let steps = 0;
  for (const played of cards) {
    const { dayStartHour, last, log } = played;
    const rules = rulesOf(played);
    const [, today] = played.answers.at(-1) ?? [0, 0];
    const now = (log.at(-1)?.[0] ?? 0) * 1000;
    const day = studyDayOf(now, 'UTC', dayStartHour);
    const dayAt = (n: number) => studyDayStart(day + n - today, 'UTC', dayStartHour);
    const [, , type, queue, due, interval] = last;
    const answers = log.map(([seconds, ease, given, before, factor, kind]) => {
      if (kind !== 1 && before > 0) steps += 1;
      return { at: seconds * 1000, ease, interval: given, lastInterval: before, factor, ms: 0, kind };
    });
    const card = { word: '', ...studiedOf({ type, queue, due, interval }, answers, dayAt) };
    const { schedule } = joinHistories('', [], [historyOf('', card, rules, now)], rules, now);

    const there = scheduleOf(last, rules, dayStarts({ today, ends: dayAt(today + 1) }, 'UTC', dayStartHour));
    const about = JSON.stringify({ last, log, schedule });
    const { state, reps, lapses, intervalDays, dueAt } = there;
    expect(schedule, about).toMatchObject({ state, reps, lapses, intervalDays });
    expect(studyDayOf(schedule.dueAt, 'UTC', dayStartHour), about).toBe(studyDayOf(dueAt, 'UTC', dayStartHour));
    expect(Math.abs((schedule.stability ?? 0) / (there.stability ?? 1) - 1), about).toBeLessThan(0.005);
    expect(Math.abs((schedule.difficulty ?? 0) - (there.difficulty ?? 0)), about).toBeLessThan(0.02);
  }
  expect(steps).toBeGreaterThan(20);
});
