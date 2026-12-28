import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  failed,
  KAO,
  keyOf,
  knew,
  NOMU,
  seedDeck,
  seedEpisodes,
  seedSource,
  seedTitle,
  seedWords,
  TABERU,
  type SeedWord,
} from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { Collection, CollectionVisibility } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { deleteDeck } from '@app/services/study/deckChanges';
import { loadGiving, wordsOfDeck } from '@app/services/study/newWords';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings } from '@app/services/study/settings';
import {
  describeSources,
  findTarget,
  isStudyWord,
  loadSources,
  resetStudySourceCaches,
  sourceWords,
} from '@app/services/study/sources';
import { getCachedUserVocabulary, setManualMark } from '@app/services/vocabulary/repository';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

/** A grammar expression no JLPT list has. */
const NODA: SeedWord = { id: 2084040, kana: ['のだ'], gloss: 'it is that…', pos: ['exp', 'aux-v'] };
const KININARU: SeedWord = { id: 1221700, kanji: ['気になる'], kana: ['きになる'], pos: ['exp', 'v5r'] };
const WATASHI: SeedWord = { id: 1311110, kanji: ['私'], kana: ['わたし'], pos: ['pn'], jlpt: 5 };
const WATAKUSHI: SeedWord = { id: 2842390, kanji: ['私'], kana: ['わたくし'], pos: ['pn'], jlpt: 5 };
const HINA: SeedWord = { id: 5_000_001, kana: ['ひな'], source: 'jmnedict', pos: ['fem'] };

let reader: User;
let other: User;

const saidByScenes = (...counts: Array<[SeedWord, number]>) =>
  search.mockResolvedValue({
    aggregations: { words: { buckets: counts.map(([word, doc_count]) => ({ key: word.id, doc_count })) } },
  });

async function wordSet(slug: string, rule: object, words: readonly SeedWord[]) {
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, $2::jsonb, $3::int[], $4)`,
    [slug, JSON.stringify(rule), words.map((word) => word.id), words.length],
  );
  resetWordSetCache();
}

const wordsOf = async (index = 0) => {
  const source = (await loadSources(TestDataSource, reader.id))[index];
  if (!source) throw new Error('No such source');
  return sourceWords(TestDataSource, source);
};

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  resetStudySourceCaches();
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  await seedWords([TABERU, NOMU, KAO, NODA, KININARU, WATASHI, WATAKUSHI, HINA]);
});

describe('which words make a card', () => {
  it.each([
    ['a noun', ['n'], false, true],
    ['a particle', ['prt'], false, false],
    ['a particle a JLPT list has', ['prt'], true, true],
    ['a grammar expression', ['exp', 'aux-v'], false, false],
    ['an expression that works as a verb', ['exp', 'v5r'], false, true],
    ['a suffix', ['n-suf'], false, false],
    ['a conjunction', ['conj'], false, false],
  ])('%s', (_, pos, jlpt, expected) => {
    expect(isStudyWord({ pos, jlpt, name: false })).toBe(expected);
  });

  it('no names of people', () => {
    expect(isStudyWord({ pos: ['n'], jlpt: false, name: true })).toBe(false);
  });
});

describe('the words of a list', () => {
  it('of the most common ones are the ones our scenes say, without grammar and names', async () => {
    saidByScenes([TABERU, 5], [KININARU, 9], [NODA, 900], [HINA, 300]);
    await wordSet('core-6000', { maxFrequencyRank: 6000 }, [TABERU, NOMU, KININARU, NODA, HINA]);
    await seedSource(reader.id, { kind: 'word_set', list: 'common-1000' });

    expect((await wordsOf()).ids).toEqual([KININARU.id, TABERU.id]);
  });

  it('of the most common ones are only as many as its name says, in the order our scenes say them', async () => {
    saidByScenes([TABERU, 5], [KININARU, 9], [NOMU, 7]);
    await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 5, 1, 90), ($2, 9, 1, 12), ($3, 7, 1, 40)`, [
      KININARU.id,
      TABERU.id,
      NOMU.id,
    ]);
    await wordSet('core-6000', { maxFrequencyRank: 6000 }, [KININARU, TABERU, NOMU]);
    const id = await seedSource(reader.id, { kind: 'word_set', list: 'common-1000' });
    expect(await loadSources(TestDataSource, reader.id)).toMatchObject([{ first: 1000 }]);

    await TestDataSource.query(`UPDATE "StudySource" SET first = 2 WHERE id = $1`, [id]);
    expect((await wordsOf()).ids).toEqual([NOMU.id, TABERU.id]);
  });

  it('about one thing are the ones that people use: the dictionary has hundreds more', async () => {
    saidByScenes([TABERU, 5], [NOMU, 9]);
    await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 5, 1, 90)`, [TABERU.id]);
    await wordSet('counters', { includePos: ['ctr'] }, [TABERU, NOMU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'counters' });

    expect((await wordsOf()).ids).toEqual([TABERU.id]);
  });

  it('of a JLPT list keep every word, the ones without scenes at the end', async () => {
    saidByScenes([TABERU, 5]);
    await wordSet('jlpt-n5', { jlptLevels: [5] }, [NOMU, TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });

    expect((await wordsOf()).ids).toEqual([TABERU.id, NOMU.id]);
  });

  it('teach 私 as わたし, though the subtitles count it as わたくし', async () => {
    saidByScenes([WATAKUSHI, 1200], [WATASHI, 24], [TABERU, 1210]);
    await wordSet('jlpt-n5', { jlptLevels: [5] }, [WATAKUSHI, WATASHI, TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });

    expect((await wordsOf()).ids).toEqual([WATASHI.id, TABERU.id]);
  });

  it('still work, by dictionary frequency, when the search is down', async () => {
    search.mockRejectedValue(new Error('no connection'));
    await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 5, 1, 90), ($2, 9, 1, 12)`, [
      TABERU.id,
      NOMU.id,
    ]);
    await wordSet('jlpt-n5', { jlptLevels: [5] }, [TABERU, NOMU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });

    expect((await wordsOf()).ids).toEqual([NOMU.id, TABERU.id]);
  });
});

