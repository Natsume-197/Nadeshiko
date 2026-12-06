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

type FakeEvent = { query: Record<string, unknown>; params: Record<string, string>; headers: Record<string, string> };

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getQuery: (event: FakeEvent) => event.query,
  getRouterParam: (event: FakeEvent, name: string) => event.params[name],
  setResponseHeader: (event: FakeEvent, name: string, value: string | number) => {
    event.headers[name] = String(value);
  },
}));

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('$fetch', fetchMock);

type Handler = (event: FakeEvent) => Promise<unknown>;
const index = (await import('./index.get')).default as unknown as Handler;
const lesson = (await import('./[name].get')).default as unknown as Handler;
const searchable = (await import('./searchable.get')).default as unknown as Handler;
const event = (query: Record<string, unknown> = {}, params: Record<string, string> = {}): FakeEvent => ({
  query,
  params,
  headers: {},
});

const N5 = {
  level: 'N5',
  levels: [
    { level: 'N5', points: 2 },
    { level: 'N4', points: 0 },
  ],
  units: [
    {
      number: 1,
      title: 'Unit',
      points: [
        { slug: 'desu', pattern: 'です', meaning: 'to be', search: true, searchSlug: 'desu', sentences: 100 },
        { slug: 'kara-from', pattern: 'から', meaning: 'from', search: false, searchSlug: 'kara-from', sentences: 50 },
      ],
    },
  ],
};

const SEARCHABLE = {
  points: [
    { slug: 'desu', searchSlug: 'desu', pattern: 'です', meaning: 'to be', level: 'N5', sentences: 100 },
    { slug: 'zo', searchSlug: 'zo', pattern: '〜ぞ', meaning: 'strong emphasis', level: 'NON_JLPT', sentences: 42 },
  ],
};

/** The backend: level indexes at /v1/grammar, searchable list at /v1/grammar/searchable, lessons at /v1/grammar/<slug>. */
const backend = (lessonAnswer: () => unknown = () => ({ slug: 'desu', previous: null, next: null, text: {} })) =>
  fetchMock.mockImplementation(async (url: string) => {
    if (url === 'http://backend/v1/grammar') return N5;
    if (url === 'http://backend/v1/grammar/searchable') return SEARCHABLE;
    return lessonAnswer();
  });

beforeEach(() => {
  fetchMock.mockReset();
  backend();
});

describe('grammar index route', () => {
  test('asks the backend for the level, N5 by default, names each lesson and caches the answer a day', async () => {
    const request = event({ level: 'n4' });

    const answer = (await index(request)) as typeof N5;
    await index(event({ level: 'n9' }));

    expect(fetchMock.mock.calls.map(([, options]) => options.query.level)).toEqual(['N4', 'N5']);
    expect(answer.units[0]?.points.map((point) => (point as { name?: string }).name)).toEqual(['です', 'から-起点']);
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('a failed backend is a 503 that nothing caches', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    const request = event();

    await expect(index(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(request.headers['cache-control']).toBe('no-store');
  });
});

describe('grammar lesson route', () => {
  test('finds a lesson by its Japanese name and names the points it links to', async () => {
    backend(() => ({
      slug: 'desu',
      previous: null,
      next: { slug: 'kara-from', pattern: 'から' },
      text: { synonyms: [{ slug: 'da' }], related: [{ slug: 'kara-from' }] },
    }));
    const request = event({}, { name: 'です' });

    const answer = (await lesson(request)) as Record<string, any>;

    expect(fetchMock).toHaveBeenCalledWith('http://backend/v1/grammar/desu', expect.anything());
    expect(answer.name).toBe('です');
    expect(answer.next.name).toBe('から-起点');
    expect(answer.text.synonyms).toEqual([{ slug: 'da', name: null }]);
    expect(answer.text.related).toEqual([{ slug: 'kara-from', name: 'から-起点' }]);
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('answers 404 for a malformed name without asking the backend', async () => {
    await expect(lesson(event({}, { name: 'で/す' }))).rejects.toMatchObject({ statusCode: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('answers 404 for a name no lesson has, the romaji slug included', async () => {
    await expect(lesson(event({}, { name: 'desu' }))).rejects.toMatchObject({ statusCode: 404 });
    expect(fetchMock).not.toHaveBeenCalledWith('http://backend/v1/grammar/desu', expect.anything());
  });

  test('passes on a 404 from the backend and turns other failures into a 503', async () => {
    backend(() => Promise.reject({ statusCode: 404 }));
    await expect(lesson(event({}, { name: 'です' }))).rejects.toMatchObject({ statusCode: 404 });

    backend(() => Promise.reject(new Error('down')));
    await expect(lesson(event({}, { name: 'です' }))).rejects.toMatchObject({ statusCode: 503 });
  });
});

describe('searchable grammar route', () => {
  test('returns the points a search can filter by across active levels (including NON_JLPT) and caches the answer a day', async () => {
    const request = event();

    const answer = (await searchable(request)) as {
      points: Array<{ slug: string; searchSlug: string; level: string }>;
    };

    expect(answer.points).toEqual([
      expect.objectContaining({ slug: 'desu', searchSlug: 'desu', name: 'です', level: 'N5' }),
      expect.objectContaining({ slug: 'zo', searchSlug: 'zo', name: 'ぞ', level: 'NON_JLPT' }),
    ]);
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('keeps a lesson that cannot search on its own but searches as another point, by that point', async () => {
    fetchMock.mockImplementation(async () => ({
      points: [
        { slug: 'desu', searchSlug: 'desu', pattern: 'です', meaning: 'to be', level: 'N5', sentences: 100 },
        {
          slug: 'te-iru-progressive',
          searchSlug: 'te-iru',
          pattern: '〜ている',
          meaning: 'be doing',
          level: 'N5',
          sentences: 500,
        },
      ],
    }));

    const answer = (await searchable(event())) as { points: Array<{ slug: string; searchSlug: string }> };

    expect(answer.points.map((point) => [point.slug, point.searchSlug])).toEqual([
      ['desu', 'desu'],
      ['te-iru-progressive', 'te-iru'],
    ]);
  });
});
