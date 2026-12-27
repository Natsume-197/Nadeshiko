import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddonProgress, AddonTitles } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { config } from '@config/config';
import { CategoryType, Media, SegmentStorage } from '@app/models';
import { type User, UserRoleType } from '@app/models/User';
import { seedCoreFixtures } from '../fixtures/core';
import { type Anki, linkAnki, sql, who } from '../helpers/ankiDeck';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite } from '../helpers/setup';

const { requestTitleProgress } = vi.hoisted(() => ({ requestTitleProgress: vi.fn() }));
vi.mock('@app/workers/titleProgressQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/titleProgressQueue')>()),
  requestTitleProgress,
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let anki: Anki;
let frieren: Media;
let bocchi: Media;
let suzume: Media;

const title = (nameEn: string, slug: string) =>
  Media.create({
    nameJa: `${nameEn}の日本語`,
    nameRomaji: slug,
    nameEn,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    version: '1',
    storageBasePath: `media/${slug}`,
    hashSalt: 'salt',
  }).save();
const counted = (media: Media, words: number) =>
  sql(
    `INSERT INTO "UserTitleProgress" (user_id, media_id, day, words, unique_words, sentences, nearly, revision)
     VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date, $3, 60.5, 40, 25, 3)`,
    [reader.id, media.id, words],
  );
const watch = (media: Media, status = 'WATCHING') =>
  sql(
    `INSERT INTO "UserMediaProgress" (user_id, provider, external_source, external_id, title, media_id, status)
     VALUES ($1, 'ANILIST', 'anilist', $2, 'x', $3, $4)`,
    [reader.id, String(media.id), media.id, status],
  );
async function deckOf(media: Media): Promise<number> {
  const [{ id }] = await sql(`INSERT INTO "StudyDeck" (user_id, name) VALUES ($1, 'x') RETURNING id`, [reader.id]);
  await sql(`INSERT INTO "StudySource" (user_id, kind, media_id, deck_id) VALUES ($1, 'media', $2, $3)`, [
    reader.id,
    media.id,
    id,
  ]);
  return id;
}
const progress = async (query = '') => (await anki.get(`/progress${query}`)).body as AddonProgress;
const names = async (query = '') => (await progress(query)).titles.map((each) => each.title);

beforeEach(async () => {
  requestTitleProgress.mockReset().mockResolvedValue(undefined);
  reader = (await seedCoreFixtures()).users.david;
  await sql(`UPDATE "User" SET role = $2 WHERE id = $1`, [reader.id, UserRoleType.USER]);
  Object.assign(reader, { role: UserRoleType.USER });
  Object.assign(who, { signedIn: reader, others: [reader], impersonatedBy: undefined });
  anki = await linkAnki(reader);
  await sql('DELETE FROM "UserVocabulary" WHERE user_id = $1', [reader.id]);
  await sql(
    `INSERT INTO "UserVocabulary" (user_id, known_ids, ignored_ids, known_count, revision) VALUES ($1, '{}', '{}', 1200, 3)`,
    [reader.id],
  );
  [frieren, bocchi, suzume] = [
    await title('Frieren 100%', 'frieren'),
    await title('Bocchi', 'bocchi'),
    await title('Suzume', 'suzume'),
  ];
});

describe('the progress that the add-on shows under the decks', () => {
  it('is what is stored, and asks for the rest', async () => {
    await sql(`INSERT INTO "UserWordHistory" VALUES ($1, '2026-12-20T10:00Z', 1100), ($1, '2026-12-21T10:15Z', 1200)`, [
      reader.id,
    ]);
    await deckOf(bocchi);
    await deckOf(frieren);
    await counted(frieren, 91.2);
    expect(await progress()).toEqual({
      known: 1200,
      history: [
        [Date.parse('2026-12-20T10:00Z') / 1000, 1100],
        [Date.parse('2026-12-21T10:15Z') / 1000, 1200],
      ],
      from: 'decks',
      titles: [
        {
          id: frieren.publicId,
          title: 'Frieren 100%',
          url: `${config.BASE_URL}/media/frieren`,
          cover: expect.stringMatching(/\/media\/frieren\/cover\.webp$/),
          words: 91.2,
          wordsUp: null,
          unique: 60.5,
          uniqueUp: null,
          sentences: null,
          nearly: null,
        },
      ],
      pending: true,
      page: `${config.BASE_URL}/study#show`,
    });
    expect(requestTitleProgress).toHaveBeenCalledExactlyOnceWith(reader.id, [bocchi.id]);
  });

  it('has the sentences for a member, as the site', async () => {
    await sql(`UPDATE "User" SET role = $2 WHERE id = $1`, [reader.id, UserRoleType.ADMIN]);
    Object.assign(reader, { role: UserRoleType.ADMIN });
    await deckOf(frieren);
    await counted(frieren, 91.2);
    expect((await progress()).titles).toMatchObject([{ sentences: 40, nearly: 25 }]);
    expect(requestTitleProgress).not.toHaveBeenCalled();
  });

  it('is of their decks, of what they are watching, or of what they have pinned', async () => {
    for (const media of [frieren, bocchi, suzume]) await counted(media, 80);
    expect(await progress()).toMatchObject({ from: 'decks', titles: [], pending: false });
    await watch(bocchi);
    await watch(suzume, 'COMPLETED');
    expect(await progress()).toMatchObject({ from: 'watching', titles: [{ title: 'Bocchi' }] });
    const [old] = [await deckOf(suzume), await deckOf(frieren)];
    expect(await names()).toEqual(['Frieren 100%', 'Suzume']);
    expect(await names('?from=watching')).toEqual(['Bocchi']);
    expect(await names(`?from=pinned&titles=${bocchi.publicId},nothing,${frieren.publicId}`)).toEqual([
      'Bocchi',
      'Frieren 100%',
    ]);
    expect(await names('?from=pinned')).toEqual([]);
    await sql('UPDATE "StudyDeck" SET removed_at = now() WHERE id = $1', [old]);
    expect(await names('?from=decks')).toEqual(['Frieren 100%']);
    expect((await anki.get('/progress?from=all')).status).toBe(400);
  });

  it('is nothing for who has no words yet', async () => {
    await sql('DELETE FROM "UserVocabulary" WHERE user_id = $1', [reader.id]);
    await deckOf(frieren);
    expect(await progress()).toMatchObject({ known: 0, history: [], titles: [], pending: false });
    expect(requestTitleProgress).not.toHaveBeenCalled();
  });

  it('can pin any title, named as they have chosen', async () => {
    const found = async (query: string) => ((await anki.get(`/titles${query}`)).body as AddonTitles).titles;
    await deckOf(frieren);
    await watch(bocchi);
    expect(await found('')).toEqual([
      { id: frieren.publicId, title: 'Frieren 100%' },
      { id: bocchi.publicId, title: 'Bocchi' },
    ]);
    expect(await found(`?q=${encodeURIComponent('100%')}`)).toEqual([{ id: frieren.publicId, title: 'Frieren 100%' }]);
    Object.assign(reader, { preferences: { mediaNameLanguage: 'JAPANESE' } });
    expect(await found('?q=SUZU')).toEqual([{ id: suzume.publicId, title: 'Suzumeの日本語' }]);
  });
});
