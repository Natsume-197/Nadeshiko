import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  EVERY_CARD,
  KAO,
  keyOf,
  NOMU,
  seedDeck,
  type SeedWord,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

const { pickScenes, search } = vi.hoisted(() => ({ pickScenes: vi.fn(), search: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { actOnCards } from '@app/services/study/actions';
import type { CardListing } from '@app/services/study/browse';
import { addCards } from '@app/services/study/cards';
import { browseCards, browseKeys, comingCard } from '@app/services/study/comingWords';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

/** A reader with two decks, each with a list: the first has 食べる, 飲む and やばい, the second 顔 and 食べる too. */
let reader: User;
let first: number;
let second: number;

const usual: CardListing = { ...EVERY_CARD, filter: 'next' };
/** The reader as a request brings them, who may have marked words since. */
const now = async (): Promise<User> => {
  const [{ revision }] = await TestDataSource.query(
    `SELECT vocabulary_revision AS revision FROM "User" WHERE id = $1`,
    [reader.id],
  );
  return Object.assign(reader, { vocabularyRevision: revision });
};
const browse = async (listing: Partial<CardListing> = {}, page = 1) =>
  browseCards(TestDataSource, await now(), { ...usual, ...listing }, page, 'en');
const words = async (listing: Partial<CardListing> = {}) => (await browse(listing)).cards.map((card) => card.headword);
const act = (action: Parameters<typeof actOnCards>[2], ...seeds: SeedWord[]) =>
  actOnCards(TestDataSource, reader.id, action, seeds.map(keyOf));

beforeEach(async () => {
  pickScenes.mockReset().mockResolvedValue(new Map());
  const said = [TABERU, NOMU, YABAI, KAO].map(({ id }, i) => ({ key: id, doc_count: 40 - i }));
  search.mockReset().mockResolvedValue({ aggregations: { words: { buckets: said } } });
  resetStudySourceCaches();
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  const seedList = async (slug: 'jlpt-n4' | 'jlpt-n5', seeds: SeedWord[]) => {
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], $3)`,
      [slug, seeds.map((word) => word.id), seeds.length],
    );
    resetWordSetCache();
    return (await seedDeck(reader.id, [{ kind: 'word_set', list: slug }])).deck;
  };
  // The last one made goes first.
  second = await seedList('jlpt-n5', [KAO, TABERU]);
  first = await seedList('jlpt-n4', [TABERU, NOMU, YABAI]);
});

describe('the words to come', () => {
  it('are the ones without a card, in the order they come, each in the first deck that has it', async () => {
    const { cards, counts, total } = await browse();
    expect(cards.map(({ headword, deck, standing, dueIn }) => [headword, deck, standing, dueIn])).toEqual([
      ['食べる', first, 'next', null],
      ['飲む', first, 'next', null],
      ['やばい', first, 'next', null],
      ['顔', second, 'next', null],
    ]);
    expect([total, counts.next, counts.all]).toEqual([4, 4, 0]);

    await addCards(TestDataSource, reader.id, [{ wordId: NOMU.id, reading: 'のむ', origin: 'list', deckId: first }]);
    expect(await words()).toEqual(['食べる', 'やばい', '顔']);
    expect(await words({ deck: second })).toEqual(['食べる', '顔']);
  });

  it('are counted beside the cards, whatever the list shows', async () => {
    await addCards(TestDataSource, reader.id, [{ wordId: NOMU.id, reading: 'のむ', origin: 'word' }]);
    const counted = async (listing: Partial<CardListing>) => {
      const { cards, counts } = await browse({ filter: 'all', ...listing });
      return [cards.length, counts.next];
    };
    expect(await counted({})).toEqual([1, 3]);
    expect(await counted({ deck: second })).toEqual([0, 2]);
    expect(await counted({ q: '顔' })).toEqual([0, 1]);
    expect(await counted({ from: 'word' })).toEqual([1, 3]);
    expect(await counted({ from: 'list', mark: 'slipping' })).toEqual([0, 3]);
  });

  it('can be the ones of one source, with the cards it gave', async () => {
    const [{ id: source }] = await TestDataSource.query(`SELECT id FROM "StudySource" WHERE deck_id = $1`, [second]);
    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', origin: 'list', deckId: second, sourceId: source },
      { wordId: NOMU.id, reading: 'のむ', origin: 'word' },
    ]);

    expect(await words({ source })).toEqual(['顔']);
    expect(await words({ source, filter: 'all' })).toEqual(['食べる']);
    expect((await browse({ source, filter: 'all' })).counts).toMatchObject({ all: 1, next: 1 });
    expect(await words({ source: source + 999 })).toEqual([]);
  });

  it('are found by what they say, what they mean and how they are typed', async () => {
    expect(await words({ q: '食' })).toEqual(['食べる']);
    expect(await words({ q: 'face' })).toEqual(['顔']);
    expect(await words({ q: 'nomu', kana: 'のむ' })).toEqual(['飲む']);
    expect(await words({ q: 'nothing' })).toEqual([]);
  });

  it('stop coming when the reader knows them or does not want them, and come back', async () => {
    await act('known', TABERU);
    await act('ignore', KAO);
    expect(await words()).toEqual(['飲む', 'やばい']);
    expect((await browse({ filter: 'all' })).counts).toMatchObject({ all: 1, known: 1, next: 2 });
    expect(await words({ filter: 'known' })).toEqual(['食べる']);

    await actOnCards(TestDataSource, reader.id, 'resume', [keyOf(TABERU)], { existing: true });
    await act('unmark', KAO);
    expect(await words()).toEqual(['食べる', '飲む', 'やばい', '顔']);
    expect((await browse({ filter: 'all' })).counts).toMatchObject({ all: 0, known: 0, next: 4 });
  });

  it('are selected all at once', async () => {
    expect(await browseKeys(TestDataSource, await now(), usual)).toEqual([TABERU, NOMU, YABAI, KAO].map(keyOf));
  });

  it('show the card they will have', async () => {
    const coming = await comingCard(TestDataSource, await now(), keyOf(TABERU), 'en');
    expect(coming).toMatchObject({
      standing: 'next',
      addedAt: null,
      reviews: [],
      card: { key: keyOf(TABERU), schedule: { state: 'new' }, word: { headword: '食べる' } },
    });
    expect(await comingCard(TestDataSource, await now(), `${TABERU.id}:ちがう:reading`, 'en')).toBeNull();
    expect(await comingCard(TestDataSource, await now(), 'nothing', 'en')).toBeNull();
  });
});
