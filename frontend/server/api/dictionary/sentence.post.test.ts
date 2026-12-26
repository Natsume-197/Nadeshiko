import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

vi.mock('~~/server/utils/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('~~/server/utils/internalBackend', () => ({
  buildInternalBackendHeaders: () => ({ 'x-internal-proxy-auth': 'secret' }),
  internalBackendUrl: (_config: unknown, path: string) => `http://backend${path}`,
}));
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  readBody: (event: { body: unknown }) => event.body,
  getRequestHeader: (event: { request: Record<string, string> }, key: string) => event.request[key],
  setResponseHeader: (event: { headers: Record<string, unknown> }, key: string, value: unknown) => {
    event.headers[key] = value;
  },
}));
const fetcher = vi.fn();
vi.stubGlobal('$fetch', fetcher);
vi.stubGlobal('useRuntimeConfig', () => ({}));
import { logger } from '~~/server/utils/logger';
import handler from './sentence.post';

const headers: Record<string, unknown> = {};
const run = (body: unknown, request: Record<string, string> = {}) =>
  handler({
    headers,
    body,
    request: { 'content-type': 'application/json', 'content-length': '60', ...request },
  } as unknown as H3Event);

beforeEach(() => {
  vi.clearAllMocks();
  fetcher.mockReset().mockResolvedValue({ tokens: [{ s: '傘' }] });
});

describe('the words of a sentence', () => {
  it('asks the backend as our own server and keeps no copy of the text', async () => {
    await expect(run({ sentence: '傘を忘れた。' })).resolves.toEqual({ tokens: [{ s: '傘' }] });
    expect(fetcher).toHaveBeenCalledWith(
      'http://backend/v1/dictionary/parse',
      expect.objectContaining({
        method: 'POST',
        body: { sentence: '傘を忘れた。' },
        headers: { 'x-internal-proxy-auth': 'secret' },
      }),
    );
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it.each([
    [{ sentence: ' ' }, {}],
    [{ sentence: 'あ'.repeat(501) }, {}],
    [{ sentence: '傘', other: 1 }, {}],
    [{ sentence: '傘' }, { 'content-length': '999999' }],
    [{ sentence: '傘' }, { 'content-type': 'text/plain' }],
  ])('refuses %j with %j', async (body, request) => {
    await expect(run(body, request as Record<string, string>)).rejects.toMatchObject({ statusCode: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('says that the dictionary is down, without writing the text in the log', async () => {
    fetcher.mockRejectedValue(new Error('request failed: 傘を忘れた。'));
    await expect(run({ sentence: '傘を忘れた。' })).rejects.toMatchObject({ statusCode: 503 });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('傘');
  });
});
