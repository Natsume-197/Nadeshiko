import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SOURCE_OPTIONS, type SourceOptions } from '@brigadasos/nadeshiko-shared/studyApi';
import { User, UserMediaProgress } from '@app/models';
import { TrackerProviderType } from '@app/models/TrackerConnection';
import { WatchStatus } from '@app/models/UserMediaProgress';
import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { seedDeck, seedEpisodes, seedTitle, seedWords, type SeedWord } from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
const corpus = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  titleCorpus: corpus,
}));

import { addSources, countSources, updateSource } from '@app/services/study/deckChanges';
import { episodeNow } from '@app/services/study/episodes';
import { loadGiving, wordsOfDeck } from '@app/services/study/newWords';
import { loadStudySettings, updateStudySettings } from '@app/services/study/settings';
import { readSourceOptions } from '@app/services/study/sourceOptions';
import { describeSources, resetStudySourceCaches } from '@app/services/study/sources';
import { getCachedUserVocabulary, setManualMark } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

setupTestSuite();

const word = (id: number, kana: string): SeedWord => ({ id, kana: [kana] });
const [A, B, C, D] = [word(101, 'あ'), word(102, 'い'), word(103, 'う'), word(104, 'え')] as const;
/** What each episode says, a sentence a line. The whole show says A most, then B, D and C. */
const SAID: Record<number, SeedWord[][]> = { 1: [[A], [A], [A], [B]], 2: [[C]], 3: [[D], [D], [B], [B], [A]] };

let reader: User;
let show: Awaited<ReturnType<typeof seedTitle>>['media'];
let deck: number;
let source: number;

const options = (chosen: Partial<SourceOptions>) =>
  readSourceOptions({ order: 'said', byEpisode: true, ...chosen }).options;
const choose = (chosen: Partial<SourceOptions>) =>
  updateSource(TestDataSource, reader.id, source, { active: null, options: options(chosen) });
const vocabulary = async () => {
  await reader.reload();
  return getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision ?? 0);
};
const next = async (limit = 10, holds: readonly SeedWord[] = [], order: 'list' | 'turns' = 'list') => {
  const settings = await loadStudySettings(TestDataSource, reader.id);
  const giving = await loadGiving(TestDataSource, reader, await vocabulary(), settings);
  const words = await wordsOfDeck(giving, deck, order, limit, new Set(ids(...holds)));
  return words.map(({ wordId }) => wordId);
};
const view = async () => (await describeSources(TestDataSource, reader, await vocabulary()))[0];
const ids = (...words: readonly SeedWord[]) => words.map(({ id }) => id);
const know = (one: SeedWord) => setManualMark(TestDataSource, reader.id, one.id, VOCAB_STATE.KNOWN);
/** What a synchronization leaves: the rows of before are gone. */
async function listSays(progress: number, status = WatchStatus.WATCHING) {
  await UserMediaProgress.delete({ userId: reader.id });
  await UserMediaProgress.insert({
    userId: reader.id,
    provider: TrackerProviderType.ANILIST,
    externalSource: 'ANILIST',
    externalId: '1',
    title: 'Anime',
    mediaId: show.id,
    status,
    progress,
    customLists: [],
  });
}
const episodesRead = () =>
  search.mock.calls.flatMap(([query]) => [...JSON.stringify(query).matchAll(/"episode":(\d+)/g)].map((m) => m[1]));

beforeEach(async () => {
  resetStudySourceCaches();
  ({ regular: reader } = (await seedCoreFixtures()).users);
  await User.update(reader.id, { tierId: 'plus' });
  await reader.reload();
  await seedWords([A, B, C, D]);
  ({ media: show } = await seedTitle());
  await TestDataSource.query('DELETE FROM "Episode" WHERE media_id = $1', [show.id]);
  await seedEpisodes(show.id, [1, 2, 3]);
  search.mockReset().mockImplementation(async (query: { aggs?: unknown }) => {
    const only = JSON.stringify(query).match(/"episode":(\d+)/)?.[1];
    const lines = Object.entries(SAID).flatMap(([number, said]) => (only && only !== number ? [] : said));
    const counts = new Map<number, number>();
    for (const { id } of lines.flat()) counts.set(id, (counts.get(id) ?? 0) + 1);
    if (query.aggs)
      return { aggregations: { words: { buckets: [...counts].map(([key, doc_count]) => ({ key, doc_count })) } } };
    return { hits: { hits: lines.map((line, i) => ({ _source: { publicId: `s${i}`, wordIds: ids(...line) } })) } };
  });
  corpus.mockReset().mockImplementation(async () => {
    const title = new TitleCorpusBuilder();
    for (const [number, said] of Object.entries(SAID)) for (const line of said) title.add(Number(number), ids(...line));
    return title.build(new Map());
  });
  await updateStudySettings(TestDataSource, reader.id, { timeZone: 'UTC', dayStartHour: 0 });
  ({ deck } = await seedDeck(reader.id));
  const target = { kind: 'media' as const, media: show.publicId };
  [source = 0] = await addSources(TestDataSource, reader.id, deck, [{ target, options: options({}) }]);
});

