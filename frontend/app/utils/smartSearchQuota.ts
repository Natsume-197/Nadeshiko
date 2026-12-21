import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import type { VocabularyOverview } from '~/composables/useVocabulary';

export const LOW_FREE_SMART_SEARCHES = 3;

export function freeSmartSearchQuota(overview: VocabularyOverview | null) {
  if (!overview || isSmartSearchFilterAllowed(overview.access)) return null;
  return typeof overview.quota?.remaining === 'number' ? overview.quota : null;
}
