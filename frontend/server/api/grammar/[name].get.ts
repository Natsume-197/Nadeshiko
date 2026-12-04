import { createError, getRouterParam, type H3Event, setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { DICTIONARY_CACHE_SECONDS, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { grammarDirectory } from '~~/server/utils/grammarDirectory';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';

// One grammar lesson (task 57) by its Japanese name (`です`): its text and the real sentences the backend chose for it
// (one per structure row and usage example, plus scenes), already in the sentence page's shape. Every point it links
// to carries its own name, null when it has no lesson. Cached for a day like the kanji page; the choice only changes
// with a grammar import or tag.

interface Linked {
  slug: string;
}

interface BackendLesson {
  slug: string;
  previous: Linked | null;
  next: Linked | null;
  text: { synonyms?: Linked[]; related?: Linked[] } & Record<string, unknown>;
}

function name(event: H3Event): string | null {
  const value = getRouterParam(event, 'name', { decode: true });
  return value && [...value].length <= 32 && !/[/?#%&\s]/.test(value) ? value.normalize('NFC') : null;
}

const notFound = () => createError({ statusCode: 404, statusMessage: 'Grammar point not found' });

const handler = defineEventHandler(async (event) => {
  const wanted = name(event);
  if (!wanted) throw notFound();
  const config = useRuntimeConfig();
  try {
    const directory = await grammarDirectory();
    const point = directory.find((entry) => entry.name === wanted);
    if (!point) throw notFound();
    const nameOf = new Map(directory.map((entry) => [entry.slug, entry.name]));
    const named = <T extends Linked>(linked: T) => ({ ...linked, name: nameOf.get(linked.slug) ?? null });

    const lesson = await $fetch<BackendLesson>(internalBackendUrl(config, `/v1/grammar/${point.slug}`), {
      headers: buildInternalBackendHeaders(config),
      timeout: 8000,
    });
    setResponseHeader(event, 'cache-control', `public, max-age=${DICTIONARY_CACHE_SECONDS}`);
    return {
      ...lesson,
      name: point.name,
      previous: lesson.previous ? named(lesson.previous) : null,
      next: lesson.next ? named(lesson.next) : null,
      text: {
        ...lesson.text,
        synonyms: (lesson.text.synonyms ?? []).map(named),
        related: (lesson.text.related ?? []).map(named),
      },
    };
  } catch (error: unknown) {
    if ((error as { statusCode?: number })?.statusCode === 404) throw notFound();
    logger.warn({ name: wanted, err: error }, 'Grammar lesson lookup failed');
    throw dictionaryUnavailable(event, 'Grammar temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: import.meta.dev ? 1 : DICTIONARY_CACHE_SECONDS,
  getKey: (event) => stableCacheKey('grammar-lesson', name(event) ?? 'invalid'),
});
