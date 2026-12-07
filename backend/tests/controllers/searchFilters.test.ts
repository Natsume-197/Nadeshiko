import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Media } from '@app/models';
import { AppDataSource } from '@config/database';
import {
  isGrammarAccessLimited,
  resolveGrammarFilterSlugs,
  resolveMediaFilterIds,
  resolvePreferredMediaIds,
} from '@app/controllers/searchFilters';
import { s_SearchFilters } from 'generated/schemas';
import type { Request } from 'express';
import type { t_SearchFilters } from 'generated/models';

type MediaInfoMap = Awaited<ReturnType<typeof Media.getMediaInfoMap>>;

function mockMediaInfoMap(entries: Array<[number, { publicId: string; anilist?: string }]>): void {
  const results = new Map(
    entries.map(([id, info]) => [id, { publicId: info.publicId, externalIds: { anilist: info.anilist ?? null } }]),
  );
  vi.spyOn(Media, 'getMediaInfoMap').mockResolvedValue({ results } as unknown as MediaInfoMap);
}

const { grammarAccess, claimTrial } = vi.hoisted(() => ({ grammarAccess: vi.fn(), claimTrial: vi.fn() }));
vi.mock('@app/services/search/grammarAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/grammarAccess')>()),
  resolveGrammarAccess: grammarAccess,
  claimGrammarComboTrial: claimTrial,
}));

const setHeader = vi.fn();
/** A request from the site; who it is comes from `grammarAccess`. */
const req = () => ({ res: { setHeader } }) as unknown as Request;

beforeEach(() => {
  grammarAccess.mockResolvedValue({ patron: true, userId: 1, viaWeb: true });
  claimTrial.mockResolvedValue(false);
  setHeader.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveMediaFilterIds', () => {
  it('does nothing without a media filter', async () => {
    const filters = { status: ['ACTIVE'] } as t_SearchFilters;
    const resolved = await resolveMediaFilterIds(filters);
    expect(resolved?.media).toBeUndefined();
  });

  it('resolves publicIds to internal media ids on include and exclude', async () => {
    mockMediaInfoMap([
      [7, { publicId: 'pub-seven' }],
      [9, { publicId: 'pub-nine' }],
    ]);

    const filters = {
      media: {
        include: [{ mediaPublicId: 'pub-seven' }],
        exclude: [{ mediaPublicId: 'pub-nine' }],
      },
    } as t_SearchFilters;

    const resolved = await resolveMediaFilterIds(filters);

    expect(resolved?.media?.include).toEqual([{ mediaPublicId: 'pub-seven', mediaId: 7 }] as never);
    expect(resolved?.media?.exclude).toEqual([{ mediaPublicId: 'pub-nine', mediaId: 9 }] as never);
  });

  it('falls back to matching the anilist external id', async () => {
    mockMediaInfoMap([[3, { publicId: 'pub-three', anilist: '12345' }]]);

    const filters = { media: { include: [{ mediaPublicId: '12345' }] } } as t_SearchFilters;
    const resolved = await resolveMediaFilterIds(filters);

    expect(resolved?.media?.include).toEqual([{ mediaPublicId: '12345', mediaId: 3 }] as never);
  });

  it('prefers a publicId over an anilist id that reads the same', async () => {
    mockMediaInfoMap([
      [3, { publicId: 'pub-three', anilist: 'shared-id' }],
      [4, { publicId: 'shared-id' }],
    ]);

    const filters = { media: { include: [{ mediaPublicId: 'shared-id' }] } } as t_SearchFilters;
    const resolved = await resolveMediaFilterIds(filters);

    expect(resolved?.media?.include).toEqual([{ mediaPublicId: 'shared-id', mediaId: 4 }] as never);
  });

  // Dropping the entry instead used to leave `include: []`, which reads downstream as
  // "no media filter" -- the narrowest possible request answered with the whole corpus.
  it('rejects an include entry naming a media that does not exist', async () => {
    mockMediaInfoMap([[7, { publicId: 'pub-seven' }]]);

    const filters = {
      media: { include: [{ mediaPublicId: 'pub-seven' }, { mediaPublicId: 'does-not-exist' }] },
    } as t_SearchFilters;

    await expect(resolveMediaFilterIds(filters)).rejects.toThrow(/does-not-exist/);
  });

  it('ignores an exclude entry naming a media that does not exist', async () => {
    mockMediaInfoMap([[7, { publicId: 'pub-seven' }]]);

    const filters = {
      media: { exclude: [{ mediaPublicId: 'pub-seven' }, { mediaPublicId: 'does-not-exist' }] },
    } as t_SearchFilters;

    const resolved = await resolveMediaFilterIds(filters);

    expect(resolved?.media?.exclude).toEqual([{ mediaPublicId: 'pub-seven', mediaId: 7 }] as never);
  });

  it('leaves the caller-supplied filters untouched', async () => {
    mockMediaInfoMap([[7, { publicId: 'pub-seven' }]]);

    const filters = { media: { include: [{ mediaPublicId: 'pub-seven' }] } } as t_SearchFilters;
    const resolved = await resolveMediaFilterIds(filters);

    expect(filters.media?.include).toEqual([{ mediaPublicId: 'pub-seven' }]);
    expect(resolved).not.toBe(filters);
  });
});

