import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { CategoryType, Media } from '@app/models/Media';
import { SegmentStorage } from '@app/models/Segment';
import { getSimilarMedia } from '@app/services/media/similarity/query';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

const embedBatch = vi.hoisted(() => vi.fn());
vi.mock('@app/services/media/similarity/embedder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/similarity/embedder')>()),
  embedBatch,
}));

setupTestSuite();

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  embedBatch.mockReset();
  while (spies.length > 0) spies.pop()?.mockRestore();
});

async function saveTitle(slug: string, over: Partial<Media>) {
  return Media.create({
    nameJa: `${slug}-ja`,
    nameRomaji: `${slug} romaji`,
    nameEn: `${slug} en`,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    category: CategoryType.ANIME,
    version: '1.0',
    hashSalt: `salt-${slug}`,
    seasonName: 'WINTER',
    seasonYear: 2024,
    storageBasePath: `media/${slug}`,
    segmentCount: 10,
    episodeCount: 12,
    ...over,
  }).save();
}

async function seedTitles() {
  await TestDataSource.query('UPDATE "Media" SET num_segments = 0');
  const letters = await saveTitle('letters-apart', { genres: ['Drama', 'Music'], studio: 'Kyoto Animation' });
  const strings = await saveTitle('sound-of-strings', { genres: ['Drama', 'Music'], studio: 'Kyoto Animation' });
  const robots = await saveTitle('steel-giants', { genres: ['Action'], studio: 'Sunrise' });
  const unfinished = await saveTitle('not-yet-segmented', { genres: ['Drama'], segmentCount: 0 });
  return { letters, strings, robots, unfinished };
}

async function storePair(seed: number, candidate: number, score: number, reason: string, rank: number) {
  await TestDataSource.query(
    `INSERT INTO "MediaSimilarity" (seed_media_id, candidate_media_id, score, reason, rank)
     VALUES ($1, $2, $3, $4, $5)`,
    [seed, candidate, score, reason, rank],
  );
}

describe('getSimilarMedia', () => {
  it('answers from the catalogue right away when nothing has been computed yet', async () => {
    await TestDataSource.query('DELETE FROM "MediaSimilarity"');
    const { letters, strings } = await seedTitles();

    const items = await getSimilarMedia(TestDataSource, letters.id);

    expect(items.map((item) => [item.slug, item.reason])).toEqual([[strings.slug, 'same_studio']]);
    expect(items[0]!.score).toBeGreaterThan(0);
  });

  it('never loads the embedding model while answering a request', async () => {
    await TestDataSource.query('DELETE FROM "MediaSimilarity"');
    const { letters, strings } = await seedTitles();

    await getSimilarMedia(TestDataSource, letters.id);
    await getSimilarMedia(TestDataSource, strings.id);

    // Loading it beside the web server ran staging out of memory; only data:sync builds the stored pairs.
    expect(embedBatch).not.toHaveBeenCalled();
    const stored = await TestDataSource.query<Array<{ count: number }>>(
      'SELECT COUNT(*)::int AS count FROM "MediaSimilarity"',
    );
    expect(stored).toEqual([{ count: 0 }]);
  });

  it('returns the stored neighbours in rank order with what the card needs', async () => {
    const { letters, strings, robots } = await seedTitles();
    await storePair(letters.id, robots.id, 0.3, 'shared_genres', 2);
    await storePair(letters.id, strings.id, 0.8, 'similar_content', 1);

    const items = await getSimilarMedia(TestDataSource, letters.id);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      publicId: strings.publicId,
      slug: strings.slug,
      nameEn: strings.nameEn,
      nameRomaji: strings.nameRomaji,
      nameJa: strings.nameJa,
      category: CategoryType.ANIME,
      airingFormat: 'TV',
      seasonYear: 2024,
      segmentCount: 10,
      episodeCount: 12,
      studio: 'Kyoto Animation',
      genres: ['Drama', 'Music'],
      coverUrl: expect.any(String),
      reason: 'similar_content',
    });
    expect(items[0]!.score).toBeCloseTo(0.8, 5);
    expect(items[1]).toMatchObject({ publicId: robots.publicId, reason: 'shared_genres' });
  });

  it('keeps the limit between 1 and 24', async () => {
    const { letters, strings, robots } = await seedTitles();
    await storePair(letters.id, strings.id, 0.8, 'similar_content', 1);
    await storePair(letters.id, robots.id, 0.3, 'shared_genres', 2);

    expect(await getSimilarMedia(TestDataSource, letters.id, 1)).toHaveLength(1);
    expect(await getSimilarMedia(TestDataSource, letters.id, 0)).toHaveLength(1);
    expect(await getSimilarMedia(TestDataSource, letters.id, 500)).toHaveLength(2);
  });

  it('skips stored neighbours that no longer have sentences', async () => {
    const { letters, strings, unfinished } = await seedTitles();
    await storePair(letters.id, unfinished.id, 0.9, 'similar_content', 1);
    await storePair(letters.id, strings.id, 0.8, 'similar_content', 2);

    const items = await getSimilarMedia(TestDataSource, letters.id);

    expect(items.map((item) => item.publicId)).toEqual([strings.publicId]);
  });

  it('computes in memory for a title the last rebuild did not cover', async () => {
    const { letters, strings, robots } = await seedTitles();
    await storePair(letters.id, strings.id, 0.8, 'similar_content', 1);

    expect(await getSimilarMedia(TestDataSource, strings.id)).toEqual([
      expect.objectContaining({ publicId: letters.publicId, reason: 'same_studio' }),
    ]);
    // Nothing in the catalogue shares a genre or studio with the mecha title.
    expect(await getSimilarMedia(TestDataSource, robots.id)).toEqual([]);
  });

  it('returns nothing for a title that has no sentences', async () => {
    const { letters, unfinished } = await seedTitles();
    await storePair(letters.id, unfinished.id, 0.9, 'similar_content', 1);

    expect(await getSimilarMedia(TestDataSource, unfinished.id)).toEqual([]);
  });

  it('serves the in-memory ranking when the similarity table cannot be read', async () => {
    const { letters, strings } = await seedTitles();
    spies.push(vi.spyOn(logger, 'warn').mockImplementation(() => undefined));
    const ds = {
      query: (sql: string, params?: unknown[]) =>
        sql.includes('FROM "MediaSimilarity" s')
          ? Promise.reject(new Error('relation "MediaSimilarity" does not exist'))
          : TestDataSource.query(sql, params),
    } as unknown as DataSource;

    const items = await getSimilarMedia(ds, letters.id);

    expect(items).toEqual([expect.objectContaining({ publicId: strings.publicId, reason: 'same_studio' })]);
  });
});
