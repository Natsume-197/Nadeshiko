import { usualWeights, versionOf } from '@brigadasos/nadeshiko-shared/fsrs';
import { ankiStepsLeft } from '@brigadasos/nadeshiko-shared/ankiHistory';
import { parseStudyCardKey, type StudyRules, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { ANKI_LEARNING, ANKI_NEW, ANKI_RELEARNING, ANKI_REVIEW, type AnkiCard } from '~/utils/ankiPackage';
import type { ExportedCard } from '~/utils/study';

export { ankiGuid as noteGuid, ankiReviews } from '@brigadasos/nadeshiko-shared/ankiHistory';

/** A study card the way Anki keeps it. Its history is in `ankiHistory.ts`, which the server uses too. */

const CARD_TYPES = {
  new: ANKI_NEW,
  learning: ANKI_LEARNING,
  review: ANKI_REVIEW,
  relearning: ANKI_RELEARNING,
} as const;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** The weights a deck takes to Anki, which goes on with FSRS-6: the reader's own, or its usual ones. */
export const ankiWeights = ({ weights }: Pick<StudyRules, 'weights'>): readonly number[] =>
  versionOf(weights) === 6 ? weights : usualWeights(6);

function memoryOf({ stability, difficulty, lastReviewAt }: StudySchedule, rules: StudyRules): AnkiCard['memory'] {
  if (stability === null || difficulty === null) return null;
  return {
    s: round(stability, 4),
    d: round(difficulty, 3),
    dr: round(rules.retention, 2),
    decay: round(ankiWeights(rules)[20] ?? 0, 3),
    lrt: Math.floor((lastReviewAt ?? 0) / 1000),
  };
}

/** `position` is its turn among the new cards; `firstDay` the study day the deck counts from. */
export function ankiCard(card: ExportedCard, rules: StudyRules, firstDay: number, position: number): AnkiCard {
  const { schedule } = card;
  const { state, dueAt } = schedule;
  return {
    type: CARD_TYPES[state],
    suspended: card.suspended,
    due:
      state === 'new'
        ? position
        : state === 'review'
          ? studyDayOf(dueAt, rules.timeZone, rules.dayStartHour) - firstDay
          : Math.floor(dueAt / 1000),
    intervalDays: state === 'relearning' ? 1 : schedule.intervalDays,
    reps: schedule.reps,
    lapses: schedule.lapses,
    stepsLeft: ankiStepsLeft(schedule, rules),
    memory: memoryOf(schedule, rules),
  };
}

/** The earliest day a deck has to know about, so that no card is due before it began. */
export function firstStudyDay(cards: readonly ExportedCard[], rules: StudyRules, now: number): number {
  const day = (ms: number) => studyDayOf(ms, rules.timeZone, rules.dayStartHour);
  return cards.reduce(
    (first, { schedule }) => (schedule.state === 'review' ? Math.min(first, day(schedule.dueAt)) : first),
    day(now),
  );
}

export const isByEar = ({ key }: Pick<ExportedCard, 'key'>) => parseStudyCardKey(key)?.kind === 'listening';