/** `exclude` carries the whole hidden-media list, so its limit protects searches from becoming unusable; `include`
 * is caller-supplied and does not grow automatically, so the limits differ. */
describe('SearchFilters media ceilings', () => {
  // `mediaPublicId` is a fixed 12-character id, so the fixtures have to be well-formed
  // or the parse fails on the item shape and never reaches the ceiling being tested.
  const items = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ mediaPublicId: `media${String(i).padStart(7, '0')}` }));

  it('accepts a hidden-media list far past the old 100 limit', () => {
    expect(s_SearchFilters.safeParse({ media: { exclude: items(500) } }).success).toBe(true);
  });

  it('accepts an exclude list at the ceiling and rejects one past it', () => {
    expect(s_SearchFilters.safeParse({ media: { exclude: items(1000) } }).success).toBe(true);
    expect(s_SearchFilters.safeParse({ media: { exclude: items(1001) } }).success).toBe(false);
  });

  it('gives include the same ceiling, so a large synced anime list is not rejected', () => {
    expect(s_SearchFilters.safeParse({ media: { include: items(1000) } }).success).toBe(true);
    expect(s_SearchFilters.safeParse({ media: { include: items(1001) } }).success).toBe(false);
  });

  it('resolves a large hidden-media list without dropping entries it can resolve', async () => {
    const hidden = items(400);
    // Every other one is a media that no longer exists -- an unhidden-by-deletion show is
    // ordinary for a list built up over months, and those are dropped rather than rejected.
    mockMediaInfoMap(hidden.filter((_, i) => i % 2 === 0).map((item, i) => [i + 1, { publicId: item.mediaPublicId }]));

    const resolved = await resolveMediaFilterIds({ media: { exclude: hidden } } as t_SearchFilters);

    expect(resolved?.media?.exclude).toHaveLength(200);
    expect(resolved?.media?.exclude?.[0]).toEqual({ mediaPublicId: 'media0000000', mediaId: 1 } as never);
  });
});

/** `preferMedia` is sent on every search, but must not override an explicit order such as episode or random; the
 * mode check protects that distinction. */
describe('resolvePreferredMediaIds', () => {
  it('resolves public ids to internal media ids', async () => {
    mockMediaInfoMap([
      [7, { publicId: 'aaaaaaaaaaaa' }],
      [9, { publicId: 'bbbbbbbbbbbb' }],
    ]);

    const ids = await resolvePreferredMediaIds(undefined, ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);

    expect([...ids].sort()).toEqual([7, 9]);
  });

  it('drops ids naming a title that is no longer in the corpus', async () => {
    // A favourite outlives the media it points at, and the reader cannot be
    // expected to prune it. The title simply fails to be preferred.
    mockMediaInfoMap([[7, { publicId: 'aaaaaaaaaaaa' }]]);

    const ids = await resolvePreferredMediaIds({ mode: 'RELEVANCE' }, ['aaaaaaaaaaaa', 'zzzzzzzzzzzz']);

    expect([...ids]).toEqual([7]);
  });

  it('ignores the list under any sort the caller asked for by name', async () => {
    mockMediaInfoMap([[7, { publicId: 'aaaaaaaaaaaa' }]]);

    for (const mode of ['TIME_ASC', 'TIME_DESC', 'ASC', 'DESC', 'DIFFICULTY_ASC', 'DIFFICULTY_DESC', 'RANDOM']) {
      expect(await resolvePreferredMediaIds({ mode }, ['aaaaaaaaaaaa'])).toEqual(new Set());
    }
  });

  it('is empty when nothing was sent, without going to the media map', async () => {
    const mediaInfo = vi.spyOn(Media, 'getMediaInfoMap');

    expect(await resolvePreferredMediaIds({ mode: 'RELEVANCE' }, undefined)).toEqual(new Set());
    expect(await resolvePreferredMediaIds({ mode: 'RELEVANCE' }, [])).toEqual(new Set());
    expect(mediaInfo).not.toHaveBeenCalled();
  });
});