describe('the episode that the reader is at', () => {
  const now = (numbers: number[], list: number | null, chosen: Partial<SourceOptions> = {}) =>
    episodeNow({ numbers, list }, { ...DEFAULT_SOURCE_OPTIONS, ...chosen });

  it('is the first one until something says another', () => {
    expect(now([1, 2, 3], null)).toBe(1);
    expect(now([0, 1, 2], null)).toBe(0);
    expect(now([1, 2, 3], 2)).toBe(2);
  });

  it('is the one they chose until their list moves', () => {
    expect(now([1, 2, 3], null, { episode: 3 })).toBe(3);
    expect(now([1, 2, 3], 2, { episode: 3, listAt: 2 })).toBe(3);
    expect(now([1, 2, 3], 1, { episode: 3, listAt: 2 })).toBe(1);
    // Chosen before they linked a list, and after they unlinked it.
    expect(now([1, 2, 3], 2, { episode: 3 })).toBe(2);
    expect(now([1, 2, 3], null, { episode: 3, listAt: 2 })).toBe(3);
  });

  it('is always one that there is', () => {
    expect(now([1, 2, 3], null, { episode: 99 })).toBe(3);
    expect(now([1, 2, 5], null, { episode: 4 })).toBe(2);
    expect(now([4, 5], null, { episode: 1 })).toBe(4);
  });

  it('follows what their list says they have watched', async () => {
    expect((await view())?.episodes).toEqual({ now: 1, first: 1, last: 3, list: null });
    await listSays(1);
    expect((await view())?.episodes).toEqual({ now: 2, first: 1, last: 3, list: 2 });
    await choose({ episode: 3, listAt: 2 });
    await listSays(1);
    expect((await view())?.episodes).toMatchObject({ now: 3, list: 2 });
    await listSays(0);
    expect((await view())?.episodes).toMatchObject({ now: 1, list: 1 });
    await listSays(3, WatchStatus.COMPLETED);
    expect((await view())?.episodes).toMatchObject({ now: 3, list: 3 });
  });

  it('goes by the numbers of a show that begins at 0', async () => {
    await seedEpisodes(show.id, [0]);
    await listSays(1);
    expect((await view())?.episodes).toEqual({ now: 2, first: 0, last: 3, list: 2 });
  });
});

describe('the words of a show studied by episode', () => {
  it('are those of the episode, then those of the next ones, and at last what the ones before left', async () => {
    expect(await next()).toEqual(ids(A, B, C, D));
    await choose({ episode: 2 });
    expect(await next()).toEqual(ids(C, B, D, A));
    await choose({ byEpisode: false, episode: 2 });
    expect((await next()).slice(0, 2)).toEqual(ids(A, B));
  });

  it('come from the next episode when this one has none left', async () => {
    await choose({ episode: 2 });
    expect(await next(1)).toEqual(ids(C));
    expect(await next(1, [C])).not.toEqual(ids(C));
    await know(C);
    expect(await next(2)).toEqual(ids(B, D));
    expect((await view())?.words).toMatchObject({ total: 1, known: 1, left: 0 });
    expect((await view())?.episodes?.now).toBe(2);
  });

  it('put the ones that open the most of the episode first when that is the order', async () => {
    await choose({ order: 'usual', episode: 3 });
    expect((await next(3)).toSorted()).toEqual(ids(A, B, D));
    expect((await next(4)).at(-1)).toBe(C.id);
  });

  it('are read no further than it takes', async () => {
    search.mockClear();
    await next(1);
    expect(new Set(episodesRead())).toEqual(new Set(['1']));
  });

  it('take turns with another source of the deck', async () => {
    await choose({ episode: 2 });
    const other = await seedTitle(['x']);
    await addSources(TestDataSource, reader.id, deck, [
      { target: { kind: 'media', media: other.media.publicId }, options: readSourceOptions({ order: 'said' }).options },
    ]);
    const words = await next(4, [], 'turns');
    expect(words).toContain(C.id);
    expect(new Set(words).size).toBe(4);
  });
});

describe('what the page shows of it', () => {
  it('counts the words of the episode only', async () => {
    expect((await view())?.words).toMatchObject({ all: 2, total: 2, left: 2 });
    await choose({ byEpisode: false });
    expect((await view())?.words).toMatchObject({ all: 4, total: 4 });
  });

  it('counts them before they are saved too', async () => {
    const target = { kind: 'media' as const, media: show.publicId };
    const asked = [{ target, options: options({ episode: 2 }) }];
    const { sources, total } = await countSources(TestDataSource, reader, await vocabulary(), asked);
    expect(total).toBe(1);
    expect(sources).toMatchObject([{ all: 1, episodes: { now: 2, first: 1, last: 3, list: null } }]);
  });

  it('has no episodes for a show with one', async () => {
    await TestDataSource.query('DELETE FROM "Episode" WHERE media_id = $1 AND episode_number > 1', [show.id]);
    expect(await view()).not.toHaveProperty('episodes');
    expect(await next()).toHaveLength(4);
  });
});

it('without Plus it is studied whole, and the choice waits', async () => {
  await choose({ episode: 2 });
  await User.update(reader.id, { tierId: 'free' });
  expect((await next()).slice(0, 2)).toEqual(ids(A, B));
  expect(await view()).toMatchObject({ options: { byEpisode: true, episode: 2 }, words: { total: 4 } });
  await User.update(reader.id, { tierId: 'plus' });
  expect(await next(1)).toEqual(ids(C));
});

it('refuses what is no episode', () => {
  for (const bad of [{ byEpisode: 1 }, { episode: -1 }, { episode: 1.5 }, { listAt: '2' }]) {
    expect(readSourceOptions(bad).valid).toBe(false);
  }
  expect(readSourceOptions({ byEpisode: true, episode: 0, listAt: null }).valid).toBe(true);
});
