import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SOURCE_OPTIONS, type NewSource, type StudySourceTarget } from '@brigadasos/nadeshiko-shared/studyApi';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  KAO,
  keyOf,
  knew,
  NOMU,
  seedAnkiDeck,
  seedDeck,
  seedTitle,
  seedWords,
  type SeedWord,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { actOnCards, changeDeck } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import {
  addSources,
  clearDeleted,
  createDeck,
  deckForSaved,
  deleteDeck,
  orderDecks,
  orderSources,
  removeSource,
  restoreDeck,
  restoreSource,
  updateDeck,
  updateSource,
} from '@app/services/study/deckChanges';
import { loadDecks } from '@app/services/study/decks';
import { saveReviews } from '@app/services/study/reviews';
import { readSourceOptions } from '@app/services/study/sourceOptions';
import { loadSources, resetStudySourceCaches, wordStandings } from '@app/services/study/sources';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { syncStudyVocabulary } from '@app/services/study/vocabulary';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

let reader: User;
let other: User;
let now: number;

const N5: NewSource = { kind: 'word_set', list: 'jlpt-n5' };
const N4: NewSource = { kind: 'word_set', list: 'jlpt-n4' };
const decks = () => loadDecks(TestDataSource, reader.id);
const sources = () => loadSources(TestDataSource, reader.id);
const add = (deck: number, ...targets: StudySourceTarget[]) =>
  addSources(
    TestDataSource,
    reader.id,
    deck,
    targets.map((target) => ({ target, options: null })),
  );
