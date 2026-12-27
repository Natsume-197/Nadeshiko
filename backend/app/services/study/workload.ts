import { setImmediate } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import { applyReview, recallOf, type StudyRules, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import { estimateMinutes } from '@brigadasos/nadeshiko-shared/studyPace';
import type { CatchUpChoice, CatchUpPlan } from '@brigadasos/nadeshiko-shared/studyApi';
import { CARD_COLUMNS, comesUp, dayLoadOf, keyOfRow, scheduleOfRow, type StudyCardRow } from './cards';
import { loadByDeck } from './decks';
import { waitingCards } from './waiting';
import { todayOf, updateStudySettings, type StudySettings, startOfDay } from './settings';
import { studyPace, usualDay } from './summary';

/**
 * Coming back after a break. Instead of everything that piled up, the reader picks so many reviews a day; new words
 * wait until all that is due fits in that.
 */

/** Nobody is offered a pace that takes longer, and by then the estimate would be a guess. */
const LONGEST_DAYS = 120;
/** Cards the estimate plays with. With more than these, each one stands for several. */
const SAMPLE_CARDS = 1_000;
const SMALLEST_PACE = 20;
const MAX_CHOICES = 3;

interface PiledCard {
  key: string;
  schedule: StudySchedule;
  /** The ones of its deck. */
  rules: StudyRules;
}

/**
 * The study day on which everything due fits in a day of `perDay` reviews. It plays the days until then as the sessions
 * would go: first the words most likely to be remembered, some of them forgotten, as many as their memory says, and
 * all of them back on their next date. Null when it takes too long. Each card stands for `each`, and `reviewed` are
 * already done today.
 */
function caughtUpOn(
  pile: readonly PiledCard[],
  perDay: number,
  { timeZone, dayStartHour }: Pick<StudySettings, 'timeZone' | 'dayStartHour'>,
  { now = Date.now(), each = 1, reviewed = 0 } = {},
): number | null {
  const dayOf = (at: number) => studyDayOf(at, timeZone, dayStartHour);
  const load = new Map<number, number>();
  const placed = ({ schedule, ...card }: PiledCard) => {
    const due = dayOf(schedule.dueAt);
    load.set(due, (load.get(due) ?? 0) + 1);
    return { ...card, schedule, due, seen: dayOf(schedule.lastReviewAt ?? 0), stability: schedule.stability ?? 1 };
  };
  const cards = pile.map(placed);
  const today = dayOf(now);
  let room = Math.max(0, perDay - reviewed);
  let forgotten = 0;
  for (let day = today; day <= today + LONGEST_DAYS; day++) {
    const waiting = cards.filter((card) => card.due <= day);
    if (day > today && waiting.length * each <= perDay) return day;
    const done = waiting
      .sort((a, b) => (day - a.seen) / a.stability - (day - b.seen) / b.stability)
      .slice(0, Math.floor(room / each));
    for (const card of done) {
      const { key, rules } = card;
      const context = { rules, seed: key, load: dayLoadOf(load) };
      forgotten += 1 - (recallOf(card.schedule, day - card.seen, rules) ?? 0);
      const failed = forgotten >= 1;
      if (failed) forgotten -= 1;
      let next = applyReview(card.schedule, failed ? 1 : 3, now + (day - today) * DAY_MS, context);
      // It is asked again until it gets days.
      while (next.state !== 'review') next = applyReview(next, 3, next.dueAt, context);
      Object.assign(card, placed({ key, rules, schedule: next }));
    }
    room += perDay - done.length * each;
  }
  return null;
}

/** The reader's reviews due while a catch-up may last, and how many cards each one stands for. */
async function loadPile(db: DataSource, userId: number, settings: StudySettings) {
  const until = startOfDay(settings, todayOf(settings) + LONGEST_DAYS + 1);
  const [{ rulesOf }, rows] = await Promise.all([
    loadByDeck(db, userId, settings),
    db.query(
      `SELECT * FROM (
         SELECT ${CARD_COLUMNS}, row_number() OVER (ORDER BY c.due_at, c.id) AS n,
                ceil(count(*) OVER () / $3::float8)::int AS "each"
           FROM "StudyCard" c
          WHERE c.user_id = $1 AND c.state = 2 AND c.due_at < $2 AND ${comesUp(settings)}
       ) card WHERE n % "each" = 0`,
      [userId, until, SAMPLE_CARDS],
    ) as Promise<Array<StudyCardRow & { each: number }>>,
  ]);
  return {
    pile: rows.map(
      (row): PiledCard => ({ key: keyOfRow(row), schedule: scheduleOfRow(row), rules: rulesOf(row.deck_id) }),
    ),
    each: rows[0]?.each ?? 1,
  };
}

/** An amount people would say: 45, 130. */
const roundAmount = (amount: number): number => {
  const step = amount < 100 ? 5 : amount < 500 ? 10 : 50;
  return Math.round(amount / step) * step;
};

/** What to offer a reader with a pile: two or three paces from their usual day up, with where each one leads. */
export async function planCatchUp(db: DataSource, userId: number, settings: StudySettings): Promise<CatchUpPlan> {
  const [{ all }, usual, { pile, each }, pace] = await Promise.all([
    waitingCards(db, userId, settings),
    usualDay(db, userId, settings),
    loadPile(db, userId, settings),
    studyPace(db, userId),
  ]);
  const { reviews, reviewed } = all;
  async function choiceOf(perDay: number): Promise<CatchUpChoice> {
    // Each amount plays through thousands of answers: the other requests get a turn before it.
    await setImmediate();
    const doneBy = caughtUpOn(pile, perDay, settings, { each, reviewed });
    return { perDay, minutes: estimateMinutes(pace, perDay, 0), doneBy };
  }

  const current = settings.options.catchUp?.perDay;
  const choices = current === undefined ? [] : [await choiceOf(current)];
  let offered = 0;
  let perDay = roundAmount(Math.max(SMALLEST_PACE, usual ?? 0));
  for (; perDay < reviews && offered < MAX_CHOICES; perDay = roundAmount(perDay * 1.6)) {
    // Not even if nothing ever came back.
    if (reviews / perDay > LONGEST_DAYS) continue;
    const choice = await choiceOf(perDay);
    if (choice.doneBy === null) continue;
    offered += 1;
    if (perDay !== current) choices.push(choice);
  }
  return { waiting: reviews, usual, choices: choices.sort((a, b) => a.perDay - b.perDay) };
}

/** A catch-up is over on the day that everything due fits in its daily amount. */
export async function hasCaughtUp(db: DataSource, userId: number, settings: StudySettings): Promise<boolean> {
  const { catchUp } = settings.options;
  if (!catchUp) return false;
  const { reviews, reviewed } = (await waitingCards(db, userId, settings)).all;
  return reviews + reviewed <= catchUp.perDay;
}

/** The settings of now: a catch-up ends by itself. */
export async function endCatchUp(
  dataSource: DataSource,
  userId: number,
  settings: StudySettings,
): Promise<StudySettings> {
  if (!(await hasCaughtUp(dataSource, userId, settings))) return settings;
  return updateStudySettings(dataSource, userId, { options: { catchUp: null, caughtUp: todayOf(settings) } });
}
