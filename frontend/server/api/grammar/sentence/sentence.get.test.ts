import { beforeEach, describe, expect, test, vi } from 'vitest';

const { fetchMock, searchableGrammarPoints } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  searchableGrammarPoints: vi.fn(),
}));
vi.mock('~~/server/utils/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('~~/server/utils/grammarDirectory', () => ({ searchableGrammarPoints }));
vi.mock('~~/server/utils/internalBackend', () => ({
  internalBackendUrl: (_config: unknown, path: string) => `http://backend${path}`,
  buildInternalBackendHeaders: () => ({ 'x-internal': 'yes' }),
}));

type FakeEvent = { publicId: string; headers: Record<string, string> };
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getRouterParam: (event: FakeEvent) => event.publicId,
  setResponseHeader: (event: FakeEvent, name: string, value: string | number) => {
    event.headers[name] = String(value);
  },
}));
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('$fetch', fetchMock);

const handler = (await import('./[publicId].get')).default as unknown as (event: FakeEvent) => Promise<unknown>;
const event = (publicId = 'abcdefghijkl'): FakeEvent => ({ publicId, headers: {} });

const teIru = { searchSlug: 'te-iru', level: 'N5', sentences: 1 };
const CATALOG = [
  { ...teIru, slug: 'te-iru-progressive', name: 'ている-進行', pattern: '〜ている ①', meaning: 'be doing' },
  { ...teIru, slug: 'te-iru-state', name: 'ている-状態', pattern: '〜ている ②', meaning: 'have done' },
  { slug: 'wo', searchSlug: 'wo', name: 'を', pattern: 'を', meaning: 'object marker', level: 'N5', sentences: 1 },
  { slug: 'dake', searchSlug: 'dake', name: 'だけ', pattern: '〜だけ', meaning: 'only', level: 'N5', sentences: 1 },
  {
    slug: 'dake-de-naku',
    searchSlug: 'dake-de-naku',
    name: 'だけでなく',
    pattern: '〜だけでなく',
    meaning: 'not only',
    level: 'N4',
    sentences: 1,
  },
];

beforeEach(() => {
  fetchMock.mockReset();
  searchableGrammarPoints.mockResolvedValue(CATALOG);
});

describe('sentence grammar route', () => {
  test('names the sentence’s points in order, each once with every place it is used', async () => {
    fetchMock.mockResolvedValue({
      matches: [
        { slug: 'wo', b: 1, e: 2 },
        { slug: 'te-iru', b: 2, e: 6 },
        { slug: 'not-in-the-catalog', b: 3, e: 4 },
        { slug: 'wo', b: 8, e: 9 },
      ],
    });
    const request = event();

    expect(await handler(request)).toEqual({
      points: [
        {
          slug: 'wo',
          name: 'を',
          pattern: 'を',
          meaning: 'object marker',
          level: 'N5',
          spans: [
            { b: 1, e: 2 },
            { b: 8, e: 9 },
          ],
        },
        // Its rule cannot tell ① from ②, so the reader is told both.
        {
          slug: 'te-iru',
          name: 'ている-進行',
          pattern: '〜ている',
          meaning: 'be doing; have done',
          level: 'N5',
          spans: [{ b: 2, e: 6 }],
        },
      ],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://backend/v1/media/segments/abcdefghijkl/grammar', {
      headers: { 'x-internal': 'yes' },
      timeout: 5000,
    });
    expect(request.headers['cache-control']).toBe('public, max-age=3600');
  });

  test('leaves out a point that is only a piece of a longer one, but not where it stands alone', async () => {
    const whole = { slug: 'dake-de-naku', b: 4, e: 9 };
    const inside = { slug: 'dake', b: 4, e: 6 };
    const alone = { slug: 'dake', b: 12, e: 14 };

    fetchMock.mockResolvedValueOnce({ matches: [inside, whole] });
    expect(await handler(event())).toMatchObject({ points: [{ slug: 'dake-de-naku' }] });

    fetchMock.mockResolvedValueOnce({ matches: [inside, whole, alone] });
    expect(await handler(event())).toMatchObject({
      points: [{ slug: 'dake-de-naku' }, { slug: 'dake', spans: [{ b: 12, e: 14 }] }],
    });
  });

  test('refuses a malformed id without asking the backend', async () => {
    await expect(handler(event('../../users'))).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('passes on a 404 and turns any other failure into a 503 that nothing caches', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 404 });
    await expect(handler(event())).rejects.toMatchObject({ statusCode: 404 });

    fetchMock.mockRejectedValueOnce(new Error('down'));
    const request = event();
    await expect(handler(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(request.headers['cache-control']).toBe('no-store');
  });
});
