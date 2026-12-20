import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { CategoryType, Media, SegmentStorage } from '@app/models';
import {
  episodeFiguresKey,
  pendingEpisodeFigures,
  readEpisodeFigures,
  refreshAllEpisodeFigures,
  refreshEpisodeFigures,
} from '@app/services/media/episodeFigures';

const { episodeOverviews } = vi.hoisted(() => ({ episodeOverviews: vi.fn() }));
vi.mock('@app/services/media/episodePrep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/episodePrep')>()),
  episodeOverviews,
}));

setupTestSuite();

const OVERVIEW = {
  episode: 1,
  segments: 10,
  durationMs: 1_400_000,
  speechMs: 900_000,
  words: 120,
  uniqueWords: 80,
  charsPerMinute: 300,
  averageSegmentChars: 12.5,
  estimates: { k1000: 60, k3000: 75, k5000: 84, k10000: 90 },
  difficulty: 'medium',
  thumbnailUrl: null,
};

async function title(slug: string): Promise<Media> {
  return Media.create({
    nameJa: 'テスト',
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    studio: 'Studio',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    segmentCount: 0,
    version: '1',
    storageBasePath: `/${slug}`,
    hashSalt: 'salt',
  }).save();
}

beforeEach(() => {
  episodeOverviews.mockReset().mockResolvedValue([OVERVIEW]);
});

describe('stored episode figures', () => {
  it('stores what it builds, current against today’s frequency list', async () => {
    const media = await title('figures-store');

    expect(await readEpisodeFigures(TestDataSource, media.id)).toBeNull();
    await refreshEpisodeFigures(TestDataSource, media.id);

    expect(await readEpisodeFigures(TestDataSource, media.id)).toEqual({ episodes: [OVERVIEW], current: true });
  });

  it('replaces a title’s figures when built again', async () => {
    const media = await title('figures-replace');
    await refreshEpisodeFigures(TestDataSource, media.id);
    episodeOverviews.mockResolvedValue([{ ...OVERVIEW, segments: 11 }]);

    await refreshEpisodeFigures(TestDataSource, media.id);

    expect((await readEpisodeFigures(TestDataSource, media.id))?.episodes).toEqual([{ ...OVERVIEW, segments: 11 }]);
  });

  it('skips a title deleted while its figures were built', async () => {
    await expect(refreshEpisodeFigures(TestDataSource, 2_000_000_000)).resolves.toEqual([OVERVIEW]);
    expect(await readEpisodeFigures(TestDataSource, 2_000_000_000)).toBeNull();
  });

  it('lists titles with no figures or figures from another frequency list as pending', async () => {
    const fresh = await title('figures-fresh');
    const old = await title('figures-old');
    const missing = await title('figures-missing');
    await refreshEpisodeFigures(TestDataSource, fresh.id);
    await TestDataSource.query(
      `INSERT INTO "MediaEpisodeFigures" (media_id, episodes, figures_key) VALUES ($1, '[]'::jsonb, 'v0:old')`,
      [old.id],
    );

    const pending = await pendingEpisodeFigures(TestDataSource);

    expect(pending).toEqual(expect.arrayContaining([old.id, missing.id]));
    expect(pending).not.toContain(fresh.id);
    expect((await readEpisodeFigures(TestDataSource, old.id))?.current).toBe(false);
    expect(await episodeFiguresKey(TestDataSource)).toMatch(/^v\d+:[0-9a-f]{32}$/);
  });

  it('carries on past a title that fails, and counts it', async () => {
    const ok = await title('figures-pass-ok');
    const broken = await title('figures-pass-broken');
    episodeOverviews.mockImplementation(async (_ds: unknown, mediaId: number) => {
      if (mediaId === broken.id) throw new Error('es down');
      return [OVERVIEW];
    });

    const result = await refreshAllEpisodeFigures(TestDataSource, { onlyPending: true, pauseMs: 0 });

    expect(result.failed).toBe(1);
    expect(result.refreshed).toBeGreaterThanOrEqual(1);
    expect(await readEpisodeFigures(TestDataSource, ok.id)).not.toBeNull();
    expect(await readEpisodeFigures(TestDataSource, broken.id)).toBeNull();
  });
});
