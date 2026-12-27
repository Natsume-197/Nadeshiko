import { applyReview, newSchedule, recallOf, type StudyRules } from './study';
import { studyDayOf, DAY_MS } from './studyDay';

/** Seconds per answer, and the share of reviews that are failed. */
export interface StudyPace {
  review: number;
  learning: number;
  fresh: number;
  failed: number;
}

/** Of a reader without a history. */
export const USUAL_PACE: StudyPace = { review: 9, learning: 7, fresh: 20, failed: 0.12 };
/** Learning answers a new word needs before it gets days, on average. */
const REPEATS_PER_NEW = 1.3;

/** Minutes for these reviews and new words, at the reader's own pace. */
export function estimateMinutes(pace: StudyPace, due: number, fresh: number): number {
  if (due + fresh === 0) return 0;
  const seconds =
    due * (pace.review + pace.failed * pace.learning) + fresh * (pace.fresh + REPEATS_PER_NEW * pace.learning);
  return Math.max(1, Math.round(seconds / 60));
}

/** Far enough for the reviews of a new amount to have arrived. */
export const PACE_DAYS = 90;
/** Words played through: enough for the forgotten ones to even out. */
const PLAYED = 40;

/** Reviews a word brings in its first `PACE_DAYS` days under these rules, on average. */
function reviewsPerWord(rules: StudyRules): number {
  const dayOf = (at: number) => studyDayOf(at, rules.timeZone, rules.dayStartHour);
  const start = 1_000 * DAY_MS;
  const end = dayOf(start) + PACE_DAYS;
  let reviews = 0;
  let forgotten = 0;
  for (let n = 0; n < PLAYED; n++) {
    const context = { rules, seed: `word ${n}` };
    // Half of the new words are not known at first sight.
    let card = applyReview(newSchedule(start), n % 2 === 0 ? 1 : 3, start, context);
    while (dayOf(card.dueAt) < end) {
      let failed = false;
      if (card.state === 'review') {
        reviews += 1;
        const days = dayOf(card.dueAt) - dayOf(card.lastReviewAt ?? start);
        forgotten += 1 - (recallOf(card, days, rules) ?? 0);
        failed = forgotten >= 1;
        if (failed) forgotten -= 1;
      }
      card = applyReview(card, failed ? 1 : 3, card.dueAt, context);
    }
  }
  return reviews / PLAYED;
}

/** What a day comes to once so many new words a day have brought their reviews. */
export function dayAhead(
  newPerDay: number,
  rules: StudyRules,
  pace: StudyPace = USUAL_PACE,
): { reviews: number; minutes: number } {
  const reviews = newPerDay * reviewsPerWord(rules);
  return { reviews: Math.round(reviews), minutes: estimateMinutes(pace, reviews, newPerDay) };
}