const remove = (deck: number, moveTo: number | null = null) =>
  deleteDeck(TestDataSource, reader.id, deck, { moveTo, lose: false });
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);
/** The cards of the reader: in which deck each is, and whether it was taken out. */
const cards = async (): Promise<Record<string, [number | null, boolean]>> => {
  const rows: Array<{ word_id: number; deck_id: number | null; out: boolean }> = await TestDataSource.query(
    `SELECT word_id, deck_id, removed_at IS NOT NULL AS out FROM "StudyCard" WHERE user_id = $1`,
    [reader.id],
  );
  const nameOf = new Map([TABERU, NOMU, KAO, YABAI].map((word) => [word.id, word.kana[0] ?? '']));
  return Object.fromEntries(rows.map(({ word_id, deck_id, out }) => [nameOf.get(word_id) ?? '', [deck_id, out]]));
};
/** What a source would do with a word. */
const standing = async (word: SeedWord) => {
  await syncStudyVocabulary(TestDataSource, reader.id);
  await reader.reload();
  const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision ?? 0);
  return (await wordStandings(TestDataSource, reader.id, vocabulary))(word.id);
};
/** What was taken away until now went that many days before. */
const daysPass = (days: number) =>
  TestDataSource.query(
    `WITH decks AS (UPDATE "StudyDeck" SET removed_at = removed_at - $1 * interval '1 day'),
          cards AS (UPDATE "StudyCard" SET removed_at = removed_at - $1 * interval '1 day')
     UPDATE "StudySource" SET removed_at = removed_at - $1 * interval '1 day'`,
    [days],
  );

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  resetStudySourceCaches();
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  for (const slug of ['jlpt-n5', 'jlpt-n4']) {
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], 2)`,
      [slug, [TABERU.id, NOMU.id]],
    );
  }
  resetWordSetCache();
  now = Date.now();
});

describe('making a deck', () => {
  it('puts what it learns from in the order it is given, with the options of each one', async () => {
    const { deck } = await seedDeck(
      reader.id,
      [{ ...N4, options: { ...DEFAULT_SOURCE_OPTIONS, order: 'random' } }, N5],
      {
        name: 'Exams',
        settings: { newPerDay: 5 },
      },
    );
    expect(await decks()).toEqual([{ id: deck, name: 'Exams', own: { newPerDay: 5 }, ankiDeckId: null }]);
    expect(await sources()).toMatchObject([
      { deck_id: deck, active: true, options: { order: 'random' } },
      { deck_id: deck, active: true, options: DEFAULT_SOURCE_OPTIONS },
    ]);
  });

  it('makes none when something of it is not there', async () => {
    await expect(seedDeck(reader.id, [N5, { kind: 'text', text: 1 }])).rejects.toThrow('Text not found');
    expect(await decks()).toEqual([]);
  });

  it('has a limit', async () => {
    await TestDataSource.query(
      `INSERT INTO "StudyDeck" (user_id, name, settings) SELECT $1, 'Deck', '{}' FROM generate_series(1, 100)`,
      [reader.id],
    );
    await expect(seedDeck(reader.id)).rejects.toThrow('At most 100');
  });

  it('gives the same thing to two decks, each with its options', async () => {
    await seedDeck(reader.id, [N5]);
    await seedDeck(reader.id, [{ ...N5, options: { ...DEFAULT_SOURCE_OPTIONS, kanjiOnly: true } }]);
    expect((await sources()).map(({ options }) => options.kanjiOnly)).toEqual([true, false]);
  });
});

describe('changing a deck', () => {
  it('changes its name and what it decides for itself, a part at a time', async () => {
    const { deck } = await seedDeck(reader.id, [], { settings: { newPerDay: 5, order: 'random' } });
    const change = (patch: Parameters<typeof updateDeck>[3]) => updateDeck(TestDataSource, reader.id, deck, patch);
    await change({ own: { retention: 0.8 }, usual: ['order'] });
    expect(await decks()).toMatchObject([{ name: 'Deck', own: { newPerDay: 5, retention: 0.8 } }]);
    await change({ name: 'Mine', own: {}, usual: [] });
    expect(await decks()).toMatchObject([{ name: 'Mine', own: { newPerDay: 5, retention: 0.8 } }]);
  });

  it('is only for its reader', async () => {
    const { deck } = await seedDeck(other.id);
    const change = updateDeck(TestDataSource, reader.id, deck, { own: {}, usual: [] });
    await expect(change).rejects.toThrow('Deck not found');
    await expect(remove(deck)).rejects.toThrow('Deck not found');
    await expect(add(deck, { kind: 'word_set', list: 'jlpt-n5' })).rejects.toThrow('Deck not found');
  });
});

describe('the order of the decks', () => {
  const make = async (userId: number) => (await seedDeck(userId, [N5])).deck;
  const order = async (...first: number[]) => {
    await orderDecks(TestDataSource, reader.id, first);
    return (await decks()).map(({ id }) => id);
  };

  it('is the one that the reader puts, and their words come in it', async () => {
    const [a, b, c] = [await make(reader.id), await make(reader.id), await make(reader.id)];
    expect((await decks()).map(({ id }) => id)).toEqual([c, b, a]);
    expect(await order(a, c, b)).toEqual([a, c, b]);
    expect((await sources()).map(({ deck_id }) => deck_id)).toEqual([a, c, b]);
    // One that the page did not know about goes after the ones it knew.
    expect(await order(b)).toEqual([b, a, c]);
  });

  it('has a new deck first, and one that comes back where it was', async () => {
    const [a, b, c] = [await make(reader.id), await make(reader.id), await make(reader.id)];
    await order(a, b, c);
    await remove(b);
    await restoreDeck(TestDataSource, reader.id, b, null);
    const d = await make(reader.id);
    expect((await decks()).map(({ id }) => id)).toEqual([d, a, b, c]);
  });

  it('is not changed by who has other decks', async () => {
    const [theirs, last] = [await make(other.id), await make(other.id)];
    const mine = await make(reader.id);
    expect(await order(theirs, mine)).toEqual([mine]);
    expect((await loadDecks(TestDataSource, other.id)).map(({ id }) => id)).toEqual([last, theirs]);
  });
});

describe('the sources of a deck', () => {
  it('are added at the end, and one that is there is not added again', async () => {
    const { deck, sources: first } = await seedDeck(reader.id, [N5]);
    await updateSource(TestDataSource, reader.id, first[0] ?? 0, { active: false, options: null });
    const ids = await add(deck, { kind: 'word_set', list: 'jlpt-n4' }, { kind: 'word_set', list: 'jlpt-n5' });
    expect(ids).toEqual([expect.any(Number), first[0]]);
    expect(await sources()).toMatchObject([
      { id: first[0], active: true },
      { id: ids[0], active: true },
    ]);
  });

  it('of kanji are the same one under another name, with each character once', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,on_readings,kun_readings)
      VALUES ('日',4,'{ニチ}','{ひ}'), ('月',4,'{ゲツ}','{つき}') ON CONFLICT DO NOTHING`);
    const kanji = (name: string): StudySourceTarget => ({
      kind: 'kanji',
      kanji: { name, characters: '日月日', skill: 'writing' },
    });
    const { deck } = await seedDeck(reader.id, []);
    const [first] = await add(deck, kanji('Mine'));
    expect(await add(deck, kanji('Renamed'))).toEqual([first]);
    expect(await sources()).toMatchObject([{ id: first, kanji: { name: 'Renamed', characters: '日月' } }]);
  });

  it('change their options and keep them when they stop', async () => {
    const { sources: ids } = await seedDeck(reader.id, [N5]);
    const change = (active: boolean | null, options: object | null) =>
      updateSource(TestDataSource, reader.id, ids[0] ?? 0, {
        active,
        options: options && readSourceOptions(options).options,
      });
    await change(null, { what: 'times', amount: 5 });
    await change(false, null);
    expect(await sources()).toMatchObject([{ active: false, options: { what: 'times', amount: 5 } }]);
    await change(true, {});
    expect(await sources()).toMatchObject([{ active: true, options: DEFAULT_SOURCE_OPTIONS }]);
  });

  it('go in the order that the reader puts them', async () => {
    const { media } = await seedTitle(['食べる']);
    const { deck, sources: ids } = await seedDeck(reader.id, [N5, N4, { kind: 'media', media: media.publicId }]);
    const [a, b, c] = ids as [number, number, number];
    const order = async (...first: number[]) => {
      await orderSources(TestDataSource, reader.id, deck, first);
      return (await sources()).map(({ id }) => id);
    };
    expect(await order(c, a, b)).toEqual([c, a, b]);
    // One that the page did not know about goes after the ones it knew.
    expect(await order(b)).toEqual([b, c, a]);
  });

  it('are taken away and come back as they were, also when they are added again', async () => {
    const { deck, sources: ids } = await seedDeck(reader.id, [N5, N4]);
    const [a = 0, b = 0] = ids;
    await updateSource(TestDataSource, reader.id, a, {
      active: null,
      options: readSourceOptions({ kanjiOnly: true }).options,
    });
    await removeSource(TestDataSource, reader.id, a);
    expect(await sources()).toMatchObject([{ id: b }]);
    await expect(removeSource(TestDataSource, reader.id, a)).rejects.toThrow('not found');
    await restoreSource(TestDataSource, reader.id, a);
    expect(await sources()).toMatchObject([{ id: a, options: { kanjiOnly: true } }, { id: b }]);

    await removeSource(TestDataSource, reader.id, a);
    expect(await add(deck, { kind: 'word_set', list: 'jlpt-n5' })).toEqual([a]);
    expect(await sources()).toMatchObject([{ id: b }, { id: a, options: { kanjiOnly: true } }]);
    // It is there already.
    await restoreSource(TestDataSource, reader.id, a);
    expect(await sources()).toHaveLength(2);
  });

  it('leave their cards in the deck when they are taken away', async () => {
    const { deck, sources: ids } = await seedDeck(reader.id, [N5]);
    await save(knew(TABERU, now, { sourceId: ids[0] }));
    await removeSource(TestDataSource, reader.id, ids[0] ?? 0);
    expect(await cards()).toEqual({ たべる: [deck, false] });
  });

  it('have a limit in all the decks that are there', async () => {
    const { deck } = await seedDeck(reader.id, [N5]);
    const { media } = await seedTitle();
    const episodes = (from: number, to: number) =>
      TestDataSource.query(
        `INSERT INTO "StudySource" (user_id, deck_id, kind, position, media_id, episode)
         SELECT $1, $2, 'episode', n, $3, n FROM generate_series($4::int, $5::int) n`,
        [reader.id, deck, media.id, from, to],
      );
    const show: StudySourceTarget = { kind: 'media', media: media.publicId };
    const withPlus = () => addSources(TestDataSource, reader.id, deck, [{ target: show, options: null }], true);
    await episodes(101, 148);
    await add(deck, { kind: 'word_set', list: 'jlpt-n4' });
    await expect(add(deck, show)).rejects.toThrow('At most 50');
    await expect(withPlus()).resolves.toHaveLength(1);
    // Without Plus again: they keep the 51, and can still make an empty deck.
    await expect(seedDeck(reader.id)).resolves.toMatchObject({ sources: [] });
    expect(await sources()).toHaveLength(51);
    await episodes(201, 349);
    await expect(withPlus()).rejects.toThrow('At most 200');
    await remove(deck);
    await expect(seedDeck(reader.id, [N4])).resolves.toMatchObject({ sources: [expect.any(Number)] });
  });
});

