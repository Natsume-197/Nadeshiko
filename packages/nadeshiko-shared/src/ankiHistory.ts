import {
  learnedSchedule,
  newSchedule,
  replayReview,
  type StudyRating,
  type StudyRules,
  type StudySchedule,
} from './study';
import type { ExportedReview } from './studyApi';

/** The history of a card here the way Anki writes it, so that studying goes on there where it stopped here. */

/** 0 learning, 1 review, 2 relearning, 4 changed by hand. */
export type AnkiReviewKind = 0 | 1 | 2 | 4;

export interface AnkiReview {
  at: number;
  ease: number;
  /** Days when positive, seconds when negative, here and in `lastInterval`. */
  interval: number;
  lastInterval: number;
  factor: number;
  ms: number;
  kind: AnkiReviewKind;
}

const LEARNING = 0;
const REVIEW = 1;
const RELEARNING = 2;
const BY_HAND = 4;
/** By the state the card was in before the answer: new, learning, review, relearning. */
const REVIEW_KINDS: readonly AnkiReviewKind[] = [LEARNING, LEARNING, REVIEW, RELEARNING];

/** The ease Anki gives a card whose date was set by hand. */
const USUAL_EASE = 2500;

/** FSRS difficulty (1 to 10) as Anki writes it in its history: 100 to 1100. */
const difficultyFactor = (difficulty: number) => Math.round(((difficulty - 1) / 9 + 0.1) * 1000);

export function ankiReviews(
  card: { key: string; reviews: ReadonlyArray<Pick<ExportedReview, 'at' | 'rating' | 'interval' | 'ms' | 'state'>> },
  rules: StudyRules,
): AnkiReview[] {
  const context = { rules, seed: card.key };
  let schedule = newSchedule();
  let last = 0;
  return card.reviews.map((review) => {
    const { at, interval } = review;
    let row: AnkiReview;
    if (review.rating === 0) {
      // Started over, or brought here already learned: with ease 0 and no factor Anki forgets what came before.
      schedule = interval > 0 ? learnedSchedule(interval, at, rules) : newSchedule(at);
      const factor = interval > 0 ? USUAL_EASE : 0;
      row = { at, ease: 0, interval, lastInterval: last, factor, ms: 0, kind: BY_HAND };
    } else {
      schedule = replayReview(schedule, { rating: review.rating as StudyRating, reviewedAt: at, interval }, context);
      row = {
        at,
        ease: review.rating,
        interval,
        lastInterval: last,
        factor: difficultyFactor(schedule.difficulty ?? 5),
        ms: review.ms,
        kind: REVIEW_KINDS[review.state] ?? REVIEW,
      };
    }
    last = interval;
    return row;
  });
}

/** Steps that a card in its first ones, or back in them, has left. */
export function ankiStepsLeft(
  { state, step }: Pick<StudySchedule, 'state' | 'step'>,
  rules: Pick<StudyRules, 'learningSteps' | 'relearningSteps'>,
): number {
  if (state !== 'learning' && state !== 'relearning') return 0;
  const steps = state === 'relearning' ? rules.relearningSteps : rules.learningSteps;
  return Math.max(1, steps.length - step);
}

/** Names the note for good, whatever is exported again later. */
export function ankiGuid(key: string): string {
  return `nadeshiko:${key.endsWith(':reading') ? key.slice(0, -':reading'.length) : key}`;
}
