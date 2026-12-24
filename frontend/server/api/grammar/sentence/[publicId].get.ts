import { createError, getRouterParam, setResponseHeader } from 'h3';
import type { SentenceGrammar } from '~/utils/sentenceGrammar';
import { dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { searchableGrammarPoints } from '~~/server/utils/grammarDirectory';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';
import { sentenceGrammarPoints } from '~~/server/utils/sentenceGrammar';

/** A sentence's points change only when it is edited or a release re-tags the corpus. */
const CACHE_SECONDS = 60 * 60;

/**
 * The grammar points of one sentence, asked for when a reader opens them on its card. Not kept in Nitro's cache:
 * there are far more sentences than it holds, and each one is a short indexed read.
 */
export default defineEventHandler(async (event): Promise<SentenceGrammar> => {
  const publicId = getRouterParam(event, 'publicId') ?? '';
  if (!/^[A-Za-z0-9_-]{12}$/.test(publicId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid sentence id' });
  }
  const config = useRuntimeConfig();
  try {
    const [catalog, { matches }] = await Promise.all([
      searchableGrammarPoints(),
      $fetch<{ matches: { slug: string; b: number; e: number }[] }>(
        internalBackendUrl(config, `/v1/media/segments/${publicId}/grammar`),
        { headers: buildInternalBackendHeaders(config), timeout: 5000 },
      ),
    ]);
    setResponseHeader(event, 'cache-control', `public, max-age=${CACHE_SECONDS}`);
    return { points: sentenceGrammarPoints(matches, catalog) };
  } catch (error: unknown) {
    if ((error as { statusCode?: number })?.statusCode === 404) {
      throw createError({ statusCode: 404, statusMessage: 'Sentence not found' });
    }
    logger.warn({ publicId, err: error }, 'Sentence grammar lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});
