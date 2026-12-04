import { beforeEach, describe, expect, test, vi } from 'vitest';

const { fetchKanjiIndexList, logger } = vi.hoisted(() => ({
  fetchKanjiIndexList: vi.fn(),
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('~~/server/utils/logger', () => ({ logger }));
vi.mock('~~/server/utils/kanjiIndexList', () => ({ fetchKanjiIndexList }));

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

interface Answer {
  by: string;
  level: string;
  query: string;
  groups: Array<{ id: string; count: number }>;
  kanji: Array<Record<string, unknown>>;
}
const handler = (await import('./kanji-index.get')).default as unknown as (event: FakeEvent) => Promise<Answer>;
const event = (query: Record<string, unknown>): FakeEvent => ({ query, headers: {} });

const kanji = (character: string, jlpt: number, readings: string[], meanings: string[]) => ({
  character,
  grade: 1,
  jlpt,
  kanken: null,
  strokeCount: 4,
  frequency: null,
  reading: readings[0] ?? null,
  meaning: meanings[0] ?? null,
  readings,
  meanings,
});
const LIST = [
  kanji('水', 5, ['スイ', 'みず'], ['water']),
  kanji('食', 5, ['ショク', 'た.べる'], ['eat', 'food']),
  kanji('湖', 3, ['コ', 'みずうみ'], ['lake']),
];

beforeEach(() => {
  fetchKanjiIndexList.mockReset();
  fetchKanjiIndexList.mockResolvedValue(LIST);
});

describe('kanji index route', () => {
  test('answers one group with every group size, without the search-only fields', async () => {
    const request = event({ by: 'jlpt', level: 'n3' });

    const body = await handler(request);

    expect(body).toMatchObject({ by: 'jlpt', level: 'n3', query: '' });
    expect(body.groups).toEqual([
      { id: 'n5', count: 2 },
      { id: 'n3', count: 1 },
    ]);
    expect(body.kanji).toEqual([expect.objectContaining({ character: '湖', reading: 'コ', meaning: 'lake' })]);
    expect(body.kanji[0]).not.toHaveProperty('readings');
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('searches every kanji by any reading, whatever the group', async () => {
    const request = event({ by: 'jlpt', level: 'n3', q: 'taberu' });

    const body = await handler(request);

    expect(body.kanji.map((k) => k.character)).toEqual(['食']);
    expect(body.kanji[0]).not.toHaveProperty('meanings');
    expect(request.headers['cache-control']).toBe('public, max-age=3600');
  });

  test('puts the closest match first', async () => {
    const body = await handler(event({ q: 'みず' }));

    expect(body.kanji.map((k) => k.character)).toEqual(['水', '湖']);
  });

  test('a failed backend is a 503 that nothing caches', async () => {
    fetchKanjiIndexList.mockRejectedValue(new Error('down'));
    const request = event({});

    await expect(handler(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(request.headers['cache-control']).toBe('no-store');
  });
});
