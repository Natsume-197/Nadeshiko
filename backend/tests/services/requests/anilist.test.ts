import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExternalSourceType } from '@app/models/MediaExternalId';
import {
  clearAnimeCrossIdCache,
  getAniListMediaMetadata,
  getAniListMediaMetadataByMalId,
  resolveAnimeCrossIds,
} from '@app/services/requests/anilist';

afterEach(() => {
  vi.restoreAllMocks();
  clearAnimeCrossIdCache();
});

describe('getAniListMediaMetadata', () => {
  it('loads a canonical title and cover for an AniList anime URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            Media: {
              id: 1,
              idMal: 1,
              title: { english: 'Cowboy Bebop', romaji: 'Cowboy Bebop' },
              coverImage: {
                extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg',
              },
              siteUrl: 'https://anilist.co/anime/1',
            },
          },
        }),
        { status: 200 },
      ),
    );

    await expect(getAniListMediaMetadata('https://anilist.co/anime/1/Cowboy-Bebop')).resolves.toEqual({
      anilistId: '1',
      malId: '1',
      title: 'Cowboy Bebop',
      coverUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg',
      siteUrl: 'https://anilist.co/anime/1',
      totalEpisodes: null,
      finished: false,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).variables).toEqual({ value: 1 });
  });

  it('does not contact AniList for other URLs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(getAniListMediaMetadata('https://myanimelist.net/anime/1')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails open when the metadata request is unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await expect(getAniListMediaMetadata('https://anilist.co/anime/1')).resolves.toBeNull();
  });

  it('looks up a MyAnimeList id through AniList idMal', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            Media: {
              id: 154587,
              idMal: 52991,
              title: { english: null, romaji: 'Sousou no Frieren' },
              coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587.jpg' },
              siteUrl: 'https://anilist.co/anime/154587',
            },
          },
        }),
        { status: 200 },
      ),
    );

    await expect(getAniListMediaMetadataByMalId('52991')).resolves.toMatchObject({
      anilistId: '154587',
      malId: '52991',
      title: 'Sousou no Frieren',
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.query).toContain('Media(idMal: $value');
    expect(body.variables).toEqual({ value: 52991 });
    await expect(getAniListMediaMetadataByMalId('abc')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('resolveAnimeCrossIds', () => {
  it('maps MAL ids to AniList ids in a batch and caches both directions', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            Page: {
              media: [
                { id: 195515, idMal: 61211 },
                { id: 21234, idMal: 31043 },
              ],
            },
          },
        }),
        { status: 200 },
      ),
    );

    const malToAniList = await resolveAnimeCrossIds(ExternalSourceType.MAL, ['61211', '31043', '999999', 'not-a-num']);
    expect(malToAniList).toEqual(
      new Map([
        ['61211', '195515'],
        ['31043', '21234'],
      ]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Reverse lookup and negative-cached missing id both hit the in-memory cache with zero extra fetches.
    const anilistToMal = await resolveAnimeCrossIds(ExternalSourceType.ANILIST, ['195515', '21234']);
    expect(anilistToMal).toEqual(
      new Map([
        ['195515', '61211'],
        ['21234', '31043'],
      ]),
    );
    expect(await resolveAnimeCrossIds(ExternalSourceType.MAL, ['999999'])).toEqual(new Map());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails open on network error without poisoning the cache', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { Page: { media: [{ id: 195515, idMal: 61211 }] } } }), { status: 200 }),
      );

    expect(await resolveAnimeCrossIds(ExternalSourceType.MAL, ['61211'])).toEqual(new Map());
    expect(await resolveAnimeCrossIds(ExternalSourceType.MAL, ['61211'])).toEqual(new Map([['61211', '195515']]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
