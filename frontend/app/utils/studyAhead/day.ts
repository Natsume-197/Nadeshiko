import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { DEFAULT_RULES, MAX_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import { settingsIn } from '@brigadasos/nadeshiko-shared/studyApi';
import { type DayAhead, dayAhead, type DeckAhead, type StudyPace } from '@brigadasos/nadeshiko-shared/studyPace';
import type { StudySettings } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';

type SomeDeck = Pick<Deck, 'settings' | 'sources'>;

/** The ones that have something to learn from: the rest bring no new words. */
const bringing = (decks: readonly SomeDeck[]) => decks.filter(({ sources }) => sources.length > 0);

/** The ones that bring new words to a usual day, with how many: the first ones take theirs, up to the amount of the day. */
function shareDay(settings: StudySettings, decks: readonly SomeDeck[]) {
  let left = settings.newPerDay;
  return bringing(decks).flatMap(({ settings: own }) => {
    const theirs = settingsIn(settings, own);
    const newPerDay = Math.min(left, theirs.newPerDay);
    left -= newPerDay;
    return newPerDay > 0 ? [{ own, settings: { ...theirs, newPerDay } }] : [];
  });
}

/** What the decks bring to a day to come, each one with its own settings. A reader without any has one that goes as in
 * the settings. */
export function decksAhead(settings: StudySettings, decks: readonly SomeDeck[]): DeckAhead[] {
  const theirs = bringing(decks).length > 0 ? shareDay(settings, decks).map((deck) => deck.settings) : [settings];
  return theirs.map(({ newPerDay, retention, weights, options }) => ({
    newPerDay,
    maxReviews: options.maxReviews,
    rules: {
      ...DEFAULT_RULES,
      weights: weights ?? usualWeights(options.fsrs),
      retention,
      learningSteps: options.learningSteps,
      relearningSteps: options.relearningSteps,
      maxIntervalDays: options.longestWait || MAX_INTERVAL_DAYS,
    },
  }));
}

/** Whether the retention of the settings changes that day. It does not when each of those decks has its own. */
export function followsRetention(settings: StudySettings, decks: readonly SomeDeck[]): boolean {
  if (bringing(decks).length === 0) return true;
  return shareDay(settings, decks).some(({ own }) => own.retention === undefined);
}

/** A day to work out, as text: a worker takes it as it is, and two that are alike have the same answer. */
export const askDay = (decks: readonly DeckAhead[], pace: StudyPace): string => JSON.stringify([decks, pace]);
export const workOut = (asked: string): DayAhead => dayAhead(...(JSON.parse(asked) as Parameters<typeof dayAhead>));
