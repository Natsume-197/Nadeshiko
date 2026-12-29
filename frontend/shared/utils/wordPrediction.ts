/** Most words one prediction request can carry: about a phone screen of sentences, so filling it takes one trip. */
export const WORDS_PER_PREDICTION = 48;

/**
 * Field lengths `/api/dictionary/words/prefetch` accepts. The client used to copy 100/100/200/16, and one word
 * over a copied limit would refuse the whole batch (#807).
 */
export const PREDICTION_LEMMA_MAX = 100;
export const PREDICTION_SURFACE_MAX = 100;
export const PREDICTION_READING_MAX = 200;
export const PREDICTION_POS_MAX = 16;

/** Prefetch gets one eighth of the dictionary lookup budget, so clicks still have room. */
export const PREDICTION_RATE_DIVISOR = 8;

/** Default of `NUXT_RATE_LIMIT_DICTIONARY_MAX`. The client budgets assume this default. */
export const DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE = 120;

/** Requests a minute the prefetch route allows for one dictionary budget. */
export function predictionRouteMax(dictionaryMax: number): number {
  return Math.max(1, Math.floor(dictionaryMax / PREDICTION_RATE_DIVISOR));
}

/** Client prediction budget: one under the default route limit, so going over it does not pause every prediction. */
export const PREDICTIONS_PER_MINUTE = predictionRouteMax(DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE) - 1;

/** Visible-sentence prefetch leaves two of those requests for hover and play. */
export const VISIBLE_PREDICTIONS_PER_MINUTE = PREDICTIONS_PER_MINUTE - 2;
