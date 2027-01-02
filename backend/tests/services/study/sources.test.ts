import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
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

import { kanjiTarget } from '@brigadasos/nadeshiko-shared/study';
import { STARTER_LIST } from '@brigadasos/nadeshiko-shared/studyApi';
import { kanaCourse } from '@brigadasos/nadeshiko-shared/studyKana';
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
import { syncStudyVocabulary } from '@app/services/study/vocabulary';
import { getCachedUserVocabulary, setManualMark } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { INITIAL_WORD_SET_SEEDS, resetWordSetCache } from '@app/services/vocabulary/wordSets';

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

describe('words for a kanji course', () => {
  it('covers distinct readings within the selected course and keeps custom lists independent', async () => {
    await seedWords([
      { id: 101, kanji: ['月'], kana: ['つき'], rank: 100 },
      { id: 102, kanji: ['月'], kana: ['がつ'], pos: ['n-suf'], rank: 5 },
      { id: 103, kanji: ['今月'], kana: ['こんげつ'], rank: 200 },
      { id: 104, kanji: ['来月'], kana: ['らいげつ'], rank: 300 },
      { id: 105, kanji: ['一月'], kana: ['いちがつ'], rank: 400 },
      { id: 106, kanji: ['１月'], kana: ['いちがつ'], rank: 1 },
    ]);
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,on_readings,kun_readings)
      VALUES ('月',4,'{ゲツ,ガツ}','{つき}')`);
    await TestDataSource.query(`INSERT INTO dict.furigana(text,reading,source,segments) VALUES
      ('今月','こんげつ','jmdict-furigana','[{"text":"今","ruby":"こん"},{"text":"月","ruby":"げつ"}]'),
      ('来月','らいげつ','jmdict-furigana','[{"text":"来","ruby":"らい"},{"text":"月","ruby":"げつ"}]'),
      ('一月','いちがつ','jmdict-furigana','[{"text":"一","ruby":"いち"},{"text":"月","ruby":"がつ"}]')`);
    const words = async (previous?: string) =>
      (
        await sourceWords(TestDataSource, {
          kind: 'kanji',
          kanji: { name: 'course', characters: '月', unit: 'word', skill: 'both', previous },
          word_set_id: null,
          media_id: null,
          episode: null,
          text_id: null,
          collection_id: null,
          first: null,
        })
      ).ids;
    expect(await words('')).toEqual([101]);
    expect(await words('来一')).toEqual([101, 104, 105]);
    expect(await words()).toEqual([101, 103, 105]);

    // When scenes are indexed, prefer a contextual example over a bare dictionary card.
    resetStudySourceCaches();
    saidByScenes([{ id: 101, kana: ['つき'] }, 5], [{ id: 104, kana: ['らいげつ'] }, 2]);
    expect(await words()).toEqual([101, 104]);
    expect(await words('')).toEqual([101]);
  });

  it('orders components before compounds, avoids unseen-kanji ambushes, and deduplicates reading stems', async () => {
    await seedWords([
      { id: 200, kanji: ['もう一つ'], kana: ['もうひとつ'], pos: ['exp'], rank: 5 },
      { id: 201, kanji: ['一つ'], kana: ['ひとつ'], rank: 20 },
      { id: 202, kanji: ['木'], kana: ['き'], rank: 50 },
      { id: 203, kanji: ['日'], kana: ['ひ'], rank: 15 },
      { id: 204, kanji: ['本'], kana: ['ほん'], rank: 25 },
      { id: 205, kanji: ['目'], kana: ['め'], rank: 30 },
      { id: 206, kanji: ['見る'], kana: ['みる'], rank: 10 },
      { id: 207, kanji: ['見せる'], kana: ['みせる'], rank: 12 },
      { id: 208, kanji: ['見える'], kana: ['みえる'], rank: 14 },
      { id: 209, kanji: ['一見'], kana: ['いっけん'], rank: 120 },
      { id: 210, kanji: ['日本'], kana: ['にほん'], rank: 8 },
    ]);
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,on_readings,kun_readings) VALUES
      ('一',1,'{イチ}','{ひと.つ}'),
      ('木',4,'{ボク,モク}','{き}'),
      ('日',4,'{ニチ,ジツ}','{ひ}'),
      ('本',5,'{ホン}','{もと}'),
      ('目',5,'{モク}','{め}'),
      ('見',7,'{ケン}','{み.る,み.える,み.せる}')`);
    await TestDataSource.query(`INSERT INTO dict.kanji_component(character,components) VALUES
      ('本','{一,木}'),
      ('見','{目}')`);
    await TestDataSource.query(`INSERT INTO dict.furigana(text,reading,source,segments) VALUES
      ('一つ','ひとつ','jmdict-furigana','[{"text":"一","ruby":"ひと"},{"text":"つ"}]'),
      ('見る','みる','jmdict-furigana','[{"text":"見","ruby":"み"},{"text":"る"}]'),
      ('見せる','みせる','jmdict-furigana','[{"text":"見","ruby":"み"},{"text":"せる"}]'),
      ('見える','みえる','jmdict-furigana','[{"text":"見","ruby":"み"},{"text":"える"}]'),
      ('一見','いっけん','jmdict-furigana','[{"text":"一","ruby":"いっ"},{"text":"見","ruby":"けん"}]'),
      ('日本','にほん','jmdict-furigana','[{"text":"日","ruby":"に"},{"text":"本","ruby":"ほん"}]')`);

    const { ids } = await sourceWords(TestDataSource, {
      kind: 'kanji',
      // Pass compounds before their components to verify topological reordering.
      kanji: { name: 'Kanken 10級', characters: '見本日一木目', unit: 'word', skill: 'writing', previous: '' },
      word_set_id: null,
      media_id: null,
      episode: null,
      text_id: null,
      collection_id: null,
      first: null,
    });

    // Components precede compounds built from them: 木 and 一 before 本, 目 before 見.
    expect(ids.indexOf(202)).toBeLessThan(ids.indexOf(204));
    expect(ids.indexOf(201)).toBeLessThan(ids.indexOf(204));
    expect(ids.indexOf(205)).toBeLessThan(ids.indexOf(206));

    // Wave 1 introduces each kanji cleanly before Wave 2 compounds (zero unseen-kanji ambushes).
    expect(ids.indexOf(203)).toBeLessThan(ids.indexOf(210));
    expect(ids.indexOf(204)).toBeLessThan(ids.indexOf(210));
    expect(ids.indexOf(201)).toBeLessThan(ids.indexOf(209));
    expect(ids.indexOf(206)).toBeLessThan(ids.indexOf(209));

    // Stem deduplication avoids 見る/見せる/見える spam and picks on'yomi 一見 instead.
    expect(ids).toContain(206);
    expect(ids).toContain(209);
    expect(ids).not.toContain(200);
    expect(ids).not.toContain(207);
    expect(ids).not.toContain(208);
  });

  it('falls back to a direct character card when a kanji has no eligible dictionary word', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,on_readings,kun_readings,meanings_en)
      VALUES ('且',5,'{ショ}','{か.つ}','{moreover}')`);
    const idsFor = async (skill: 'writing' | 'recognition' | 'both') =>
      (
        await sourceWords(TestDataSource, {
          kind: 'kanji',
          kanji: { name: 'Kanken 準2級', characters: '且', unit: 'word', skill, previous: '' },
          word_set_id: null,
          media_id: null,
          episode: null,
          text_id: null,
          collection_id: null,
          first: null,
        })
      ).ids;

    expect(await idsFor('writing')).toEqual([kanjiTarget('且', 'writing')]);
    expect(await idsFor('recognition')).toEqual([kanjiTarget('且', 'recognition')]);
    expect(await idsFor('both')).toEqual([kanjiTarget('且', 'writing'), kanjiTarget('且', 'recognition')]);
  });

  it('builds homophone practice sets pairing words that share the same kana reading', async () => {
    await seedWords([
      { id: 301, kanji: ['木'], kana: ['き'], rank: 100 },
      { id: 302, kanji: ['気'], kana: ['き'], rank: 80 },
      { id: 303, kanji: ['会う'], kana: ['あう'], rank: 150 },
      { id: 304, kanji: ['合う'], kana: ['あう'], rank: 160 },
      { id: 305, kanji: ['山'], kana: ['やま'], rank: 120 },
    ]);
    const { ids } = await sourceWords(TestDataSource, {
      kind: 'kanji',
      kanji: { name: 'Homophones', characters: '会合山', unit: 'homophones', skill: 'writing', previous: '木気' },
      word_set_id: null,
      media_id: null,
      episode: null,
      text_id: null,
      collection_id: null,
      first: null,
    });
    // Only 会う/合う uses a kanji from characters ('会合山'); 山 has no homophone; 木/気 is only in previous.
    expect(ids).toEqual([303, 304]);
  });
});

describe('a kana course', () => {
  it('teaches a row, then words of only the kana taught until then, writing a row after reading it', async () => {
    const AOI: SeedWord = { id: 9_100_001, kana: ['あおい'], gloss: 'blue', pos: ['adj-i'], rank: 300 };
    const IKU: SeedWord = { id: 9_100_002, kana: ['いく'], gloss: 'to go', pos: ['v5k-s'], rank: 100 };
    const SAKE: SeedWord = { id: 9_100_003, kana: ['さけ'], gloss: 'salmon', rank: 50 };
    const KEKI: SeedWord = { id: 9_100_004, kana: ['ケーキ'], gloss: 'cake', rank: 400 };
    await seedWords([AOI, IKU, SAKE, KEKI]);
    const course = async (characters: string, skill: 'recognition' | 'both') =>
      (
        await sourceWords(TestDataSource, {
          kind: 'kanji',
          kanji: { name: 'Hiragana', unit: 'kana', characters, skill },
          word_set_id: null,
          media_id: null,
          episode: null,
          text_id: null,
          collection_id: null,
          first: null,
        })
      ).ids;
    const read = (row: string) => Array.from(row, (kana) => kanjiTarget(kana, 'recognition'));
    const write = (row: string) => Array.from(row, (kana) => kanjiTarget(kana, 'writing'));

    expect(await course('あいうえおかきくけこ', 'recognition')).toEqual([
      ...read('あいうえお'),
      AOI.id,
      ...read('かきくけこ'),
      IKU.id,
    ]);
    expect(await course('あいうえお', 'both')).toEqual([...read('あいうえお'), AOI.id, ...write('あいうえお')]);
    // Katakana words need ー, which a course has before their row.
    expect(await course('カキクケコ', 'recognition')).toEqual(read('カキクケコ'));
    expect(await course('ーカキクケコ', 'recognition')).toEqual([...read('カキクケコ'), KEKI.id]);
    // A pair is a card of its own.
    expect(await course('きゃきゅきょ', 'recognition')).toEqual(
      ['きゃ', 'きゅ', 'きょ'].map((pair) => kanjiTarget(pair, 'recognition')),
    );
  });

  it('has the first words early in a whole script, however many better ones come later', async () => {
    const AOI: SeedWord = { id: 9_100_001, kana: ['あおい'], gloss: 'blue', pos: ['adj-i'], rank: 19_000 };
    const later = Array.from(
      'さしすせそたちつてとなにぬねのはひふへほ',
      (kana, i): SeedWord => ({
        id: 9_100_100 + i,
        kana: [`${kana}ん`],
        gloss: kana,
        rank: 10 + i,
      }),
    );
    await seedWords([AOI, ...later]);
    await seedSource(reader.id, {
      kind: 'kanji',
      kanji: { name: 'Hiragana', unit: 'kana', characters: kanaCourse('hiragana'), skill: 'recognition' },
    });
    const [source] = await loadSources(TestDataSource, reader.id);
    const ids = [...(await sourceWords(TestDataSource, source as never)).ids];
    expect(ids.slice(0, 6)).toEqual([...Array.from('あいうえお', (kana) => kanjiTarget(kana, 'recognition')), AOI.id]);
    expect(ids.filter((id) => id < 0)).toHaveLength(104);
  });
});

describe('the words of a list', () => {
  /** Decks of before can have so many of the most common words. */
  async function seedCommon(first: number, words: readonly SeedWord[]) {
    await wordSet('counters', { includePos: ['ctr'] }, []);
    await wordSet('core-6000', { maxFrequencyRank: 6000 }, words);
    const id = await seedSource(reader.id, { kind: 'word_set', list: 'counters' });
    await TestDataSource.query(
      `UPDATE "StudySource" SET first = $2, word_set_id = (SELECT id FROM "WordSet" WHERE slug = 'core-6000')
        WHERE id = $1`,
      [id, first],
    );
  }

  it('of the most common ones are the ones our scenes say, without grammar and names', async () => {
    saidByScenes([TABERU, 5], [KININARU, 9], [NODA, 900], [HINA, 300]);
    await seedCommon(1000, [TABERU, NOMU, KININARU, NODA, HINA]);

    expect((await wordsOf()).ids).toEqual([KININARU.id, TABERU.id]);
  });

  it('of the most common ones are only as many as its name says, in the order our scenes say them', async () => {
    saidByScenes([TABERU, 5], [KININARU, 9], [NOMU, 7]);
    await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 5, 1, 90), ($2, 9, 1, 12), ($3, 7, 1, 40)`, [
      KININARU.id,
      TABERU.id,
      NOMU.id,
    ]);
    await seedCommon(2, [KININARU, TABERU, NOMU]);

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

  it('of the first words keep the order they were given, also of those without scenes', async () => {
    saidByScenes([TABERU, 5], [KININARU, 900]);
    const { rule } = INITIAL_WORD_SET_SEEDS.find(({ slug }) => slug === STARTER_LIST)!;
    await wordSet(STARTER_LIST, rule, [NOMU, TABERU, KININARU]);
    await seedSource(reader.id, { kind: 'word_set', list: STARTER_LIST });

    expect((await wordsOf()).ids).toEqual([NOMU.id, TABERU.id, KININARU.id]);
  });

  it('are made for a database that does not have them yet', async () => {
    await seedWords([{ id: 1577100, kanji: ['何'], kana: ['なに'], pos: ['pn'] }]);
    await wordSet('jlpt-n5', { jlptLevels: [5] }, [TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: STARTER_LIST });

    // Of the ones that this dictionary has, the first in our list.
    expect((await wordsOf()).ids.slice(0, 2)).toEqual([WATASHI.id, 1577100]);
    expect(await TestDataSource.query(`SELECT slug FROM "WordSet" ORDER BY id`)).toEqual([
      { slug: 'jlpt-n5' },
      { slug: STARTER_LIST },
    ]);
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
    const views = await describeSources(TestDataSource, reader, vocabulary);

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
      const giving = await loadGiving(TestDataSource, user, vocabulary, settings);
      const words = await wordsOfDeck(giving, decks.get(user.id) ?? 0, 'list', 5, new Set());
      return {
        names: (await describeSources(TestDataSource, user, vocabulary)).map((source) => source.collection?.name),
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

  it('is no list made to mark words, nor one that only decks of before have', async () => {
    await wordSet('archaic', { includeMisc: ['arch'] }, [TABERU]);
    await wordSet('core-6000', { maxFrequencyRank: 6000 }, [TABERU]);

    for (const list of ['archaic', 'core-6000', 'common-2000'])
      await expect(seedSource(reader.id, { kind: 'word_set', list })).rejects.toThrow('Unknown list');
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
      reader,
      await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision + 1),
    );

    expect(source).toMatchObject({
      kind: 'episode',
      episode: 2,
      active: true,
      words: { all: 4, total: 4, known: 1, mature: 0, young: 1, left: 1, out: 0 },
    });
  });

  it('tells the words that were learned on a card from the ones that were known without it', async () => {
    const words = async () => {
      await syncStudyVocabulary(TestDataSource, reader.id);
      const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, Date.now());
      return (await describeSources(TestDataSource, reader, vocabulary)).at(-1)?.words;
    };
    await wordSet('jlpt-n5', {}, [TABERU, NOMU, KAO, KININARU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - DAY), knew(NOMU, Date.now() - DAY)]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 30 WHERE word_id = $1`, [TABERU.id]);
    await setManualMark(TestDataSource, reader.id, NOMU.id, VOCAB_STATE.KNOWN);
    await setManualMark(TestDataSource, reader.id, KAO.id, VOCAB_STATE.IGNORED);
    expect(await words()).toEqual({ all: 4, total: 4, known: 1, mature: 1, young: 0, left: 1, out: 1 });

    // Said not to know, it is not learned either, however long its card waits.
    await setManualMark(TestDataSource, reader.id, TABERU.id, VOCAB_STATE.UNKNOWN);
    expect(await words()).toEqual({ all: 4, total: 4, known: 1, mature: 0, young: 1, left: 1, out: 1 });
    // And said to know, it is one of those, as in the list of cards.
    await setManualMark(TestDataSource, reader.id, TABERU.id, VOCAB_STATE.KNOWN);
    expect(await words()).toEqual({ all: 4, total: 4, known: 2, mature: 0, young: 0, left: 1, out: 1 });
  });

  it('goes by the last answers at once, though the vocabulary of the reader hears of them minutes later', async () => {
    const LONG = 'interval_days = 30, state = 2';
    const words = async () => {
      const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, Date.now());
      const [source] = await describeSources(TestDataSource, reader, vocabulary);
      const { known, mature, young, left } = source?.words ?? {};
      return { known, mature, young, left };
    };
    /** As now, and as it is once their vocabulary knows. */
    const nowAndLater = async () => {
      const now = await words();
      await syncStudyVocabulary(TestDataSource, reader.id);
      expect(await words()).toEqual(now);
      return now;
    };
    const setCard = (word: SeedWord, set: string) =>
      TestDataSource.query(`UPDATE "StudyCard" SET ${set} WHERE word_id = $1`, [word.id]);
    await wordSet('jlpt-n5', {}, [TABERU, NOMU, KAO, KININARU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - DAY), knew(NOMU, Date.now() - DAY)]);
    expect(await nowAndLater()).toEqual({ known: 0, mature: 0, young: 2, left: 2 });

    await setCard(TABERU, LONG);
    await setCard(NOMU, LONG);
    expect(await nowAndLater()).toEqual({ known: 0, mature: 2, young: 0, left: 2 });
    // One is failed.
    await saveReviews(TestDataSource, reader.id, [failed(TABERU, Date.now())]);
    expect(await nowAndLater()).toEqual({ known: 0, mature: 1, young: 1, left: 2 });
    // They say that they do not know the other one, until they answer it again.
    await setManualMark(TestDataSource, reader.id, NOMU.id, VOCAB_STATE.UNKNOWN);
    expect(await nowAndLater()).toEqual({ known: 0, mature: 0, young: 2, left: 2 });
    await setCard(NOMU, `${LONG}, last_review_at = now() + interval '1 minute'`);
    expect(await nowAndLater()).toEqual({ known: 0, mature: 1, young: 1, left: 2 });
    // What they say that they know is not learned here, however its card goes.
    await setManualMark(TestDataSource, reader.id, TABERU.id, VOCAB_STATE.KNOWN);
    await setCard(TABERU, LONG);
    expect(await nowAndLater()).toEqual({ known: 1, mature: 1, young: 0, left: 2 });
  });

  it('leaves to another app what was answered there after the last time here', async () => {
    const at = Date.now();
    await wordSet('jlpt-n5', {}, [TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, at - DAY)]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 30 WHERE word_id = $1`, [TABERU.id]);
    await TestDataSource.query(
      `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states, observed_at)
       VALUES ($1, 'anki', $2::int[], $3::smallint[], $4::bigint[])`,
      [reader.id, [TABERU.id], [VOCAB_STATE.LEARNING], [at]],
    );
    await syncStudyVocabulary(TestDataSource, reader.id);
    const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, at);
    const [source] = await describeSources(TestDataSource, reader, vocabulary);
    expect(source?.words).toMatchObject({ mature: 0, young: 1 });
  });

  it('offers no word again that they study in another app, or have there as new or paused', async () => {
    await wordSet('jlpt-n5', {}, [TABERU, NOMU, KAO, KININARU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    await TestDataSource.query(
      `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states) VALUES ($1, 'anki', $2::int[], $3::smallint[])`,
      [
        reader.id,
        [TABERU, NOMU, KAO, KININARU].map(({ id }) => id),
        [VOCAB_STATE.YOUNG, VOCAB_STATE.LEARNING, VOCAB_STATE.NEW, VOCAB_STATE.SUSPENDED],
      ],
    );
    const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, Date.now());
    const [source] = await describeSources(TestDataSource, reader, vocabulary);
    expect(source?.words).toMatchObject({ known: 0, mature: 0, young: 2, left: 0 });
  });

  it('is done with a word the reader took out of it, and has it still to come once the deck it was in is gone', async () => {
    const progress = async () => {
      const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision);
      return (await describeSources(TestDataSource, reader, vocabulary)).at(-1)?.words;
    };
    saidByScenes([TABERU, 5], [NOMU, 4]);
    await wordSet('jlpt-n5', {}, [TABERU, NOMU]);
    await wordSet('jlpt-n4', {}, [TABERU]);
    await seedSource(reader.id, { kind: 'word_set', list: 'jlpt-n5' });
    const other = await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n4' }]);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now(), { sourceId: other.sources[0] })]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);

    expect(await progress()).toEqual({ all: 2, total: 2, known: 0, mature: 0, young: 0, left: 1, out: 1 });
    await deleteDeck(TestDataSource, reader.id, other.deck, { moveTo: null, lose: false });
    expect(await progress()).toEqual({ all: 2, total: 2, known: 0, mature: 0, young: 0, left: 2, out: 0 });
  });
});
