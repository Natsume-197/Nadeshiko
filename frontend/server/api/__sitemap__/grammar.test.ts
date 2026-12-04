import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('defineSitemapEventHandler', (fn: unknown) => fn);
vi.stubGlobal('getQuery', (event: { query: Record<string, string> }) => event.query);

const INDEXES: Record<string, unknown> = {
  N5: {
    levels: [
      { level: 'N5', points: 2 },
      { level: 'N4', points: 1 },
      { level: 'N3', points: 0 },
    ],
    units: [{ points: [{ slug: 'desu' }, { slug: 'da' }] }],
  },
  N4: { levels: [], units: [{ points: [{ slug: 'te-aru' }] }] },
};
const fetch = vi.fn(async (_path: string, { query }: { query: { level: string } }) => INDEXES[query.level]);
vi.stubGlobal('$fetch', fetch);

const handler = (await import('./grammar')).default as (event: {
  query: Record<string, string>;
}) => Promise<Array<{ loc: string }>>;

describe('the grammar sitemap', () => {
  it('lists the other levels with lessons and every lesson, in the requested language', async () => {
    const urls = await handler({ query: { locale: 'es' } });

    expect(urls.map((url) => url.loc)).toEqual([
      '/es/grammar/desu',
      '/es/grammar/da',
      '/es/grammar?level=n4',
      '/es/grammar/te-aru',
    ]);
    // N5 is read once; empty levels are never asked for.
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
