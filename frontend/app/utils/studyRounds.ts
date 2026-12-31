import type { StudyRounds, StudyRoundsState } from '@brigadasos/nadeshiko-shared/studyApi';
import { deviceTimeZone, STUDY_API } from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';

/** The cards of a day in rounds: one every so often, so that they don't have to be done all at once. */

export { ROUND_LATE, ROUND_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
export type { RoundLate, StudyRounds, StudyRoundsState } from '@brigadasos/nadeshiko-shared/studyApi';

export type RoundsAsked = Pick<StudyRounds, 'every' | 'cards' | 'late'> & { minutes: number };

const ROUNDS = `${STUDY_API}/rounds`;
export const roundsApi = {
  state: () => $fetch<StudyRoundsState>(ROUNDS, { query: { timeZone: deviceTimeZone() } }),
  start: (asked: RoundsAsked, reader: number) =>
    sendChange<StudyRoundsState>(ROUNDS, { method: 'POST', body: { ...asked, reader } }),
  extend: (minutes: number, reader: number) =>
    sendChange<StudyRoundsState>(`${ROUNDS}/more`, { method: 'POST', body: { minutes, reader } }),
  end: (reader: number) => sendChange(ROUNDS, { method: 'DELETE', body: { reader } }),
};

const MINUTE = 60_000;

/** How many rounds there are, without the extra one. The last can be shorter. */
export const roundsIn = (minutes: number, every: number): number => Math.max(1, Math.ceil(minutes / every - 1e-9));

export interface Round {
  done: number;
  /** Null for one that has not begun: it depends on what the ones before it leave. */
  cards: number | null;
  isFull: boolean;
}

export interface RoundsView {
  /** With the cards of this round still to do, with them done, with all of them done, or with the time over before. */
  status: 'open' | 'done' | 'finished' | 'over';
  rounds: Round[];
  /** The one of now, from 0. */
  index: number;
  done: number;
  cards: number;
  /** When this round ends, which is when the next one opens. */
  ends: number;
  hasNext: boolean;
  isExtra: boolean;
  /** For each round, the cards still to begin until it ends; under 0, the ones begun since. */
  stops: number[];
  /** Of all the rounds. */
  allDone: number;
  all: number;
  /** Cards ahead of the rounds that are over by the end of this one, or behind the ones before it when it is less than 0. */
  ahead: number;
}

type Going = Pick<StudyRoundsState, 'times' | 'left'> & { rounds: StudyRounds };

/** How the rounds go at a moment. The cards of a round are settled by what was done before it, and by all there is to do
 * today, which does not change as they are done. */
export function viewRounds({ rounds: plan, times, left }: Going, now: number): RoundsView {
  const { from, until, extra } = plan;
  const every = plan.every * MINUTE;
  const usual = roundsIn((until - from) / MINUTE, plan.every);
  const isExtra = extra !== null && now >= extra.from;
  const index = isExtra ? usual : Math.min(usual - 1, Math.max(0, Math.floor((now - from) / every)));
  const allDone = times.length;
  const all = Math.min(plan.cards ?? Number.POSITIVE_INFINITY, allDone + left);
  const isFinished = allDone >= all;

  const doneBefore = (at: number) => times.filter((time) => time < at).length;
  const start = (round: number) => (round === usual && extra ? extra.from : from + round * every);
  const cardsOf = (round: number, before: number): number => {
    if (round === usual) return Math.max(0, all - before);
    if (plan.late === 'carry') return Math.max(0, Math.ceil((all * (round + 1)) / usual) - before);
    return Math.ceil(Math.max(0, all - before) / (usual - round));
  };
  const rounds = Array.from({ length: usual + (extra ? 1 : 0) }, (_, round): Round => {
    if (round > index) return { done: 0, cards: null, isFull: isFinished };
    const before = doneBefore(start(round));
    const done = (round === index ? allDone : doneBefore(start(round + 1))) - before;
    const cards = cardsOf(round, before);
    return { done, cards, isFull: isFinished || done >= cards };
  });

  const { done, cards } = rounds[index] as Round;
  let reached = 0;
  const stops = rounds.map((_, round) => {
    if (round < index) return doneBefore(start(round + 1)) - allDone;
    reached = round === index ? allDone - done + (cards ?? 0) : reached + cardsOf(round, reached);
    const stop = reached - allDone;
    reached = Math.max(reached, allDone);
    return stop;
  });
  const isOver = now >= (extra?.until ?? until);
  const isDone = done >= (cards ?? 0);
  const [begun, due] = [index, index + 1].map((round) => Math.floor((all * Math.min(round, usual)) / usual)) as [
    number,
    number,
  ];
  return {
    status: isFinished ? 'finished' : isOver ? 'over' : isDone ? 'done' : 'open',
    rounds,
    index,
    done,
    cards: cards ?? 0,
    ends: isExtra ? (extra?.until ?? until) : Math.min(until, from + (index + 1) * every),
    hasNext: !isExtra && index + 1 < usual,
    isExtra,
    stops,
    allDone,
    all,
    ahead: isExtra ? 0 : allDone > due ? allDone - due : Math.min(0, allDone - begun),
  };
}

/** When the rounds still to come open. */
export function opensAt({ from, until, every }: StudyRounds, now: number): number[] {
  const usual = roundsIn((until - from) / MINUTE, every);
  return Array.from({ length: usual }, (_, round) => from + round * every * MINUTE).filter((at) => at > now);
}

/** "16:05" or "4:05 PM", as the reader's language has it. */
export const formatHour = (at: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(at);

/** "1 h 30 min", for some minutes. */
export function formatSpan(minutes: number, locale: string): string {
  const part = (value: number, unit: 'hour' | 'minute') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  const whole = Math.max(1, Math.round(minutes));
  const [hours, rest] = [Math.floor(whole / 60), whole % 60];
  return [...(hours > 0 ? [part(hours, 'hour')] : []), ...(rest > 0 ? [part(rest, 'minute')] : [])].join(' ');
}