describe('deleting a deck', () => {
  /** It has 食べる, known for a long time, and 飲む, just begun. 顔 was taken out of it before. */
  let deck: number;
  beforeEach(async () => {
    const made = await seedDeck(reader.id, [N5], { name: 'Exams' });
    deck = made.deck;
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 90 * DAY, { sourceId: made.sources[0] })));
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 60 WHERE word_id = $1`, [TABERU.id]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(KAO)]);
    await daysPass(1);
  });

  it('stops its cards: the words they know stay known, and another deck can teach the others again', async () => {
    expect([await standing(TABERU), await standing(NOMU), await standing(KAO)]).toEqual(['mature', 'young', 'out']);
    expect(await remove(deck)).toEqual({ anki: null });
    expect(await decks()).toEqual([]);
    expect(await sources()).toEqual([]);
    expect(await cards()).toEqual({ たべる: [deck, true], のむ: [deck, true], かお: [deck, true] });
    expect([await standing(TABERU), await standing(NOMU), await standing(KAO)]).toEqual(['known', 'left', 'left']);
  });

  it('is taken back with all that went with it, and nothing else', async () => {
    await remove(deck);
    await restoreDeck(TestDataSource, reader.id, deck, null);
    expect(await decks()).toMatchObject([{ id: deck, name: 'Exams' }]);
    expect(await sources()).toHaveLength(1);
    expect(await cards()).toEqual({ たべる: [deck, false], のむ: [deck, false], かお: [deck, true] });
    await expect(restoreDeck(TestDataSource, reader.id, deck, null)).rejects.toThrow('Deck not found');
  });

  it('leaves out of that what was taken away before', async () => {
    const [source] = await sources();
    await removeSource(TestDataSource, reader.id, source?.id ?? 0);
    await daysPass(1);
    await remove(deck);
    await restoreDeck(TestDataSource, reader.id, deck, null);
    expect(await sources()).toEqual([]);
  });

  it('moves its cards to another one, from where they come back', async () => {
    const { deck: into } = await seedDeck(reader.id, [], { name: 'Mine' });
    const dates = () => TestDataSource.query(`SELECT word_id, due_at, state, reps FROM "StudyCard" ORDER BY word_id`);
    const before = await dates();
    await remove(deck, into);
    expect(await cards()).toEqual({ たべる: [into, false], のむ: [into, false], かお: [deck, true] });
    expect(await dates()).toEqual(before);

    await addCards(TestDataSource, reader.id, [{ wordId: YABAI.id, reading: 'やばい', origin: 'word', deckId: into }]);
    await restoreDeck(TestDataSource, reader.id, deck, null);
    expect(await cards()).toEqual({
      たべる: [deck, false],
      のむ: [deck, false],
      かお: [deck, true],
      やばい: [into, false],
    });
  });

  it('needs another deck that is there for that', async () => {
    const { deck: theirs } = await seedDeck(other.id);
    await expect(remove(deck, deck)).rejects.toThrow('another deck');
    await expect(remove(deck, theirs)).rejects.toThrow('Deck not found');
    expect(await decks()).toHaveLength(1);
  });

  it('is for good a month later, and what they learned stays', async () => {
    await remove(deck);
    await daysPass(29);
    await clearDeleted(TestDataSource);
    await restoreDeck(TestDataSource, reader.id, deck, null);

    await remove(deck);
    await daysPass(31);
    await clearDeleted(TestDataSource);
    await expect(restoreDeck(TestDataSource, reader.id, deck, null)).rejects.toThrow('Deck not found');
    expect(await cards()).toEqual({ たべる: [null, true], のむ: [null, true], かお: [null, true] });
    expect([await standing(TABERU), await standing(NOMU)]).toEqual(['known', 'left']);
  });

  it('lets go of the deck of their Anki that was in it, which goes on only there', async () => {
    await seedAnkiDeck(reader.id, [{ word: YABAI, state: 2, days: 9 }]);
    const [mining] = await decks();
    expect(mining).toMatchObject({ name: 'Mining', ankiDeckId: expect.any(Number) });
    expect(await remove(mining?.id ?? 0)).toEqual({ anki: 'Mining' });
    expect(await TestDataSource.query(`SELECT 1 FROM "AnkiDeck"`)).toEqual([]);
    expect(await decks()).toMatchObject([{ id: deck }]);
  });
});

describe('the deck for a word that the reader saves', () => {
  const saved = async (asked: number | null = null) =>
    (await deckForSaved(TestDataSource, reader.id, asked, 'My words')).id;

  it('is one of its own while there is none for that, and the same one after it', async () => {
    await seedDeck(reader.id, [N5]);
    const made = await saved();
    expect(await decks()).toMatchObject([{ id: made, name: 'My words' }, { name: 'Deck' }]);
    expect(await saved()).toBe(made);
  });

  it('is the one of the last word they saved, or the one they ask for', async () => {
    const { deck: shows, sources: ids } = await seedDeck(reader.id, [N5]);
    const { deck: mine } = await seedDeck(reader.id);
    const word = { wordId: YABAI.id, reading: 'やばい', origin: 'scene' as const };
    await addCards(TestDataSource, reader.id, [{ ...word, deckId: shows }]);
    expect(await saved()).toBe(shows);
    expect(await saved(mine)).toBe(mine);
    // A word that a list gave is not one that they saved.
    await changeDeck(TestDataSource, reader.id, [keyOf(YABAI)], mine);
    await save(knew(TABERU, now, { sourceId: ids[0] }));
    expect(await saved()).toBe(mine);
  });

  it('is no deck of somebody else, nor one that is gone', async () => {
    await expect(saved((await seedDeck(other.id)).deck)).rejects.toThrow('Deck not found');
    const { deck } = await seedDeck(reader.id);
    await remove(deck);
    expect(await saved()).not.toBe(deck);
  });
});

it('a deck has a name of eighty letters at most', async () => {
  const name = '長'.repeat(100);
  await createDeck(TestDataSource, reader.id, { name, settings: {}, sources: [] });
  expect((await decks())[0]?.name).toBe('長'.repeat(80));
});
