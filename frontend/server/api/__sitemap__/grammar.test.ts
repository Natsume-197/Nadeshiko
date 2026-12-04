import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('defineSitemapEventHandler', (fn: unknown) => fn);
vi.stubGlobal('getQuery', (event: { query: Record<string, string> }) => event.query);

vi.mock('~~/server/utils/grammarDirectory', () => ({
  grammarDirectory: async () => [
    { slug: 'desu', name: 'です', level: 'N5' },
    { slug: 'kara-from', name: 'から-起点', level: 'N5' },
    { slug: 'te-aru', name: 'てある', level: 'N4' },
  ],
}));

const handler = (await import('./grammar')).default as (event: {
  query: Record<string, string>;
}) => Promise<Array<{ loc: string }>>;

describe('the grammar sitemap', () => {
  it('lists the other levels and, in English, every lesson by its Japanese name', async () => {
    const urls = await handler({ query: { locale: 'en' } });

    expect(urls.map((url) => url.loc)).toEqual([
      '/en/grammar/です',
      '/en/grammar/から-起点',
      '/en/grammar/n4',
      '/en/grammar/てある',
    ]);
  });

  it('lists only the levels in the other languages, as the lessons are English for now', async () => {
    const urls = await handler({ query: { locale: 'es' } });

    expect(urls.map((url) => url.loc)).toEqual(['/es/grammar/n4']);
  });
});
