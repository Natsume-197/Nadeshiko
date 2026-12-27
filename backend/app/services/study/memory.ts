import {
  learnedSchedule,
  newSchedule,
  recallOf,
  replayReview,
  type StudyRating,
} from '@brigadasos/nadeshiko-shared/study';
import type { StudyRules, StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { CardMemory, CardReview } from '@brigadasos/nadeshiko-shared/studyApi';
import { RATING_RESTART } from './reviews';

/** How the memory of a card has gone, worked out from its answers. */

const DAY_MS = 86_400_000;
/** Points of a whole curve, more or less, and the most of what goes between two answers. */
const POINTS = 160;
const MOST_BETWEEN = 40;
/** Answers closer than this part of the whole are one line in a chart. */
const TOGETHER = 1 / 500;

type Answer = Pick<CardReview, 'at' | 'rating' | 'interval'>;

interface Answered {
  at: number;
  /** The card after it. */
  card: StudySchedule;
}

/** The card after each of its answers since it last started over. */
function playAgain(reviews: readonly Answer[], rules: StudyRules, seed: string): Answered[] {
  let card = newSchedule();
  let answered: Answered[] = [];
  for (const { at, rating, interval } of reviews) {
    if (rating === RATING_RESTART) {
      card = interval > 0 ? learnedSchedule(interval, at, rules) : newSchedule();
      answered = interval > 0 ? [{ at, card }] : [];
      continue;
    }
    card = replayReview(card, { rating: rating as StudyRating, reviewedAt: at, interval }, { rules, seed });
    answered.push({ at, card });
  }
  return answered;
}

/** How far ahead the curve goes: to when the card comes back, while that leaves room for what has been. */
function endOf(first: number, now: number, dueAt: number): number {
  const been = now - first;
  const ahead = Math.min(Math.max(dueAt - now, 3 * DAY_MS) * 1.1, Math.max(been / 2, 7 * DAY_MS));
  return now + Math.max(ahead, been * 0.08);
}

/** `schedule` is how the card is now, which its answers may not tell: some come from an app without all of them. */
export function memoryOfCard(
  reviews: readonly Answer[],
  schedule: StudySchedule,
  rules: StudyRules,
  seed: string,
  now = Date.now(),
): CardMemory | null {
  const { state, stability } = schedule;
  if (state === 'new' || state === 'learning' || stability === null) return null;
  const answered = playAgain(reviews, rules, seed);
  const last = answered.at(-1);
  if (!last) return null;
  last.card = schedule;
  const first = answered[0]?.at ?? last.at;
  const end = endOf(first, now, schedule.dueAt);
  const near = (end - first) * TOGETHER;
  const seen = answered.filter(({ at }, i) => i === answered.length - 1 || (answered[i + 1]?.at ?? 0) - at > near);

  const curve: CardMemory['curve'] = [];
  const draw = ({ card }: Answered, since: number, from: number, to: number) => {
    const steps = Math.min(MOST_BETWEEN, Math.max(1, Math.ceil((POINTS * (to - from)) / (end - first))));
    for (let step = 0; step <= steps; step++) {
      const at = Math.round(from + ((to - from) * step) / steps);
      const recall = recallOf(card, (at - since) / DAY_MS, rules) ?? 1;
      curve.push([at, Math.round(recall * 10_000) / 10_000]);
    }
  };
  for (const [i, one] of seen.entries()) {
    const next = seen[i + 1];
    if (next) draw(one, one.at, one.at, next.at);
    else {
      // Now is a point of it, where what has been ends.
      draw(one, one.at, one.at, Math.max(one.at, now));
      draw(one, one.at, Math.max(one.at, now), end);
    }
  }
  return { goal: rules.retention, now: Math.max(last.at, now), curve };
}
