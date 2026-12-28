import { describe, expect, it, vi, beforeEach } from 'vitest';

const { enforceIpRateLimit } = vi.hoisted(() => ({ enforceIpRateLimit: vi.fn() }));
vi.mock('~~/server/utils/v1ProxyPolicy', () => ({
  enforceIpRateLimit,
  dictionaryLookupLimit: { route: 'api.dictionary' },
}));
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getRequestURL: (event: { url: URL }) => event.url,
}));
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);

const handler = (await import('./10-rate-limit-dictionary')).default as (event: {
  url: URL;
  node?: { req?: { headers?: Record<string, string>; socket?: { remoteAddress?: string } } };
}) => Promise<void>;
const visit = (path: string, remoteAddress: string | null = '172.18.0.1') =>
  handler({
    url: new URL(`https://nadeshiko.co${path}`),
    node: { req: { headers: {}, socket: remoteAddress ? { remoteAddress } : {} } },
  });

beforeEach(() => enforceIpRateLimit.mockReset());

describe('the dictionary lookup rate limit', () => {
  it('counts word-card lookups', async () => {
    await visit('/api/dictionary/words/candidates/%E5%85%84?locale=en&junk=1');
    expect(enforceIpRateLimit).toHaveBeenCalledWith(expect.anything(), { route: 'api.dictionary' });
  });

  it('counts the kanji view lookups too', async () => {
    await visit('/api/dictionary/kanji/%E6%9C%AC?locale=en');
    expect(enforceIpRateLimit).toHaveBeenCalledWith(expect.anything(), { route: 'api.dictionary' });
  });

  it('counts the lookups of a sentence’s grammar, and not the cached grammar catalog', async () => {
    await visit('/api/grammar/searchable');
    expect(enforceIpRateLimit).not.toHaveBeenCalled();
    await visit('/api/grammar/sentence/abcdefghijkl');
    expect(enforceIpRateLimit).toHaveBeenCalledWith(expect.anything(), { route: 'api.dictionary' });
  });

  it('skips internal SSR sub-requests without a peer socket or client IP header', async () => {
    await visit('/api/dictionary/kanji/%E6%9C%AC?locale=en&related=all', null);
    expect(enforceIpRateLimit).not.toHaveBeenCalled();
  });

  it.each(['/api/announcement', '/en/search/neko', '/api/dictionary'])('leaves %s alone', async (path) => {
    await visit(path);
    expect(enforceIpRateLimit).not.toHaveBeenCalled();
  });
});
