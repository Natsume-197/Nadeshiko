import type { DataSource } from 'typeorm';
import { ankiDeckNumber } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { KNOWN_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import { offsetAt, studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import {
  ANSWER_KINDS,
  type AnswerKind,
  type ByKind,
  type Charted,
  type GivenAnswer,
  MEMORY_TIMES,
  type MemoryTime,
  pointsFor,
  type Remembered,
  type StatsRange,
  type StudyCalendar,
  type StudyHistory,
  type StudyStats,
  type WordsKnown,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { loadDecks } from '@app/services/anki/deck/deck';
import { type DeckDone, deckDone } from '@app/services/anki/deck/history';
import { type LatestAnswer, latestInAnki, type LogPlace } from '@app/services/anki/deck/log';
import { describeWords } from './browse';
import { comesUp } from './cards';
import { loadByDeck, type OnlyDeck } from './decks';
import { inTurn } from './listening';
import { REVIEW_ORIGIN, originName } from './reviews';
import { mostReviews, roomForReviews, waitingCards } from './waiting';
import { todayOf, type StudySettings, dayOf, startOfDay } from './settings';
import { CARDS_IN_ANKI, COUNTED_IN_ANKI } from './theirAnki';

/** What a reader's answers add up to, with the ones to the decks of their Anki, in all their decks or in one of them. What
 * their cards are like now is in `cardStats.ts`. */

/** The cards of reader `$1`, or only the ones in a deck. */
const cardsIn = (only: OnlyDeck | null): string =>
  `SELECT id FROM "StudyCard" WHERE user_id = $1${only ? ` AND deck_id = ${only.id}` : ''}`;
/** With an answer as `r`: it is of one of those. */
const isIn = (only: OnlyDeck | null): string => (only ? `r.card_id IN (${cardsIn(only)})` : 'TRUE');

interface Life {
  today: number;
  /** The study day of the first answer. */
  since: number | null;
  /** What was done with the decks of their Anki, on any day. */
  inAnki: DeckDone[];
}

async function lifeOf(db: DataSource, userId: number, settings: StudySettings, only: OnlyDeck | null): Promise<Life> {
  const today = todayOf(settings);
  const [[start], inAnki] = await Promise.all([
    db.query(
      `SELECT reviewed_at FROM "StudyReview" r WHERE user_id = $1 AND undone_at IS NULL AND forgotten_at IS NULL
          AND rating > 0 AND ${isIn(only)} ORDER BY reviewed_at LIMIT 1`,
      [userId],
    ) as Promise<Array<{ reviewed_at: Date }>>,
    deckDone(db, userId, settings, only?.anki),
  ]);
  const begun = inAnki.filter(({ answers }) => answers > 0).map(({ day }) => day);
  if (start) begun.push(dayOf(settings, start.reviewed_at.getTime()));
  return { today, since: begun.length > 0 ? Math.min(today, ...begun) : null, inAnki };
}

interface Period extends Life, Charted {
  /** The first study day of the range. */
  first: number;
}

/** The study days a range covers. Everything begins with the first answer, or a little before it, so that no point has
 * fewer days than the others. */
async function periodOf(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  range: StatsRange,
  only: OnlyDeck | null,
): Promise<Period> {
  const life = await lifeOf(db, userId, settings, only);
  const { today, since } = life;
  const { span, points } = pointsFor(range === 'all' ? today - (since ?? today) + 1 : range);
  return { ...life, range, span, first: today - points * span + 1 };
}

/** When each study day from `first` to `last` begins, or only every `step` days. */
const dayStarts = (first: number, last: number, settings: StudySettings, step = 1): string[] =>
  Array.from({ length: Math.ceil((last - first + 1) / step) }, (_, i) => startOfDay(settings, first + i * step));

/** What reader `$1` answered from `$2` on, and the last answer of each card before that: it says how the card arrived. So do
 * the ones that they have cleared, which count for nothing else. */
const historySql = (only: OnlyDeck | null): string => `
  SELECT card_id, reviewed_at, client_id, interval, duration_ms, rating, state_before, origin, forgotten_at
    FROM "StudyReview" r WHERE user_id = $1 AND reviewed_at >= $2 AND undone_at IS NULL AND ${isIn(only)}
  UNION ALL
  SELECT earlier.*
    FROM (${cardsIn(only)}) card CROSS JOIN LATERAL (
      SELECT card_id, reviewed_at, client_id, interval, duration_ms, rating, state_before, origin, forgotten_at
        FROM "StudyReview" WHERE card_id = card.id AND reviewed_at < $2 AND undone_at IS NULL
       ORDER BY reviewed_at DESC, client_id DESC LIMIT 1
    ) earlier`;

/**
 * The answers that reader `$1` gave here on the days that begin at `$3`, the first being `n` 1, with how many days their
 * card had been away (`$4` and more is mature). `first` is the first one that a card gets on a study day. The last
 * condition says `<>` because Postgres takes `>` to leave few rows, and then sorts them all on disk.
 */
const answersSql = (only: OnlyDeck | null): string => `(
  SELECT n, first, rating, duration_ms, reviewed_at,
         CASE WHEN state_before = 3 THEN 'relearning' WHEN state_before <> 2 THEN 'learning'
              WHEN days < $4 THEN 'young' ELSE 'mature' END AS kind
    FROM (SELECT *, lag(interval, 1, 0) OVER card AS days,
                 lag(CASE WHEN rating > 0 THEN n END) OVER card IS DISTINCT FROM n AS first
            FROM (SELECT *, width_bucket(reviewed_at, $3::timestamptz[]) AS n FROM (${historySql(only)}) history) answer
          WINDOW card AS (PARTITION BY card_id ORDER BY reviewed_at, client_id)) r
   WHERE n <> 0 AND rating <> 0 AND forgotten_at IS NULL AND NOT ${COUNTED_IN_ANKI})`;

/** How far the clock of the reader is from UTC, in seconds, from each of these moments on. */
function clocksOf(starts: readonly string[], timeZone: string): { from: string[]; seconds: number[] } {
  const from = [starts[0] ?? ''];
  const offset = (at: number) => offsetAt(at, timeZone);
  let before = Date.parse(starts[0] ?? '');
  const seconds = [offset(before) / 1000];
  for (const start of starts.slice(1)) {
    let after = Date.parse(start);
    const now = offset(after);
    const next = after;
    if (now !== offset(before)) {
      while (after - before > 1000) {
        const half = Math.floor((before + after) / 2);
        if (offset(half) === now) after = half;
        else before = half;
      }
      from.push(new Date(after).toISOString());
      seconds.push(now / 1000);
    }
    before = next;
  }
  return { from, seconds };
}

/** What some answers are, by day and kind, by kind and button, and by hour of the clock. */
interface Answered {
  days: Array<{ n: number; kind: AnswerKind; answers: number; timed: number; minutes: number }>;
  buttons: Array<{ kind: AnswerKind; rating: number; answers: number }>;
  hours: Array<{ hour: number; answers: number; right: number }>;
}

async function answered(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  { first, today }: Pick<Period, 'first' | 'today'>,
  only: OnlyDeck | null,
): Promise<Answered> {
  const starts = dayStarts(first, today, settings);
  const { from, seconds } = clocksOf(starts, settings.timeZone);
  type Row = Answered['days'][number] & Answered['buttons'][number] & Answered['hours'][number];
  const rows: Array<{ [K in keyof Row]: K extends 'n' | 'rating' | 'hour' ? Row[K] | null : Row[K] }> = await db.query(
    `SELECT n, kind, rating, hour, count(*)::int AS answers, count(*) FILTER (WHERE rating > 1)::int AS right,
            count(*) FILTER (WHERE duration_ms > 0)::int AS timed, (sum(duration_ms) / 60000.0)::float8 AS minutes
       FROM (SELECT *, ((EXTRACT(epoch FROM reviewed_at)::bigint + ($6::int[])[width_bucket(reviewed_at, $5::timestamptz[])])
                          / 3600 % 24)::int AS hour
               FROM ${answersSql(only)} answer) r
      GROUP BY GROUPING SETS ((n, kind), (kind, rating), (hour))`,
    [userId, starts[0], starts, KNOWN_INTERVAL_DAYS, from, seconds],
  );
  const those = (which: 'n' | 'rating' | 'hour') => rows.filter((row) => row[which] !== null) as Row[];
  return { days: those('n'), buttons: those('rating'), hours: those('hour') };
}

const noKinds = (): ByKind => ({ learning: 0, relearning: 0, young: 0, mature: 0 });
const hundredths = (value: number) => Math.round(value * 100) / 100;
const sumOf = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);
/** The same of a day in their Anki. */
const buttonsIn = ({ kinds }: DeckDone): Answered['buttons'] =>
  ANSWER_KINDS.flatMap((kind) => kinds[kind].buttons.map((answers, i) => ({ kind, rating: i + 1, answers })));
const hoursIn = ({ hours }: DeckDone): Answered['hours'] =>
  hours.map(([answers, right], hour) => ({ hour, answers, right }));

/** What was answered in a range, for the charts of the answers. */
export async function studyStats(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  range: StatsRange,
  only: OnlyDeck | null = null,
): Promise<StudyStats> {
  const period = await periodOf(db, userId, settings, range, only);
  const { span, today, first } = period;
  const { days, buttons, hours } = await answered(db, userId, settings, period, only);

  const points = Array.from({ length: (today - first + 1) / span }, (_, i) => ({
    day: first + i * span,
    answers: noKinds(),
    minutes: noKinds(),
  }));
  const theirs = period.inAnki.filter(({ day, answers }) => answers > 0 && day >= first && day <= today);
  const studied = new Set([...days.map(({ n }) => first + n - 1), ...theirs.map(({ day }) => day)]);
  const timed = { answers: 0, minutes: 0 };
  const add = (day: number, kind: AnswerKind, answers: number, minutes: number) => {
    const point = points[Math.floor((day - first) / span)];
    if (!point) return;
    point.answers[kind] += answers;
    point.minutes[kind] += minutes;
    timed.minutes += minutes;
  };
  for (const row of days) {
    add(first + row.n - 1, row.kind, row.answers, row.minutes);
    timed.answers += row.timed;
  }
  for (const { day, answers, kinds } of theirs) {
    timed.answers += answers;
    for (const kind of ANSWER_KINDS) add(day, kind, sumOf(kinds[kind].buttons), kinds[kind].minutes);
  }
  const pressed: StudyStats['buttons'] = { learning: [0, 0, 0, 0], young: [0, 0, 0, 0], mature: [0, 0, 0, 0] };
  for (const { kind, rating, answers } of [...buttons, ...theirs.flatMap(buttonsIn)]) {
    const ofKind = pressed[kind === 'relearning' ? 'learning' : kind];
    ofKind[rating - 1] = (ofKind[rating - 1] ?? 0) + answers;
  }
  const byHour: StudyStats['hours'] = Array.from({ length: 24 }, () => [0, 0]);
  for (const { hour, answers, right } of [...hours, ...theirs.flatMap(hoursIn)]) {
    const [before, rightBefore] = byHour[hour] ?? [0, 0];
    byHour[hour] = [before + answers, rightBefore + right];
  }
  for (const { minutes } of points) {
    for (const kind of Object.keys(minutes) as AnswerKind[]) minutes[kind] = hundredths(minutes[kind]);
  }
  return {
    range,
    span,
    day: today,
    studied: studied.size,
    timed: { ...timed, minutes: hundredths(timed.minutes) },
    points,
    hours: byHour,
    buttons: pressed,
  };
}

/** What was done on a study day, and what came back on it: only the first answer that a card gets in a day says whether it
 * was remembered, and only of the ones that were out of their first steps. */
interface DayDone {
  day: number;
  answers: number;
  young: number;
  young_remembered: number;
  known: number;
  known_remembered: number;
}

async function daysDone(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  { first, today, inAnki }: Pick<Period, 'first' | 'today' | 'inAnki'>,
  only: OnlyDeck | null,
): Promise<DayDone[]> {
  const starts = dayStarts(first, today, settings);
  const own: Array<Omit<DayDone, 'day'> & { n: number }> = await db.query(
    `SELECT n, count(*)::int AS answers,
            count(*) FILTER (WHERE first AND kind = 'young')::int AS young,
            count(*) FILTER (WHERE first AND kind = 'young' AND rating > 1)::int AS young_remembered,
            count(*) FILTER (WHERE first AND kind = 'mature')::int AS known,
            count(*) FILTER (WHERE first AND kind = 'mature' AND rating > 1)::int AS known_remembered
       FROM ${answersSql(only)} r GROUP BY n`,
    [userId, starts[0], starts, KNOWN_INTERVAL_DAYS],
  );
  const rows = new Map(own.map(({ n, ...done }) => [first + n - 1, { day: first + n - 1, ...done }]));
  for (const { day, answers, young, young_remembered, known, known_remembered } of inAnki) {
    if (day < first || day > today || answers === 0) continue;
    const here = rows.get(day);
    rows.set(day, {
      day,
      answers: answers + (here?.answers ?? 0),
      young: young + (here?.young ?? 0),
      young_remembered: young_remembered + (here?.young_remembered ?? 0),
      known: known + (here?.known ?? 0),
      known_remembered: known_remembered + (here?.known_remembered ?? 0),
    });
  }
  return [...rows.values()].sort((a, b) => a.day - b.day);
}

/** The first and the last day of each time, counted back from today. */
const TIMES: Record<MemoryTime, [first: number, last: number]> = {
  today: [0, 0],
  yesterday: [1, 1],
  week: [6, 0],
  month: [29, 0],
  year: [364, 0],
  all: [Number.POSITIVE_INFINITY, 0],
};

function remembered(days: readonly DayDone[], from: number, to: number): Remembered {
  const sum = { young: { asked: 0, remembered: 0 }, mature: { asked: 0, remembered: 0 } };
  for (const done of days) {
    if (done.day < from || done.day > to) continue;
    sum.young.asked += done.young;
    sum.young.remembered += done.young_remembered;
    sum.mature.asked += done.known;
    sum.mature.remembered += done.known_remembered;
  }
  return sum;
}

/** Days in a row with answers, up to today or to yesterday. Those of rest are only passed over. `from`: the last day that
 * it needs to have, which is where it was broken. */
function streakOf(
  days: ReadonlyArray<StudyHistory['days'][number]>,
  { today, since, settings }: { today: number; since: number; settings: StudySettings },
): { streak: number; from: number } {
  const answeredOn = new Set(days.map(([day]) => day));
  let streak = 0;
  for (let day = today; day >= since; day--) {
    if (answeredOn.has(day)) streak += 1;
    else if (day < today && settings.options.weekdayLoad[studyWeekday(day)] !== 0) return { streak, from: day };
  }
  return { streak, from: since };
}

/** Every day of the reader, how much they remembered and what they have done today. */
export async function studyHistory(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  only: OnlyDeck | null = null,
): Promise<StudyHistory> {
  const { today, since, inAnki } = await lifeOf(db, userId, settings, only);
  const [days, now] = await Promise.all([
    daysDone(db, userId, settings, { first: since ?? today, today, inAnki }, only),
    answered(db, userId, settings, { first: today, today }, only),
  ]);
  const inAnkiToday = inAnki.filter(({ day }) => day === today);
  const sums: StudyHistory['today'] = { answers: 0, seconds: 0, again: 0, kinds: noKinds(), right: 0 };
  for (const { kind, rating, answers } of [...now.buttons, ...inAnkiToday.flatMap(buttonsIn)]) {
    sums.answers += answers;
    sums.kinds[kind] += answers;
    if (rating === 1) sums.again += answers;
    else if (kind === 'mature') sums.right += answers;
  }
  for (const { minutes } of [...now.days, ...inAnkiToday]) sums.seconds += minutes * 60;
  const all = days.map(({ day, answers }): StudyHistory['days'][number] => [day, answers]);
  return {
    day: today,
    since,
    streak: streakOf(all, { today, since: since ?? today + 1, settings }).streak,
    days: all,
    target: settings.retention,
    memory: Object.fromEntries(
      MEMORY_TIMES.map((time) => {
        const [first, last] = TIMES[time];
        return [time, remembered(days, today - first, today - last)];
      }),
    ) as StudyHistory['memory'],
    today: { ...sums, seconds: Math.round(sums.seconds) },
  };
}

/** Days ahead that the start page shows. */
const FORECAST_DAYS = 30;

/** With a calm pace after a break, what does not fit in a day waits for the next one, until nothing is behind. From then
 * on there is no limit, unless it `lasts`: then it is the reader's own. `room` is what is left of the first day. */
export function spreadOut(due: readonly number[], perDay: number, room = perDay, lasts = false): number[] {
  let waiting = 0;
  let behind = true;
  return due.map((count, n) => {
    waiting += count;
    const most = n === 0 ? room : perDay;
    behind = lasts ? waiting > most : behind && waiting > most;
    const today = behind ? most : waiting;
    waiting -= today;
    return today;
  });
}

/** The reviews of the next days with the most that a day takes: of all of them together while they catch up, or of the
 * ones of each deck that has a limit of its own. */
async function pacedReviews(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  rows: ReadonlyArray<{ n: number; deck: number | null; reviews: number }>,
): Promise<number[]> {
  const daysOf = (some: typeof rows) => {
    const days = new Array<number>(FORECAST_DAYS).fill(0);
    for (const { n, reviews } of some) if (n < FORECAST_DAYS) days[n] = (days[n] ?? 0) + reviews;
    return days;
  };
  const [{ settingsOf }, waiting] = await Promise.all([
    loadByDeck(db, userId, settings),
    waitingCards(db, userId, settings),
  ]);
  if (settings.options.catchUp) {
    return spreadOut(daysOf(rows), settings.options.catchUp.perDay, roomForReviews(settings, waiting.all, false));
  }
  const all = daysOf([]);
  for (const deck of new Set(rows.map((row) => row.deck))) {
    const own = settingsOf(deck);
    const most = mostReviews(own);
    const due = daysOf(rows.filter((row) => row.deck === deck));
    const room = roomForReviews(own, waiting.of(deck), false);
    const paced = most === null ? due : spreadOut(due, most, room, true);
    for (const [n, count] of paced.entries()) all[n] = (all[n] ?? 0) + count;
  }
  return all;
}

/** The cards that will come in each of the next days, at the pace of the reader. */
async function forecast(db: DataSource, userId: number, settings: StudySettings): Promise<StudyCalendar['coming']> {
  const today = todayOf(settings);
  const starts = dayStarts(today, today + FORECAST_DAYS, settings);
  const [inAnki, rows] = await Promise.all([
    db.query(
      `SELECT greatest(width_bucket(due_at, $2::timestamptz[]) - 1, 0) AS n, count(*)::int AS cards
         FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
        WHERE d.user_id = $1 AND d.status = 'ready' AND state <> 0 AND due_at < $3 AND NOT suspended GROUP BY 1`,
      [userId, starts, starts.at(-1)],
    ) as Promise<Array<{ n: number; cards: number }>>,
    db.query(
      `SELECT greatest(width_bucket(due_at, $2::timestamptz[]) - 1, (NOT ${inTurn('$4')})::int) AS n, deck_id AS deck,
              count(*) FILTER (WHERE state = 2)::int AS reviews, count(*) FILTER (WHERE state <> 2)::int AS learning
         FROM "StudyCard" c
        WHERE user_id = $1 AND state IN (1, 2, 3) AND due_at < $3 AND ${comesUp(settings)}
        GROUP BY 1, 2`,
      [userId, starts, starts.at(-1), starts[0]],
    ) as Promise<Array<{ n: number; deck: number | null; reviews: number; learning: number }>>,
  ]);
  const learning = new Map<number, number>();
  for (const row of rows) learning.set(row.n, (learning.get(row.n) ?? 0) + row.learning);
  const theirs = new Map(inAnki.map(({ n, cards }) => [n, cards]));
  return (await pacedReviews(db, userId, settings, rows)).map((count, n) => ({
    day: today + n,
    due: count + (learning.get(n) ?? 0) + (theirs.get(n) ?? 0),
  }));
}

/** Days of the calendar before today. */
const CALENDAR_DAYS = 364;

/** The days from `first` to `last` with answers, the oldest first. */
async function answeredDays(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  { first, last, inAnki }: { first: number; last: number } & Pick<Life, 'inAnki'>,
): Promise<StudyHistory['days']> {
  const starts = dayStarts(first, last + 1, settings);
  const rows: Array<{ n: number; answers: number }> = await db.query(
    `SELECT width_bucket(reviewed_at, $2::timestamptz[]) AS n, count(*)::int AS answers FROM "StudyReview" r
      WHERE user_id = $1 AND reviewed_at >= $3 AND reviewed_at < $4 AND undone_at IS NULL AND rating > 0
        AND forgotten_at IS NULL AND NOT ${COUNTED_IN_ANKI} GROUP BY 1`,
    [userId, starts, starts[0], starts.at(-1)],
  );
  const days = new Map(rows.map(({ n, answers }) => [first + n - 1, answers]));
  for (const { day, answers } of inAnki) {
    if (answers > 0 && day >= first && day <= last) days.set(day, (days.get(day) ?? 0) + answers);
  }
  return [...days].sort(([a], [b]) => a - b);
}

export async function studyCalendar(db: DataSource, userId: number, settings: StudySettings): Promise<StudyCalendar> {
  const { today, since: begun, inAnki } = await lifeOf(db, userId, settings, null);
  const since = begun ?? today + 1;
  const first = Math.max(today - CALENDAR_DAYS, Math.min(since, today));
  const [days, coming] = await Promise.all([
    answeredDays(db, userId, settings, { first, last: today, inAnki }),
    forecast(db, userId, settings),
  ]);
  let row = streakOf(days, { today, since: Math.max(first, since), settings });
  // It goes on before the first day of the calendar.
  if (since < first && row.from === first) {
    const before = await answeredDays(db, userId, settings, { first: since, last: first - 1, inAnki });
    row = streakOf([...before, ...days], { today, since, settings });
  }
  return { day: today, since: begun, streak: row.streak, days, coming };
}

/**
 * How many words were known at the end of the day before the range, and every `span` days from there on. It walks back
 * from what the cards say now, so it reads the answers of the range and not the whole history. A word is known while any
 * of its cards is; a card that arrived learned counts from the day it arrived, and one started over stops counting.
 */
export async function wordsKnown(
  db: DataSource,
  userId: number,
  settings: StudySettings,
  range: StatsRange,
  only: OnlyDeck | null = null,
): Promise<WordsKnown> {
  const { span, today, first, inAnki } = await periodOf(db, userId, settings, range, only);
  const starts = dayStarts(first, today, settings, span);
  const [cards, [theirs], changes]: [
    Array<{ word_id: number; cards: number }>,
    Array<{ words: number }>,
    Array<{ word_id: number; n: number; change: number }>,
  ] = await Promise.all([
    db.query(
      `SELECT word_id, count(*)::int AS cards FROM "StudyCard"
        WHERE id IN (${cardsIn(only)}) AND kind = 0 AND state = 2 AND interval_days >= $2 AND removed_at IS NULL
          AND id NOT IN (${CARDS_IN_ANKI})
        GROUP BY word_id`,
      [userId, KNOWN_INTERVAL_DAYS],
    ),
    db.query(
      `SELECT count(*)::int AS words FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
        WHERE d.user_id = $1 AND d.history IS NOT NULL AND main AND state = 2 AND interval_days >= $2
          AND ${only ? `d.id = ${only.anki}` : 'TRUE'}`,
      [userId, KNOWN_INTERVAL_DAYS],
    ),
    db.query(
      `SELECT word_id, width_bucket(reviewed_at, $3::timestamptz[]) AS n,
              sum(CASE WHEN known THEN 1 ELSE -1 END)::int AS change
         FROM (SELECT card_id, reviewed_at, forgotten_at, interval >= $4 AS known, lag(interval >= $4, 1, false) OVER
                        (PARTITION BY card_id ORDER BY reviewed_at, client_id) AS before
                 FROM (${historySql(only)}) history) answer
         JOIN "StudyCard" card ON card.id = answer.card_id AND card.user_id = $1 AND card.kind = 0 AND card.removed_at IS NULL
        WHERE known <> before AND reviewed_at >= $2 AND forgotten_at IS NULL AND card.id NOT IN (${CARDS_IN_ANKI})
        GROUP BY 1, 2`,
      [userId, starts[0], starts, KNOWN_INTERVAL_DAYS],
    ),
  ]);

  const between: Array<typeof changes> = starts.map(() => []);
  for (const row of changes) between[row.n - 1]?.push(row);
  const known = new Map(cards.map((row) => [row.word_id, row.cards]));
  // The deck of their Anki has its own words, and says how many more it had known after each day.
  let inTheirs = theirs?.words ?? 0;
  const learned = new Map(inAnki.map((done) => [done.day, done.learned]));
  const points = [{ day: today, known: known.size + inTheirs }];
  for (const [i, changed] of between.reverse().entries()) {
    for (const { word_id, change } of changed) {
      const before = (known.get(word_id) ?? 0) - change;
      if (before > 0) known.set(word_id, before);
      else known.delete(word_id);
    }
    for (let day = today - i * span; day > today - (i + 1) * span; day--) inTheirs -= learned.get(day) ?? 0;
    points.push({ day: today - (i + 1) * span, known: known.size + Math.max(0, inTheirs) });
  }
  return { range, span, points: points.reverse() };
}

/** What an answer given in their Anki is called here: its deck, and when it was given, which is its number there. */
const loggedId = ({ deck, at }: LogPlace): string => `anki:${deck}:${at}`;
const LOGGED_ID = /^anki:(\d{1,9}):(\d{1,15})$/;
export const isLoggedId = (id: unknown): id is string => typeof id === 'string' && LOGGED_ID.test(id);

/** The place of an answer in the list, for the ones given here and for the ones given there. Of the same moment, first come
 * the ones given here. */
interface AnswerPlace {
  at: string;
  id: string;
  inAnki: LogPlace;
}

const BEFORE_ANY_ID = '00000000-0000-0000-0000-000000000000';
const BEGINNING: AnswerPlace = { at: 'infinity', id: BEFORE_ANY_ID, inAnki: { at: Number.POSITIVE_INFINITY, deck: 0 } };

/** Null when the reader has no such answer. */
async function placeOf(db: DataSource, userId: number, id: string): Promise<AnswerPlace | null> {
  const [, deck, given] = LOGGED_ID.exec(id) ?? [];
  if (deck && given) {
    const inAnki = { at: Number(given), deck: Number(deck) };
    return { at: new Date(inAnki.at).toISOString(), id: BEFORE_ANY_ID, inAnki };
  }
  const [answer]: Array<{ at: string; ms: number }> = await db.query(
    `SELECT reviewed_at::text AS at, floor(extract(epoch FROM reviewed_at) * 1000)::float8 AS ms
       FROM (SELECT reviewed_at FROM "StudyReview" WHERE user_id = $1 AND client_id = $2
             UNION ALL SELECT reviewed_at FROM "AnkiReview" WHERE user_id = $1 AND client_id = $2) answer LIMIT 1`,
    [userId, id],
  );
  return answer ? { at: answer.at, id, inAnki: { at: answer.ms, deck: Number.POSITIVE_INFINITY } } : null;
}

/** With the reader as `$1` and the answers as `r`: the last `$4` ones before a place. */
const BEFORE_PLACE = `(r.reviewed_at, r.client_id) < ($2::timestamptz, $3::uuid)
  ORDER BY r.reviewed_at DESC, r.client_id DESC LIMIT $4`;

/** The reader's answers, here and in their Anki, the newest first. `before` is the id of the last one already shown. */
export async function latestAnswers(
  db: DataSource,
  userId: number,
  { before, limit, locale }: { before: string | null; limit: number; locale: 'en' | 'es' },
  only: OnlyDeck | null = null,
): Promise<{ answers: GivenAnswer[]; more: boolean }> {
  const place = before === null ? BEGINNING : await placeOf(db, userId, before);
  if (!place) return { answers: [], more: false };
  type Row = Parameters<typeof describeWords>[1][number] & {
    answer: string;
    at: number;
    rating: number;
    origin: number;
  };
  const inDecks = only ? [only.anki] : (await loadDecks(db, userId)).map(({ id }) => id);
  const [here, there]: [Array<Omit<Row, 'at'> & { reviewed_at: Date }>, LatestAnswer[]] = await Promise.all([
    db.query(
      `(SELECT r.client_id AS answer, r.reviewed_at, r.rating, r.origin, c.id, c.word_id, c.reading, c.kind, c.meaning, c.note,
               c.source_id
          FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
         WHERE r.user_id = $1 AND r.undone_at IS NULL AND r.forgotten_at IS NULL AND r.rating > 0 AND ${isIn(only)} AND NOT ${COUNTED_IN_ANKI}
           AND ${BEFORE_PLACE})
       UNION ALL
       (SELECT r.client_id, r.reviewed_at, r.rating, ${REVIEW_ORIGIN.WEB}, e.card_id, e.word_id, e.reading, 0, NULL, e.word,
               -r.deck_id
          FROM "AnkiReview" r JOIN "AnkiEntry" e ON e.deck_id = r.deck_id AND e.card_id = r.card_id
         WHERE r.user_id = $1 AND r.undone_at IS NULL AND r.forgotten_at IS NULL AND r.refused IS NULL
           AND ${only ? `r.deck_id = ${only.anki}` : 'TRUE'}
           AND ${BEFORE_PLACE})
       ORDER BY reviewed_at DESC, answer DESC LIMIT $4`,
      [userId, place.at, place.id, limit + 1],
    ),
    latestInAnki(db, userId, inDecks, { before: place.inAnki, limit: limit + 1 }),
  ]);
  const rows: Row[] = [
    ...here.map(({ reviewed_at, ...row }) => ({ ...row, at: reviewed_at.getTime() })),
    ...there.map(({ at, rating, deck, card, word, reading, wordId }) => ({
      ...{ answer: loggedId({ deck, at }), at, rating, origin: REVIEW_ORIGIN.ANKI },
      ...{
        id: card,
        word_id: wordId ?? 0,
        reading,
        kind: 0,
        meaning: null,
        note: word,
        source_id: ankiDeckNumber(deck),
      },
    })),
  ].sort((a, b) => b.at - a.at);
  const page = rows.slice(0, limit);
  const words = await describeWords(db, page, locale);
  return {
    more: rows.length > limit,
    answers: page.map(({ answer, at, rating, origin }, i) => ({
      id: answer,
      at,
      ...(words[i] as (typeof words)[number]),
      rating,
      origin: originName(origin),
    })),
  };
}
