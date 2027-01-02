import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMediaCoverage, listMediaForReader } from '@app/controllers/mediaController';
import { CategoryType, Media, SegmentStorage, User } from '@app/models';
import { CatalogCoverage, catalogCoverage } from '@app/services/media/catalogCoverage';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';

setupTestSuite();
useRawQueriesAgainstTestDb();

const KNOWN = 1;
const UNKNOWN = 2;
let users = 0;
let reader: { id: number; vocabularyRevision: number };

async function readerWho(knownIds: number[]) {
  const user = await User.create({
    username: 'reader',
    email: `catalogue-reader-${++users}@example.invalid`,
    isActive: true,
    isVerified: true,
  }).save();
  await TestDataSource.query(
    `INSERT INTO "UserVocabulary" (user_id, known_ids, covered_ids, revision, counted_revision)
     VALUES ($1, $2, '{}', 1, 1)`,
    [user.id, knownIds],
  );
  return { id: user.id, vocabularyRevision: 1 };
}

/** `pct` of its words are known; null for a title whose words are not stored yet. */
async function saveTitle(slug: string, pct: number | null, over: Partial<Media> = {}) {
  const media = await Media.create({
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
    segmentCount: 10,
    ...over,
  }).save();
  if (pct === null) return;
  await TestDataSource.query(
    `INSERT INTO "MediaStoredFigures" (media_id, kind, part, data, figures_key) VALUES ($1, 'title-words', '', $2, 'k')`,
    [media.id, JSON.stringify({ ids: [KNOWN, UNKNOWN], sentences: [pct, 100 - pct] })],
  );
}

async function browse(body: object, user: object | undefined = reader) {
  const json = vi.fn();
  const res = { json, status: vi.fn().mockReturnThis() };
  await listMediaForReader({ user, body } as Request, res as unknown as Response);
  const page = json.mock.calls[0]?.[0] as {
    media: { slug: string; publicId: string }[];
    coverage: Record<string, { knownWordPct: number; uniqueWordPct: number }>;
    pagination: { hasMore: boolean; cursor: string | null };
  };
  return { status: res.status, page, slugs: page.media?.map(({ slug }) => slug) };
}

/** Every page, one after the other. */
async function browseAll(body: object) {
  const pages: string[][] = [];
  let cursor: string | undefined;
  do {
    const { page, slugs } = await browse({ ...body, cursor });
    pages.push(slugs);
    cursor = page.pagination.cursor ?? undefined;
  } while (cursor);
  return pages;
}

beforeEach(async () => {
  // The one the server keeps would remember the titles of the test before.
  const fresh = new CatalogCoverage();
  const of = fresh.of.bind(fresh);
  vi.spyOn(catalogCoverage, 'of').mockImplementation(of);
  await TestDataSource.query('DELETE FROM "Media"');
  reader = await readerWho([KNOWN]);
  await saveTitle('low', 20, { segmentCount: 40 });
  await saveTitle('best', 95, { segmentCount: 10 });
  await saveTitle('unread', null, { segmentCount: 50 });
  await saveTitle('middle', 60, { segmentCount: 30, category: CategoryType.JDRAMA });
  await saveTitle('good', 80, { segmentCount: 20, nameEn: 'The best friend' });
});

describe('the catalogue by the reader’s coverage', () => {
  it('orders every title before it cuts the pages', async () => {
    expect(await browseAll({ sort: 'COVERAGE', take: 2 })).toEqual([['best', 'good'], ['middle', 'low'], ['unread']]);
  });

  it('keeps the filters and the search by name', async () => {
    expect((await browse({ sort: 'COVERAGE', category: 'JDRAMA' })).slugs).toEqual(['middle']);
    expect((await browse({ sort: 'COVERAGE', query: 'best' })).slugs).toEqual(['best', 'good']);
  });

  it('leaves out the titles under the minimum, whatever the order', async () => {
    expect(await browseAll({ minCoverage: 60, sort: 'MOST_SENTENCES', take: 2 })).toEqual([
      ['middle', 'good'],
      ['best'],
    ]);
    expect((await browse({ minCoverage: 80 })).slugs).toEqual(['good', 'best']);
    expect((await browse({ minCoverage: 96 })).page).toMatchObject({
      media: [],
      pagination: { hasMore: false, cursor: null },
    });
  });

  it('gives the usual catalogue to a reader with no known words', async () => {
    reader = await readerWho([]);

    const { slugs } = await browse({ sort: 'COVERAGE', minCoverage: 90 });

    expect(slugs).toEqual(['good', 'middle', 'unread', 'best', 'low']);
  });

  it('gives it to everyone until the words of the titles are stored', async () => {
    await TestDataSource.query('DELETE FROM "MediaStoredFigures"');

    const { slugs } = await browse({ sort: 'COVERAGE', minCoverage: 90 });

    expect(slugs).toEqual(['good', 'middle', 'unread', 'best', 'low']);
  });

  it('starts again with a cursor of the other catalogue, and refuses what it does not know', async () => {
    const other = Buffer.from(JSON.stringify({ kind: 'keyset', cursor: 5 })).toString('base64url');

    expect((await browse({ sort: 'COVERAGE', take: 1, cursor: other })).slugs).toEqual(['best']);
    await expect(browse({ sort: 'NEWEST' })).rejects.toThrow('sort');
    await expect(browse({ take: 500 })).rejects.toThrow('take');
  });

  it('says how much of each listed title they know, except of the ones whose words are not stored', async () => {
    for (const body of [{ sort: 'EASIEST' }, { sort: 'COVERAGE' }]) {
      const { page } = await browse(body);
      const shares = page.media.flatMap(({ slug, publicId }) =>
        publicId in page.coverage ? [[slug, page.coverage[publicId]?.knownWordPct]] : [],
      );
      expect(Object.fromEntries(shares)).toEqual({ low: 20, best: 95, middle: 60, good: 80 });
    }
  });

  it('is only for a signed-in reader', async () => {
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await listMediaForReader({ body: {} } as Request, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe('how much of some titles the reader knows', () => {
  async function coverageOf(body: object, user: object | undefined = reader) {
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await getMediaCoverage({ user, body } as Request, res as unknown as Response);
    return { status: res.status, answer: res.json.mock.calls[0]?.[0] };
  }

  it('answers for the ones asked, without the ones whose words are not stored or that are not there', async () => {
    const { page } = await browse({});
    const idOf = (slug: string) => page.media.find((one) => one.slug === slug)?.publicId ?? '';

    const { answer } = await coverageOf({ mediaPublicIds: [idOf('good'), idOf('unread'), 'nothing'] });

    expect(answer).toEqual({ coverage: { [idOf('good')]: { knownWordPct: 80, uniqueWordPct: 50 } }, revision: 1 });
    expect((await coverageOf({ mediaPublicIds: [] })).answer.coverage).toEqual({});
  });

  it('refuses more titles than a page lists, and who has not signed in', async () => {
    await expect(coverageOf({ mediaPublicIds: Array.from({ length: 201 }, String) })).rejects.toThrow('200');
    await expect(coverageOf({})).rejects.toThrow('mediaPublicIds');
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await getMediaCoverage({ body: {} } as Request, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
