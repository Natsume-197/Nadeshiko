import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE,
  PREDICTIONS_PER_MINUTE,
  VISIBLE_PREDICTIONS_PER_MINUTE,
  predictionRouteMax,
} from './wordPrediction';

describe('the prediction contract', () => {
  it('keeps client prefetch under the default route limit, with room left for hover and play', () => {
    const route = predictionRouteMax(DEFAULT_DICTIONARY_LOOKUPS_PER_MINUTE);
    expect(PREDICTIONS_PER_MINUTE).toBeLessThan(route);
    expect(VISIBLE_PREDICTIONS_PER_MINUTE).toBeLessThan(PREDICTIONS_PER_MINUTE);
  });
});