describe('the words of a collection', () => {
  it('come scene by scene, each with the scene it was saved in', async () => {
    const { media, segments } = await seedTitle(['食べるのだ', '顔を食べる']);
    const [first, second] = segments.map((segment) => segment.id);
    const collection = await Collection.create({ name: 'Mine', userId: reader.id }).save();
    await TestDataSource.query(
      `INSERT INTO "CollectionSegment" (collection_id, segment_id, media_id, position) VALUES ($1, $2, $4, 1), ($1, $3, $4, 2)`,
      [collection.id, first, second, media.id],
    );
    search.mockResolvedValue({
      hits: {
        hits: [
          { _id: `${second}`, _source: { wordIds: [KAO.id, TABERU.id] } },
          { _id: `${first}`, _source: { wordIds: [TABERU.id, NODA.id] } },
        ],
      },
    });
    await seedSource(reader.id, { kind: 'collection', collection: collection.publicId });

    const words = await wordsOf();

    expect(words.ids).toEqual([TABERU.id, KAO.id]);
    expect(words.segments?.get(TABERU.id)).toBe(first);
    expect(words.segments?.get(KAO.id)).toBe(second);
  });

  it("are out of reach in another reader's private collection", async () => {
    const theirs = await Collection.create({ name: 'Theirs', userId: other.id }).save();
    const open = await Collection.create({
      name: 'Open',
      userId: other.id,
      visibility: CollectionVisibility.PUBLIC,
    }).save();

    await expect(seedSource(reader.id, { kind: 'collection', collection: theirs.publicId })).rejects.toThrow(
      'Collection not found',
    );
    await expect(seedSource(reader.id, { kind: 'collection', collection: open.publicId })).resolves.toBeGreaterThan(0);
  });
});

describe('a reader with many sources', () => {
  it('has their words worked out a few at a time', async () => {
    let going = 0;
    let most = 0;
    search.mockImplementation(async () => {
      most = Math.max(most, ++going);
      await new Promise((resolve) => setTimeout(resolve, 2));
      going--;
      return { aggregations: { words: { buckets: [] } } };
    });
    const { media } = await seedTitle([], 1);
    const episodes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    await seedEpisodes(media.id, episodes.slice(1));
    await seedDeck(
      reader.id,
      episodes.map((episode) => ({ kind: 'episode', media: media.publicId, episode })),
    );

    const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision);
    const views = await describeSources(TestDataSource, reader.id, vocabulary);

    expect(views.map((view) => view.episode)).toEqual(episodes);
    expect(search).toHaveBeenCalledTimes(10);
    expect(most).toBeLessThanOrEqual(4);
  });
});

