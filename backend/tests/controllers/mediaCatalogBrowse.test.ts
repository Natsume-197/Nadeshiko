import { request } from '../helpers/http';
import { beforeEach, describe, expect, it } from 'vitest';
import { Cache } from '@lib/cache';
import { CategoryType, Media, MEDIA_INFO_CACHE } from '@app/models/Media';
import { SegmentStorage } from '@app/models/Segment';
import { createTestApp, setupTestSuite } from '../helpers/setup';

setupTestSuite();

const app = createTestApp();

beforeEach(() => {
  // The browse filters are cached per category; this file needs them read from its own titles.
  Cache.invalidate(MEDIA_INFO_CACHE);
});

async function saveTitle(slug: string, over: Partial<Media>) {
  return Media.create({
    nameJa: `${slug}-ja`,
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: ['Drama'],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    category: CategoryType.ANIME,
    version: '1.0',
    hashSalt: `salt-${slug}`,
    seasonName: 'WINTER',
    storageBasePath: `media/${slug}`,
    ...over,
  }).save();
}

/**
 * Three titles with the composite difficulty score and three older ones with only the average sentence difficulty,
 * one easy, one medium and one hard of each.
 */
async function seedCatalogue() {
  await saveTitle('gentle', {
    difficultyScore: 3,
    episodeCount: 12,
    characterCount: 1000,
    segmentCount: 100,
    tags: ['Iyashikei'],
    studio: 'Kyoto Animation',
    seasonYear: 2020,
  });
  await saveTitle('middle', {
    difficultyScore: 5.5,
    episodeCount: 24,
    characterCount: 5000,
    segmentCount: 300,
    tags: ['Mystery'],
    studio: 'Sunrise',
    seasonYear: 2024,
  });
  await saveTitle('tough', {
    difficultyScore: 7.5,
    episodeCount: 50,
    characterCount: 9000,
    segmentCount: 200,
    studio: 'Sunrise',
    seasonYear: 2022,
  });
  await saveTitle('legacy-easy', { avgDifficulty: 2500, episodeCount: 0, segmentCount: 50, seasonYear: 2018 });
  await saveTitle('legacy-medium', { avgDifficulty: 3050, episodeCount: 13, segmentCount: 60, seasonYear: 2016 });
  await saveTitle('legacy-hard', { avgDifficulty: 4000, episodeCount: 27, segmentCount: 70, seasonYear: 2014 });
}

const OURS = new Set(['gentle', 'middle', 'tough', 'legacy-easy', 'legacy-medium', 'legacy-hard']);

async function browse(params: string): Promise<string[]> {
  const res = await request(app).get(`/v1/media?take=40&${params}`);
  expect(res.status).toBe(200);
  return (res.body.media as Array<{ slug: string }>).map((media) => media.slug).filter((slug) => OURS.has(slug));
}

describe('GET /v1/media catalogue sorts', () => {
  it.each([
    ['RECENT', ['middle', 'tough', 'gentle', 'legacy-easy', 'legacy-medium', 'legacy-hard']],
    // Titles with the composite score come first; the older ones follow by average sentence difficulty.
    ['EASIEST', ['gentle', 'middle', 'tough', 'legacy-easy', 'legacy-medium', 'legacy-hard']],
    ['HARDEST', ['tough', 'middle', 'gentle', 'legacy-hard', 'legacy-medium', 'legacy-easy']],
    // Titles without a character count go last, by sentence count.
    ['SHORTEST', ['gentle', 'middle', 'tough', 'legacy-easy', 'legacy-medium', 'legacy-hard']],
    ['LONGEST', ['tough', 'middle', 'gentle', 'legacy-hard', 'legacy-medium', 'legacy-easy']],
    ['MOST_SENTENCES', ['middle', 'tough', 'gentle', 'legacy-hard', 'legacy-medium', 'legacy-easy']],
  ])('orders by %s', async (sort, expected) => {
    await seedCatalogue();

    expect(await browse(`sort=${sort}`)).toEqual(expected);
  });
});

describe('GET /v1/media catalogue filters', () => {
  it.each([
    ['difficulty=EASY', ['gentle', 'legacy-easy']],
    ['difficulty=MEDIUM', ['middle', 'legacy-medium']],
    ['difficulty=HARD', ['tough', 'legacy-hard']],
    // A title with no episode count yet is in no length bucket.
    ['length=SHORT', ['gentle']],
    ['length=MEDIUM', ['middle', 'legacy-medium']],
    ['length=LONG', ['tough', 'legacy-hard']],
    ['tag=Iyashikei', ['gentle']],
    ['studio=Sunrise', ['middle', 'tough']],
    ['studio=Sunrise&difficulty=HARD', ['tough']],
  ])('keeps only %s', async (filter, expected) => {
    await seedCatalogue();

    expect(await browse(`sort=EASIEST&${filter}`)).toEqual(expected);
  });

  it('lists the tags and studios there are to filter by', async () => {
    await seedCatalogue();

    const res = await request(app).get('/v1/media?sort=RECENT&take=1');

    expect(res.status).toBe(200);
    expect(res.body.filters.tags).toEqual(expect.arrayContaining(['Iyashikei', 'Mystery']));
    expect(res.body.filters.studios).toEqual(expect.arrayContaining(['Kyoto Animation', 'Sunrise']));
  });
});
