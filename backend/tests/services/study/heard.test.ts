import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  KAO,
  keyOf,
  knew,
  NOMU,
  seedEpisodes,
  seedSource,
  seedTitle,
  seedWords,
  type SeedWord,
  TABERU,
} from '../../helpers/studyFixtures';

const { pickScenes, search, timeline } = vi.hoisted(() => ({
  pickScenes: vi.fn(),
  search: vi.fn(),
  timeline: vi.fn(),
}));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  episodeTimeline: timeline,
}));

import { EpisodeTimelineBuilder } from '@app/services/media/titleInsights';
import { nextHeardCards, watchEpisode } from '@app/services/study/heard';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings } from '@app/services/study/settings';
import { loadSources, resetStudySourceCaches } from '@app/services/study/sources';

setupTestSuite();

let reader: User;
let other: User;
let show: Awaited<ReturnType<typeof seedTitle>>['media'];

const episode = (n = 1) => ({ kind: 'episode' as const, media: show.publicId, episode: n });
const go = async (source: number, have: string[] = [], limit = 12, who = reader) =>
  nextHeardCards(TestDataSource, who, await loadStudySettings(TestDataSource, who.id), {
    source,
    have,
    limit,
    locale: 'en',
  });
const started = (...words: SeedWord[]) =>
  saveReviews(
    TestDataSource,
    reader.id,
    words.map((word) => knew(word, Date.now() - 3 * DAY)),
  );

const scenesFor = (keys: readonly string[]) => new Map(keys.map((key) => [key, [{ segment: { publicId: key } }]]));

beforeEach(async () => {
  resetStudySourceCaches();
  pickScenes
    .mockReset()
    .mockImplementation(async (_db, requests: Array<{ key: string }>) =>
      scenesFor(requests.map((request) => request.key)),
    );
  search.mockReset().mockResolvedValue({
    aggregations: { words: { buckets: [TABERU, NOMU, KAO].map(({ id }) => ({ key: id, doc_count: 1 })) } },
  });
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO]);
  ({ media: show } = await seedTitle(['顔']));
  const said = new EpisodeTimelineBuilder();
  said.add(1000, 'a', [KAO.id]);
  said.add(5000, 'b', [TABERU.id, KAO.id]);
  said.add(9000, 'c', [NOMU.id]);
  timeline.mockReset().mockResolvedValue(said.build());
});

describe('an episode just watched', () => {
  it('gives the words of the reader, in the order they are said, with lines from there by ear', async () => {
    await started(TABERU, KAO);
    const { id } = await watchEpisode(TestDataSource, reader.id, episode());

    const session = await go(id);

    expect(session.cards.map(({ key, byEar }) => [key, byEar])).toEqual([
      [keyOf(KAO), true],
      [keyOf(TABERU), true],
    ]);
    expect(pickScenes.mock.calls[0]?.[3]).toEqual({ mediaId: show.id, episode: 1 });
    expect(session.more).toBe(0);
    expect((await go(id, [], 1)).more).toBe(1);
    expect((await go(id, [keyOf(KAO)])).cards.map((card) => card.key)).toEqual([keyOf(TABERU)]);
  });

  it('asks a word without a line that serves as on any other day', async () => {
    await started(TABERU, KAO);
    const { id } = await watchEpisode(TestDataSource, reader.id, episode());
    pickScenes.mockResolvedValueOnce(scenesFor([keyOf(KAO)]));
    const { cards } = await go(id);
    expect(cards.map((card) => [card.key, card.byEar, card.scene !== null])).toEqual([
      [keyOf(KAO), true, true],
      [keyOf(TABERU), false, true],
    ]);
    expect(pickScenes.mock.calls.map((call) => call[3])).toEqual([{ mediaId: show.id, episode: 1 }, undefined]);
  });

  it('is gone over word by word, each one once', async () => {
    await started(TABERU, KAO);
    const { id } = await watchEpisode(TestDataSource, reader.id, episode());
    await saveReviews(TestDataSource, reader.id, [knew(KAO, Date.now() + 1000)]);
    expect((await go(id)).cards.map((card) => card.key)).toEqual([keyOf(TABERU)]);
  });

  it('gives no new words, and changes nothing of a deck that learns from it', async () => {
    await watchEpisode(TestDataSource, reader.id, episode());
    expect(await loadSources(TestDataSource, reader.id)).toEqual([]);

    const source = await seedSource(reader.id, episode());
    const { id } = await watchEpisode(TestDataSource, reader.id, episode());
    expect(id).not.toBe(source);
    expect(await loadSources(TestDataSource, reader.id)).toMatchObject([{ id: source, active: true }]);
  });

  it('said twice is still the first time, until it is an old one', async () => {
    await started(TABERU, KAO);
    await watchEpisode(TestDataSource, reader.id, episode());
    await TestDataSource.query(`UPDATE "StudySource" SET watched_at = now() - interval '1 day'`);
    await saveReviews(TestDataSource, reader.id, [knew(KAO, Date.now())]);
    expect(await watchEpisode(TestDataSource, reader.id, episode())).toMatchObject({ heard: 1 });

    await TestDataSource.query(`UPDATE "StudySource" SET watched_at = now() - interval '60 days'`);
    await TestDataSource.query(`UPDATE "StudyCard" SET last_review_at = now() - interval '1 minute'`);
    expect(await watchEpisode(TestDataSource, reader.id, episode())).toMatchObject({ heard: 2 });
  });

  it('counts the same words it goes over', async () => {
    // Said in it, but not a word to study: a name.
    search.mockResolvedValue({ aggregations: { words: { buckets: [{ key: KAO.id, doc_count: 1 }] } } });
    await started(TABERU, KAO);
    const { id, heard } = await watchEpisode(TestDataSource, reader.id, episode());
    expect([heard, (await go(id)).cards.length]).toEqual([1, 1]);
  });

  it('belongs to its reader, and must have been watched', async () => {
    await seedEpisodes(show.id, [2]);
    const { id } = await watchEpisode(TestDataSource, reader.id, episode());
    await expect(go(id, [], 12, other)).rejects.toThrow('not found');
    await expect(go(await seedSource(reader.id, episode(2)))).rejects.toThrow('not found');
  });
});
