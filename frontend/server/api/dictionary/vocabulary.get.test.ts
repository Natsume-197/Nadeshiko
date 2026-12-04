import { beforeEach, describe, expect, test, vi } from 'vitest';

const { fetchMock, logger } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('~~/server/utils/logger', () => ({ logger }));
vi.mock('~~/server/utils/internalBackend', () => ({
  internalBackendUrl: (_config: unknown, path: string) => `http://backend${path}`,
  buildInternalBackendHeaders: () => ({}),
}));

type FakeEvent = { query: Record<string, unknown>; headers: Record<string, string> };

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getQuery: (event: FakeEvent) => event.query,
  setResponseHeader: (event: FakeEvent, name: string, value: string | number) => {
    event.headers[name] = String(value);
  },
}));

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('$fetch', fetchMock);

interface Answer {
  level: string;
  query: string;
  levels: Array<{ level: string; count: number }>;
  total: number;
  page: number;
  pages: number;
  words: Array<{ headword: string; level?: string }>;
}
const handler = (await import('./vocabulary.get')).default as unknown as (event: FakeEvent) => Promise<Answer>;
const event = (query: Record<string, unknown>): FakeEvent => ({ query, headers: {} });

const word = (headword: string, reading: string | null, gloss: string) => ({
  id: `jmdict:${headword}`,
  headword,
  reading,
  furigana: null,
  gloss,
  frequency: null,
});
const LEVELS = [
  { level: 'n5', count: 2 },
  { level: 'n4', count: 1 },
];
const WORDS: Record<string, ReturnType<typeof word>[]> = {
  n5: [word('食べる', 'たべる', 'to eat'), word('学校', 'がっこう', 'school')],
  n4: [word('小学校', 'しょうがっこう', 'primary school')],
};

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((_url: string, options: { query: { level: string } }) =>
    Promise.resolve({ levels: LEVELS, words: WORDS[options.query.level] ?? [] }),
  );
});

describe('vocabulary route', () => {
  test('answers one page of a level with the level counts, cached a day', async () => {
    const request = event({ level: 'n4', locale: 'es' });

    const body = await handler(request);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://backend/v1/dictionary/vocabulary',
      expect.objectContaining({ query: { locale: 'es', level: 'n4' } }),
    );
    expect(body).toMatchObject({ level: 'n4', query: '', levels: LEVELS, total: 1, page: 1, pages: 1 });
    expect(body.words.map((w) => w.headword)).toEqual(['小学校']);
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('searches every level, tagging each word with its own, and caches it for an hour only', async () => {
    const request = event({ level: 'n4', q: 'gakkou' });

    const body = await handler(request);

    expect(body.words).toEqual([
      expect.objectContaining({ headword: '学校', level: 'n5' }),
      expect.objectContaining({ headword: '小学校', level: 'n4' }),
    ]);
    expect(body).toMatchObject({ query: 'gakkou', total: 2, pages: 1 });
    expect(request.headers['cache-control']).toBe('public, max-age=3600');
  });

  test('a failed backend is a 503 that nothing caches', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    const request = event({});

    await expect(handler(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(request.headers['cache-control']).toBe('no-store');
    expect(logger.warn).toHaveBeenCalled();
  });
});
