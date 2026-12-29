import { createError, defineEventHandler, getRequestHeader, readBody, setResponseHeader } from 'h3';
import { z } from 'zod';
import type { SlimToken } from '~/utils/tokenEnrichment';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { logger } from '~~/server/utils/logger';

// The words of a sentence of a book, for the word card of the reader. The per-IP ceiling of `/api/dictionary/` applies
// (server/middleware/10-rate-limit-dictionary.ts). The text is the reader's own: never cached and never logged.

/** The reader cuts at 400. */
const SENTENCE_MAX = 500;
/** The first sentence after a start also loads the parser's word list, which takes a few seconds. */
const TIMEOUT_MS = 8000;
/** The longest sentence in UTF-8, with room for the JSON around it. */
const MAX_BODY_BYTES = SENTENCE_MAX * 6 + 100;

const body = z.object({ sentence: z.string().trim().min(1).max(SENTENCE_MAX) }).strict();

export default defineEventHandler(async (event): Promise<{ tokens: SlimToken[] }> => {
  setResponseHeader(event, 'cache-control', 'private, no-store');
  const length = Number(getRequestHeader(event, 'content-length'));
  if (
    !(length > 0 && length <= MAX_BODY_BYTES) ||
    !getRequestHeader(event, 'content-type')?.startsWith('application/json')
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Expected one sentence' });
  }
  const parsed = body.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Expected one sentence' });

  const config = useRuntimeConfig();
  try {
    return await $fetch<{ tokens: SlimToken[] }>(internalBackendUrl(config, '/v1/dictionary/parse'), {
      method: 'POST',
      body: parsed.data,
      headers: buildInternalBackendHeaders(config),
      timeout: TIMEOUT_MS,
    });
  } catch (error: unknown) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    logger.warn({ status }, 'Sentence parse failed');
    throw dictionaryUnavailable(event, 'Dictionary temporarily unavailable');
  }
});
