import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CategoryType, Media, SegmentStorage } from '@app/models';
import type { User } from '@app/models/User';
import { readTitleProgress, refreshTitleProgress } from '@app/services/media/titleProgress';
import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

const { titleCorpus } = vi.hoisted(() => ({ titleCorpus: vi.fn() }));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  titleCorpus,
}));

setupTestSuite();

let reader: User;
let title: number;
const sql = (query: string, values: unknown[] = []) => TestDataSource.query(query, values);
const read = (revision = 1) => readTitleProgress(TestDataSource, reader.id, [title], revision);
const refresh = () => refreshTitleProgress(TestDataSource, reader.id, [title]);
const counted = (ago: number, words: number) =>
  sql(
    `INSERT INTO "UserTitleProgress" (user_id, media_id, day, words, unique_words, sentences, nearly, revision)
     VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date - $3::int, $4, 10, 0, 0, 1)`,
    [reader.id, title, ago, words],
  );

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
  const media = Media.create({
    nameJa: 'テスト',
    nameRomaji: 'progress',
    nameEn: 'progress',
    slug: 'progress',
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    version: '1',
    storageBasePath: 'progress',
    hashSalt: 'salt',
  });
  title = (await media.save()).id;
  const corpus = new TitleCorpusBuilder();
  corpus.add(1, [1, 2, 3]);
  corpus.add(1, [1, 2]);
  corpus.add(2, [3, 4, 5]);
  corpus.add(2, [9]);
  titleCorpus.mockReset().mockResolvedValue(corpus.build(new Map()));
  await sql('DELETE FROM "UserVocabulary" WHERE user_id = $1', [reader.id]);
  await sql(
    `INSERT INTO "UserVocabulary" (user_id, known_ids, ignored_ids, covered_ids, known_count, revision)
     VALUES ($1, '{1}', '{9}', '{2}', 1, 1)`,
    [reader.id],
  );
});

describe('how much of a title a reader knows', () => {
  it('is counted once and then only read', async () => {
    expect(await read()).toEqual({ titles: new Map(), stale: [], missing: [title] });
    await refresh();
    expect(await read()).toEqual({
      titles: new Map([[title, { words: 50, wordsUp: null, unique: 40, uniqueUp: null, sentences: 33, nearly: 33 }]]),
      stale: [],
      missing: [],
    });
    // Their words have changed, or a day has gone by.
    expect((await read(2)).stale).toEqual([title]);
    await sql(`UPDATE "UserTitleProgress" SET computed_at = now() - interval '25 hours'`);
    expect(await read()).toMatchObject({ stale: [title], missing: [] });
  });

  it('says how much it has grown in a week, or since it is counted', async () => {
    await refresh();
    await counted(3, 47.5);
    expect((await read()).titles.get(title)).toMatchObject({ wordsUp: 2.5, uniqueUp: 30 });
    await counted(8, 44);
    await counted(9, 40);
    expect((await read()).titles.get(title)?.wordsUp).toBe(6);
    // What has grown in a month that they were not here is not of this week.
    await sql(`DELETE FROM "UserTitleProgress" WHERE day <> (now() AT TIME ZONE 'UTC')::date`);
    await counted(30, 10);
    expect((await read()).titles.get(title)?.wordsUp).toBeNull();
  });

  it('keeps of each title the week and the day before it', async () => {
    for (const [ago, words] of [
      [1, 40],
      [7, 30],
      [8, 20],
      [20, 10],
    ] as const)
      await counted(ago, words);
    await refresh();
    const days = await sql(
      `SELECT (now() AT TIME ZONE 'UTC')::date - day AS ago FROM "UserTitleProgress" ORDER BY day DESC`,
    );
    expect(days.map(({ ago }: { ago: number }) => ago)).toEqual([0, 1, 7]);
  });

  it('is not asked again of one with nothing to count, nor of who has no words', async () => {
    titleCorpus.mockResolvedValue(new TitleCorpusBuilder().build(new Map()));
    await refresh();
    expect(await read()).toEqual({ titles: new Map(), stale: [], missing: [] });
    await sql('DELETE FROM "UserTitleProgress"');
    await sql('DELETE FROM "UserVocabulary" WHERE user_id = $1', [reader.id]);
    await refresh();
    expect((await read()).missing).toEqual([title]);
  });
});
