import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { DEFAULT_RULES } from '@brigadasos/nadeshiko-shared/study';
import { settingsIn } from '@brigadasos/nadeshiko-shared/studyApi';
import { dayAhead } from '@brigadasos/nadeshiko-shared/studyPace';
import type { StudySettings } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';

/** About how many reviews a day the decks come to, once their new words have brought theirs. A reader without any has the
 * ones of a deck that goes as in the settings. */
export function reviewsAhead(
  settings: StudySettings,
  decks: ReadonlyArray<Pick<Deck, 'settings' | 'sources'>>,
): number {
  const bringing = decks.filter(({ sources }) => sources.length > 0).map((deck) => settingsIn(settings, deck.settings));
  /** New words a day of the decks that space them the same: working one out takes a while. */
  const alike = new Map<string, { newPerDay: number; of: StudySettings }>();
  const limits: number[] = [];
  for (const of of bringing.length > 0 ? bringing : [settings]) {
    const { retention, newPerDay, options } = of;
    const key = JSON.stringify([retention, options.learningSteps]);
    alike.set(key, { newPerDay: (alike.get(key)?.newPerDay ?? 0) + newPerDay, of });
    limits.push(options.maxReviews || Number.POSITIVE_INFINITY);
  }
  let reviews = 0;
  for (const { newPerDay, of } of alike.values()) {
    const { weights, retention, options } = of;
    const { learningSteps, relearningSteps, fsrs } = options;
    const rules = {
      ...DEFAULT_RULES,
      weights: weights ?? usualWeights(fsrs),
      retention,
      learningSteps,
      relearningSteps,
    };
    reviews += dayAhead(newPerDay, rules).reviews;
  }
  return Math.min(
    reviews,
    limits.reduce((sum, limit) => sum + limit, 0),
  );
}
