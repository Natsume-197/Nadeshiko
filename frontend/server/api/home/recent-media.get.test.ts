import { describe, test, expect, vi, beforeEach } from 'vitest';

const listMedia = vi.fn();

vi.mock('~~/server/utils/sdk', () => ({
  useServerSdk: () => ({ listMedia }),
}));

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', (fn: unknown) => fn);

const { default: handler } = await import('./recent-media.get');

describe('GET /api/home/recent-media', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('returns the overall feed alongside per-category slices', async () => {
    listMedia.mockImplementation(async ({ category }: { take: number; category?: string }) => ({
      media: [{ publicId: category ? `${category}-1` : 'all-1', category: category ?? 'ANIME' }],
      pagination: { hasMore: false, cursor: null },
      stats: { totalMedia: 100, totalSegments: 5000, totalEpisodes: 400 },
    }));

    const result = await (handler as (event: unknown) => Promise<Record<string, unknown>>)({});

    expect(listMedia).toHaveBeenCalledWith({ take: 10 });
    expect(listMedia).toHaveBeenCalledWith({ take: 10, category: 'ANIME' });
    expect(listMedia).toHaveBeenCalledWith({ take: 10, category: 'JDRAMA' });
    expect(listMedia).toHaveBeenCalledWith({ take: 10, category: 'YOUTUBE' });
    expect(listMedia).toHaveBeenCalledWith({ take: 10, category: 'AUDIOBOOK' });

    expect(result.media).toEqual([{ publicId: 'all-1', category: 'ANIME' }]);
    expect(result.stats).toEqual({ totalMedia: 100, totalSegments: 5000, totalEpisodes: 400 });
    expect(result.byCategory).toEqual({
      ANIME: [{ publicId: 'ANIME-1', category: 'ANIME' }],
      JDRAMA: [{ publicId: 'JDRAMA-1', category: 'JDRAMA' }],
      YOUTUBE: [{ publicId: 'YOUTUBE-1', category: 'YOUTUBE' }],
      AUDIOBOOK: [{ publicId: 'AUDIOBOOK-1', category: 'AUDIOBOOK' }],
    });
  });
});
