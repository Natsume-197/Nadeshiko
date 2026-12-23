import { serverTimed } from '~/utils/serverTimed';
import type { MediaGrammarCounts } from '~~/server/api/media/grammar/[publicId].get';

/**
 * One title's grammar point and kanji counts. The title card and the Grammar tab share this key, so the page asks
 * once, and the server render loads it so both figures are in the first HTML. The wait is capped because the
 * counts are an enrichment: a cold lookup should not hold the page.
 */
export function useMediaGrammarCounts(publicId: () => string) {
  return useAsyncData<MediaGrammarCounts | null>(
    () => `media-grammar-${publicId()}`,
    (nuxtApp) =>
      serverTimed(nuxtApp, 'grammar', () =>
        $fetch<MediaGrammarCounts>(`/api/media/grammar/${publicId()}`, { timeout: 3000 }),
      ),
    { default: () => null },
  );
}
