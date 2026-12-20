import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@config/log';
import { CategoryType, Media } from '@app/models/Media';
import { ExternalSourceType, MediaExternalId } from '@app/models/MediaExternalId';
import { SegmentStorage } from '@app/models/Segment';
import { fillMissingTags, hasMissingTags } from '@app/services/media/tags';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

setupTestSuite();

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  vi.unstubAllGlobals();
  while (spies.length > 0) spies.pop()?.mockRestore();
});

async function saveTitle(
  slug: string,
  link: { source: ExternalSourceType; externalId: string },
  over: Partial<Media> = {},
): Promise<Media> {
  const media = await Media.save({
    nameJa: `${slug}-ja`,
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: ['Drama'],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    category: link.source === ExternalSourceType.ASIN ? CategoryType.AUDIOBOOK : CategoryType.ANIME,
    version: '1.0',
    hashSalt: `salt-${slug}`,
    seasonName: 'WINTER',
    seasonYear: 2024,
    storageBasePath: `media/${slug}`,
    ...over,
  });
  await MediaExternalId.save({ mediaId: media.id, ...link });
  return media;
}

async function reload(media: Media) {
  return Media.findOneOrFail({ where: { id: media.id } });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** AniList knows 101 and 102, not 103. Audnexus has the first book in its US region only, and is down for the other. */
function stubCatalogues() {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === 'https://graphql.anilist.co') {
      return json({
        data: {
          Page: {
            media: [
              {
                id: 101,
                averageScore: 82,
                popularity: 51000,
                tags: [
                  { name: 'Iyashikei', rank: 90 },
                  { name: 'Twist Ending', rank: 95, isMediaSpoiler: true },
                  { name: 'Hidden Identity', rank: 85, isGeneralSpoiler: true },
                  { name: 'Barely Relevant', rank: 40 },
                  { name: 'Found Family', rank: 70 },
                ],
              },
              { id: 102, averageScore: 70, popularity: null, tags: [] },
              { id: 999, averageScore: null, popularity: null, tags: [] },
              { averageScore: 60 },
            ],
          },
        },
      });
    }
    if (url.includes('/books/B0FOUND01')) {
      return url.endsWith('region=jp')
        ? json({ genres: [] })
        : json({ genres: [{ name: 'Fantasy' }, { name: ' Fantasy ' }, { name: 'Adventure' }, { name: null }] });
    }
    if (url.includes('/books/B0DOWN001')) {
      if (url.endsWith('region=jp')) throw new Error('connect ETIMEDOUT');
      return json({ message: 'server error' }, 500);
    }
    throw new Error(`unexpected request to ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('hasMissingTags', () => {
  it('is false when every linked title already has tags and AniList figures', async () => {
    await saveTitle(
      'complete-title',
      { source: ExternalSourceType.ANILIST, externalId: '104' },
      { tags: ['Music'], anilistScore: 80 },
    );
    const book = { source: ExternalSourceType.ASIN, externalId: 'B0COMPLETE' };
    await saveTitle('complete-book', book, { tags: ['Fantasy'] });

    expect(await hasMissingTags(TestDataSource)).toBe(false);
  });

  it('is true for an AniList title missing its score, even with tags', async () => {
    await saveTitle('scoreless', { source: ExternalSourceType.ANILIST, externalId: '102' }, { tags: ['Music'] });

    expect(await hasMissingTags(TestDataSource)).toBe(true);
  });

  it('is true for a book without tags', async () => {
    await saveTitle('untagged-book', { source: ExternalSourceType.ASIN, externalId: 'B0FOUND01' });

    expect(await hasMissingTags(TestDataSource)).toBe(true);
  });
});

describe('fillMissingTags', () => {
  it('does nothing and calls nobody when no title is missing anything', async () => {
    const fetchMock = stubCatalogues();

    expect(await fillMissingTags(TestDataSource)).toEqual({ checked: 0, filled: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fills spoiler-free AniList tags and figures, and Audnexus genres for books', async () => {
    spies.push(vi.spyOn(logger, 'warn').mockImplementation(() => undefined));
    const fetchMock = stubCatalogues();
    const anime = await saveTitle('quiet-anime', { source: ExternalSourceType.ANILIST, externalId: '101' });
    const scoreless = await saveTitle('scoreless', { source: ExternalSourceType.ANILIST, externalId: '102' }, {
      tags: ['Music'],
    });
    const unknown = await saveTitle('unknown-anime', { source: ExternalSourceType.ANILIST, externalId: '103' });
    const malformed = await saveTitle('malformed-id', { source: ExternalSourceType.ANILIST, externalId: 'abc' });
    const book = await saveTitle('found-book', { source: ExternalSourceType.ASIN, externalId: 'B0FOUND01' });
    const offline = await saveTitle('offline-book', { source: ExternalSourceType.ASIN, externalId: 'B0DOWN001' });

    const result = await fillMissingTags(TestDataSource);

    expect(result).toEqual({ checked: 6, filled: 3 });

    const anilistCall = fetchMock.mock.calls.find(([url]) => url === 'https://graphql.anilist.co');
    expect(JSON.parse(String(anilistCall![1]!.body)).variables.ids).toEqual([101, 102, 103]);

    expect(await reload(anime)).toMatchObject({
      tags: ['Iyashikei', 'Found Family'],
      anilistScore: 82,
      anilistPopularity: 51000,
    });
    // No new tags from AniList: the ones it had stay, and the missing score is filled.
    expect(await reload(scoreless)).toMatchObject({ tags: ['Music'], anilistScore: 70, anilistPopularity: null });
    expect(await reload(unknown)).toMatchObject({ tags: [], anilistScore: null });
    expect(await reload(malformed)).toMatchObject({ tags: [], anilistScore: null });
    expect(await reload(book)).toMatchObject({ tags: ['Fantasy', 'Adventure'] });
    expect(await reload(offline)).toMatchObject({ tags: [] });
  });

  it('reports what it found on a dry run without writing it', async () => {
    stubCatalogues();
    const anime = await saveTitle('quiet-anime', { source: ExternalSourceType.ANILIST, externalId: '101' });

    expect(await fillMissingTags(TestDataSource, { dryRun: true })).toEqual({ checked: 1, filled: 1 });
    expect(await reload(anime)).toMatchObject({ tags: [], anilistScore: null });
  });

  it('leaves titles untouched when AniList is unreachable', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    spies.push(warn);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('getaddrinfo ENOTFOUND graphql.anilist.co');
      }),
    );
    const anime = await saveTitle('quiet-anime', { source: ExternalSourceType.ANILIST, externalId: '101' });

    expect(await fillMissingTags(TestDataSource)).toEqual({ checked: 1, filled: 0 });
    expect(await reload(anime)).toMatchObject({ tags: [], anilistScore: null });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://graphql.anilist.co' }),
      'Tag lookup failed',
    );
  });
});
