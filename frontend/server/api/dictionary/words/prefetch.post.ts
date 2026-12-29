import { createError, defineEventHandler, getRequestHeader, readBody, setResponseHeader } from 'h3';
import { z } from 'zod';
import { dictionaryLookupLimit, enforceIpRateLimit } from '~~/server/utils/v1ProxyPolicy';
import { nadeshikoDictionary } from '~~/server/utils/dictionary/nadeshiko';
import { customDictionaryStack, readerCookie } from '~~/server/utils/dictionaryReader';
import { shapeWordAnswer } from '~~/server/utils/dictionaryNames';
import {
  PREDICTION_LEMMA_MAX,
  PREDICTION_POS_MAX,
  PREDICTION_READING_MAX,
  PREDICTION_SURFACE_MAX,
  WORDS_PER_PREDICTION,
  predictionRouteMax,
} from '#shared/utils/wordPrediction';

const hint = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((s) => !s.includes('\0'));
const batch = z
  .object({
    locale: z.enum(['en', 'es']),
    words: z
      .array(
        z
          .object({
            lemma: hint(PREDICTION_LEMMA_MAX).refine((s) => s.length > 0),
            surface: hint(PREDICTION_SURFACE_MAX),
            reading: hint(PREDICTION_READING_MAX),
            pos: hint(PREDICTION_POS_MAX),
          })
          .strict(),
      )
      .min(1)
      .max(WORDS_PER_PREDICTION),
  })
  .strict();

/**
 * One batch per server process, one word at a time. A lookup runs up to nine queries at once and the backend has 15
 * connections for everything, so a few lookups together would leave clicks and pages waiting for one. A batch that finds
 * another running gets no answers: its words are looked up when they are opened. No queue across readers.
 */
let active = false;
const MAX_BYTES = 512 * 1024;
/** A full batch of words at their length limits, in UTF-8. */
const MAX_BODY_BYTES = 64 * 1024;
const DEADLINE_MS = 1000;

type Answer = ReturnType<typeof shapeWordAnswer> | null;

/**
 * `answers` follows the order of `words`. It is shorter than `words` when time or space ran out: the words past its end
 * were not looked up, while a `null` inside it means there is nothing to predict for that word.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'private, no-store');
  const length = Number(getRequestHeader(event, 'content-length'));
  if (
    !(length > 0 && length <= MAX_BODY_BYTES) ||
    !getRequestHeader(event, 'content-type')?.startsWith('application/json')
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Expected a bounded JSON batch' });
  }
  await enforceIpRateLimit(event, {
    ...dictionaryLookupLimit,
    route: 'api.dictionary.prefetch',
    max: predictionRouteMax(dictionaryLookupLimit.max),
  });
  const parsed = batch.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid word batch' });
  if (active) return { answers: [] };

  active = true;
  try {
    const { words, locale } = parsed.data;
    const stack = await customDictionaryStack(event);
    const cookie = stack.hasStack ? readerCookie(event) : '';
    if (stack.hasStack && !cookie) return { answers: [] };
    const answers: Answer[] = [];
    let remaining = MAX_BYTES;
    const seen = new Set<string>();
    const deadline = Date.now() + DEADLINE_MS;

    const predict = async (word: (typeof words)[number]): Promise<Answer> => {
      const key = JSON.stringify(word);
      if (seen.has(key)) return null;
      seen.add(key);
      try {
        const answer = await nadeshikoDictionary.identify({ ...word, locale }, cookie ? { readerCookie: cookie } : {});
        if (!answer.candidates.length || answer.pending || (answer.stackFingerprint ?? null) !== stack.fingerprint)
          return null;
        return shapeWordAnswer(answer, stack.hasStack);
      } catch {
        // A failed prediction can still be looked up through the ordinary route.
        return null;
      }
    };

    for (const word of words) {
      if (Date.now() >= deadline || event.node.res.destroyed) break;
      const answer = await predict(word);
      const bytes = answer ? Buffer.byteLength(JSON.stringify(answer)) : 0;
      // Never truncate a dictionary: an answer no response could carry is left to the click.
      if (bytes > MAX_BYTES) {
        answers.push(null);
        continue;
      }
      if (bytes > remaining) break;
      remaining -= bytes;
      answers.push(answer);
    }
    return { answers };
  } finally {
    active = false;
  }
});