describe('resolveGrammarFilterSlugs', () => {
  it('passes through when grammar is omitted or empty without querying Postgres', async () => {
    const query = vi.spyOn(AppDataSource, 'query');
    const filters = { status: ['ACTIVE'] } as t_SearchFilters;
    expect(await resolveGrammarFilterSlugs(filters, req())).toBe(filters);
    expect(await resolveGrammarFilterSlugs({ status: ['ACTIVE'], grammar: [] } as t_SearchFilters, req())).toEqual({
      status: ['ACTIVE'],
      grammar: [],
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('resolves a point that searches as another to that point, and deduplicates', async () => {
    // 〜ている ① and ② cannot search on their own: both search as their parent `te-iru`.
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'te-iru', search: true, search_as: null },
      { slug: 'te-iru-progressive', search: false, search_as: 'te-iru' },
      { slug: 'te-iru-state', search: false, search_as: 'te-iru' },
      { slug: 'kara-because', search: true, search_as: null },
    ]);

    const resolved = await resolveGrammarFilterSlugs(
      {
        grammar: ['te-iru-progressive', 'te-iru-state', 'kara-because'],
      } as t_SearchFilters,
      req(),
    );

    expect(resolved?.grammar).toEqual(['te-iru', 'kara-because']);
  });

  it('keeps a searchable point as itself even when it carries a stray search_as', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'te-mo-ii', search: true, search_as: 'other' },
      { slug: 'other', search: true, search_as: null },
    ]);

    expect((await resolveGrammarFilterSlugs({ grammar: ['te-mo-ii'] } as t_SearchFilters, req()))?.grammar).toEqual([
      'te-mo-ii',
    ]);
  });

  it('rejects unknown slugs, points that do not search, and points that search as one that does not', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'unsearchable-pt', search: false, search_as: null },
      { slug: 'alias-pt', search: false, search_as: 'unsearchable-pt' },
    ]);

    await expect(resolveGrammarFilterSlugs({ grammar: ['does-not-exist'] } as t_SearchFilters, req())).rejects.toThrow(
      /Unknown grammar point/,
    );

    await expect(resolveGrammarFilterSlugs({ grammar: ['unsearchable-pt'] } as t_SearchFilters, req())).rejects.toThrow(
      /not searchable/,
    );

    await expect(resolveGrammarFilterSlugs({ grammar: ['alias-pt'] } as t_SearchFilters, req())).rejects.toThrow(
      /not searchable/,
    );
  });

  it('resolves ruled-out points the same way, and alone', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'te-iru', search: true, search_as: null },
      { slug: 'te-iru-state', search: false, search_as: 'te-iru' },
    ]);

    const resolved = await resolveGrammarFilterSlugs({ grammarExclude: ['te-iru-state'] } as t_SearchFilters, req());

    expect(resolved?.grammarExclude).toEqual(['te-iru']);
    expect(resolved?.grammar).toBeUndefined();
  });

  it('rejects a point both required and ruled out, after resolving aliases', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'te-iru', search: true, search_as: null },
      { slug: 'te-iru-state', search: false, search_as: 'te-iru' },
    ]);

    await expect(
      resolveGrammarFilterSlugs({ grammar: ['te-iru'], grammarExclude: ['te-iru-state'] } as t_SearchFilters, req()),
    ).rejects.toThrow(/both required and excluded: te-iru/);
  });

  it('names the field an unknown ruled-out point came in', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([]);

    await expect(resolveGrammarFilterSlugs({ grammarExclude: ['nope'] } as t_SearchFilters, req())).rejects.toThrow(
      /filters\.grammarExclude: nope/,
    );
  });

  it('enforces schema maxItems (5) and slug format', () => {
    expect(s_SearchFilters.safeParse({ grammar: ['te-mo-ii', 'kara-because'] }).success).toBe(true);
    expect(s_SearchFilters.safeParse({ grammar: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(false);
    expect(s_SearchFilters.safeParse({ grammar: ['Bad_Slug!'] }).success).toBe(false);
  });
});

describe('grammar combinations', () => {
  const POINTS = [
    { slug: 'te-iru', search: true, search_as: null },
    { slug: 'te-iru-state', search: false, search_as: 'te-iru' },
    { slug: 'kara-because', search: true, search_as: null },
    { slug: 'node', search: true, search_as: null },
  ];
  const combo = { grammar: ['te-iru', 'kara-because'], grammarExclude: ['node'] } as t_SearchFilters;

  beforeEach(() => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue(POINTS);
  });

  it('gates even a single grammar point, granting patrons unlimited access', async () => {
    const resolved = await resolveGrammarFilterSlugs({ grammar: ['te-iru'] } as t_SearchFilters, req());

    expect(resolved?.grammar).toEqual(['te-iru']);
    expect(setHeader).toHaveBeenCalledWith('X-Grammar-Access', 'patron');
    expect(claimTrial).not.toHaveBeenCalled();
  });

  it('deduplicates aliases before building the trial key', async () => {
    grammarAccess.mockResolvedValue({ patron: false, userId: 7, viaWeb: true });
    claimTrial.mockResolvedValue(true);

    const resolved = await resolveGrammarFilterSlugs({ grammar: ['te-iru', 'te-iru-state'] } as t_SearchFilters, req());

    expect(resolved?.grammar).toEqual(['te-iru']);
    expect(claimTrial).toHaveBeenCalledWith(expect.anything(), 7, 'te-iru|');
  });

  it('gives a patron the whole combination', async () => {
    const resolved = await resolveGrammarFilterSlugs(combo, req());

    expect(resolved).toMatchObject({ grammar: ['te-iru', 'kara-because'], grammarExclude: ['node'] });
    expect(setHeader).toHaveBeenCalledWith('X-Grammar-Access', 'patron');
    expect(claimTrial).not.toHaveBeenCalled();
  });

  it('gives a signed-in reader their free grammar searches of the day', async () => {
    grammarAccess.mockResolvedValue({ patron: false, userId: 7, viaWeb: true });
    claimTrial.mockResolvedValue(true);

    const resolved = await resolveGrammarFilterSlugs(combo, req());

    expect(resolved).toMatchObject({ grammar: ['te-iru', 'kara-because'], grammarExclude: ['node'] });
    expect(claimTrial).toHaveBeenCalledWith(expect.anything(), 7, 'kara-because,te-iru|node');
    expect(setHeader).toHaveBeenCalledWith('X-Grammar-Access', 'trial');
  });

  it('drops the grammar filter on the site when limited, and says why', async () => {
    grammarAccess.mockResolvedValue({ patron: false, userId: 7, viaWeb: true });

    expect(await resolveGrammarFilterSlugs(combo, req())).toMatchObject({ grammar: [], grammarExclude: [] });
    expect(setHeader).toHaveBeenCalledWith('X-Grammar-Access', 'limited-patreon');

    grammarAccess.mockResolvedValue({ patron: false, userId: null, viaWeb: true });
    await resolveGrammarFilterSlugs(combo, req());
    expect(setHeader).toHaveBeenLastCalledWith('X-Grammar-Access', 'limited-sign-in');
    // No account, no trial to spend.
    expect(claimTrial).toHaveBeenCalledTimes(1);
  });

  it('drops excluded grammar points too when limited on the site', async () => {
    grammarAccess.mockResolvedValue({ patron: false, userId: null, viaWeb: true });

    const single = await resolveGrammarFilterSlugs({ grammarExclude: ['node'] } as t_SearchFilters, req());
    expect(single?.grammarExclude).toEqual([]);
    expect(setHeader).toHaveBeenCalledWith('X-Grammar-Access', 'limited-sign-in');
  });

  it('refuses a limited combination from an API key rather than widen its search', async () => {
    grammarAccess.mockResolvedValue({ patron: false, userId: 7, viaWeb: false });

    await expect(resolveGrammarFilterSlugs(combo, req())).rejects.toThrow(/Patreon/);
  });

  it('allows the public home-page grammar demos without signing in or spending a trial', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      ...POINTS,
      { slug: 'nagara', search: true, search_as: null },
      { slug: 'tai', search: true, search_as: null },
    ]);
    grammarAccess.mockResolvedValue({ patron: false, userId: null, viaWeb: true });

    const teIruDemo = await resolveGrammarFilterSlugs(
      { grammar: ['te-iru'], grammarWords: { 'te-iru': '食べる' } } as t_SearchFilters,
      req(),
    );
    expect(teIruDemo).toMatchObject({ grammar: ['te-iru'], grammarWords: { 'te-iru': '食べる' } });

    const comboDemo = await resolveGrammarFilterSlugs({ grammar: ['tai', 'nagara'] } as t_SearchFilters, req());
    expect(comboDemo).toMatchObject({ grammar: ['tai', 'nagara'] });

    expect(setHeader).not.toHaveBeenCalled();
    expect(claimTrial).not.toHaveBeenCalled();
  });

  it('still gates variations of the home-page demos when signed out', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      ...POINTS,
      { slug: 'nagara', search: true, search_as: null },
      { slug: 'tai', search: true, search_as: null },
    ]);
    grammarAccess.mockResolvedValue({ patron: false, userId: null, viaWeb: true });

    const differentWord = await resolveGrammarFilterSlugs(
      { grammar: ['te-iru'], grammarWords: { 'te-iru': '飲む' } } as t_SearchFilters,
      req(),
    );
    expect(differentWord).toMatchObject({ grammar: [], grammarWords: {} });
    expect(setHeader).toHaveBeenLastCalledWith('X-Grammar-Access', 'limited-sign-in');

    const withExclude = await resolveGrammarFilterSlugs(
      { grammar: ['nagara', 'tai'], grammarExclude: ['node'] } as t_SearchFilters,
      req(),
    );
    expect(withExclude).toMatchObject({ grammar: [], grammarExclude: [] });
    expect(setHeader).toHaveBeenLastCalledWith('X-Grammar-Access', 'limited-sign-in');
  });

  it('detects limited grammar access header via isGrammarAccessLimited', () => {
    const withHeader = (val: string | undefined) => ({ res: { getHeader: () => val } }) as unknown as Request;
    expect(isGrammarAccessLimited(withHeader('limited-sign-in'))).toBe(true);
    expect(isGrammarAccessLimited(withHeader('limited-patreon'))).toBe(true);
    expect(isGrammarAccessLimited(withHeader('trial'))).toBe(false);
    expect(isGrammarAccessLimited(withHeader('patron'))).toBe(false);
    expect(isGrammarAccessLimited(withHeader(undefined))).toBe(false);
  });
});

describe('optional grammar words', () => {
  it('requires every bound word to belong to a required point', async () => {
    await expect(
      resolveGrammarFilterSlugs({ grammar: ['tai'], grammarWords: { nagara: '食べる' } } as t_SearchFilters, req()),
    ).rejects.toThrow(/grammarWords/);
    await expect(
      resolveGrammarFilterSlugs(
        { grammar: ['nagara'], grammarWords: { nagara: '食べる 歩く' } } as t_SearchFilters,
        req(),
      ),
    ).rejects.toThrow(/dictionary-form/);
  });
  it('resolves a word binding with its grammar alias and does not mutate the request', async () => {
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { slug: 'te-iru', search: true, search_as: null },
      { slug: 'te-iru-state', search: false, search_as: 'te-iru' },
    ]);
    const filters = { grammar: ['te-iru-state'], grammarWords: { 'te-iru-state': '食べる' } } as t_SearchFilters;
    expect(await resolveGrammarFilterSlugs(filters, req())).toMatchObject({
      grammar: ['te-iru'],
      grammarWords: { 'te-iru': '食べる' },
    });
    expect(filters.grammarWords).toEqual({ 'te-iru-state': '食べる' });
  });
});
