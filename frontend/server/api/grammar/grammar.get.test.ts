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
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('$fetch', fetchMock);

type Handler = (event: FakeEvent) => Promise<unknown>;
const index = (await import('./index.get')).default as unknown as Handler;
const lesson = (await import('./[slug].get')).default as unknown as Handler;
const event = (query: Record<string, unknown> = {}, params: Record<string, string> = {}): FakeEvent => ({
  query,
  params,
  headers: {},
});

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true });
});

describe('grammar index route', () => {
  test('asks the backend for the level, N5 by default, and caches the answer a day', async () => {
    const request = event({ level: 'n4' });

    expect(await index(request)).toEqual({ ok: true });
    await index(event({ level: 'n9' }));

    expect(fetchMock.mock.calls.map(([, options]) => options.query.level)).toEqual(['N4', 'N5']);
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
  test('fetches a lesson by its slug', async () => {
    const request = event({}, { slug: 'te-mo-ii' });

    expect(await lesson(request)).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith('http://backend/v1/grammar/te-mo-ii', expect.anything());
    expect(request.headers['cache-control']).toBe('public, max-age=86400');
  });

  test('answers 404 for a malformed slug without asking the backend', async () => {
    await expect(lesson(event({}, { slug: 'Te Mo' }))).rejects.toMatchObject({ statusCode: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('passes on a 404 from the backend and turns other failures into a 503', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 404 });
    await expect(lesson(event({}, { slug: 'nope' }))).rejects.toMatchObject({ statusCode: 404 });

    fetchMock.mockRejectedValueOnce(new Error('down'));
    await expect(lesson(event({}, { slug: 'desu' }))).rejects.toMatchObject({ statusCode: 503 });
  });
});