describe("another reader's collection", () => {
  it('stops being a source when its owner makes it private, and is one again if they open it', async () => {
    const { media, segments } = await seedTitle(['食べる']);
    const collection = await Collection.create({
      name: 'Open',
      userId: other.id,
      visibility: CollectionVisibility.PUBLIC,
    }).save();
    await TestDataSource.query(
      `INSERT INTO "CollectionSegment" (collection_id, segment_id, media_id, position) VALUES ($1, $2, $3, 1)`,
      [collection.id, segments[0]?.id, media.id],
    );
    search.mockResolvedValue({ hits: { hits: [{ _id: `${segments[0]?.id}`, _source: { wordIds: [TABERU.id] } }] } });
    const decks = new Map<number, number>();
    for (const user of [reader, other]) {
      const { deck } = await seedDeck(user.id, [{ kind: 'collection', collection: collection.publicId }]);
      decks.set(user.id, deck);
    }
    /** What a reader gets from it: its name, and the words it would give them. */
    const seen = async (user: User) => {
      const vocabulary = await getCachedUserVocabulary(TestDataSource, user.id, user.vocabularyRevision);
      const settings = await loadStudySettings(TestDataSource, user.id);
      const giving = await loadGiving(TestDataSource, user.id, vocabulary, settings);
      const words = await wordsOfDeck(giving, decks.get(user.id) ?? 0, 'list', 5, new Set());
      return {
        names: (await describeSources(TestDataSource, user.id, vocabulary)).map((source) => source.collection?.name),
        words: words.map((word) => word.wordId),
      };
    };
    const change = (name: string, visibility: CollectionVisibility) =>
      Collection.update({ id: collection.id }, { name, visibility });
    expect(await seen(reader)).toEqual({ names: ['Open'], words: [TABERU.id] });

    await change('My diary', CollectionVisibility.PRIVATE);
    expect(await seen(reader)).toEqual({ names: [], words: [] });
    expect(await seen(other)).toEqual({ names: ['My diary'], words: [TABERU.id] });

    await change('Open again', CollectionVisibility.PUBLIC);
    expect(await seen(reader)).toEqual({ names: ['Open again'], words: [TABERU.id] });
  });
});

describe('what a source points to', () => {
  it('is the episode of a film as its episode, from wherever it is added', async () => {
    const { media } = await seedTitle(['映画']);
    const whole = { kind: 'media' as const, media: media.publicId };
    expect(await findTarget(TestDataSource, reader.id, whole)).toMatchObject({ kind: 'media', episode: null });
    // A series with one episode so far is not a film.
    await TestDataSource.query(`UPDATE "Media" SET airing_format = 'MOVIE', episode_count = 1 WHERE id = $1`, [
      media.id,
    ]);
    expect(await findTarget(TestDataSource, reader.id, whole)).toMatchObject({ kind: 'episode', episode: 1 });
  });

  it('is no list made to mark words, not to study them', async () => {
    await wordSet('archaic', { includeMisc: ['arch'] }, [TABERU]);

    await expect(seedSource(reader.id, { kind: 'word_set', list: 'archaic' })).rejects.toThrow('Unknown list');
  });
});

describe('progress through a source', () => {
  it('tells the words that are known, that come back after days and that are still to come', async () => {
    const { media } = await seedTitle([], 2);
    saidByScenes([TABERU, 5], [NOMU, 4], [KAO, 3], [KININARU, 2]);
    await seedSource(reader.id, { kind: 'episode', media: media.publicId, episode: 2 });
    await setManualMark(TestDataSource, reader.id, KAO.id, 1);
    // One in its first minutes is still to go, though a card has it.
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now()), failed(NOMU, Date.now())]);

    const [source] = await describeSources(
      TestDataSource,
      reader.id,
      await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision + 1),
    );

    expect(source).toMatchObject({
      kind: 'episode',
      episode: 2,
      active: true,
      words: { all: 4, total: 4, mature: 1, young: 1, left: 1 },
    });
  });

  it('is done with a word the reader took out of it, and has it still to come once the deck it was in is gone', async () => {
    const progress = async () => {
      const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision);
      return (await describeSources(TestDataSource, reader.id, vocabulary)).at(-1)?.words;
    };
    saidByScenes([TABERU, 5], [NOMU, 4]);
    await wordSet('jlpt-n5', {}, [TABERU, NOMU]);
    await wordSet('jlpt-n4', {}, [TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    const other = await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n4' }]);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now(), { sourceId: other.sources[0] })]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);

    expect(await progress()).toEqual({ all: 2, total: 2, mature: 1, young: 0, left: 1 });
    await deleteDeck(TestDataSource, reader.id, other.deck, { moveTo: null, lose: false });
    expect(await progress()).toEqual({ all: 2, total: 2, mature: 0, young: 0, left: 2 });
  });
});
