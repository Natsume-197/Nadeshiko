import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SOURCE_OPTIONS,
  type NewSource,
  type SourceOptions,
  type StudySourceTarget,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { knew, seedDeck, seedTitle, seedWords, type SeedWord, subtitles } from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
const corpus = vi.hoisted(() => vi.fn());
const timeline = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  titleCorpus: corpus,
  episodeTimeline: timeline,
}));

import { addSources, countSources, updateSource } from '@app/services/study/deckChanges';
import { loadByDeck } from '@app/services/study/decks';
import { loadGiving, wordsOfDeck } from '@app/services/study/newWords';
import { understoodShow } from '@app/services/study/opens';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { chosenOptions, readSourceOptions } from '@app/services/study/sourceOptions';
import { describeSources, resetStudySourceCaches } from '@app/services/study/sources';
import { getCachedUserVocabulary, setManualMark } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

const word = (id: number, kana: string, more: Partial<SeedWord> = {}): SeedWord => ({ id, kana: [kana], ...more });
const [A, B, C, D, E] = [
  word(101, 'あ', { kanji: ['亜'], rank: 30 }),
  word(102, 'い', { kanji: ['井'], rank: 10, pos: ['v1'] }),
  word(103, 'う', { pos: ['adv', 'n'] }),
  word(104, 'え', { kanji: ['絵'], rank: 20 }),
  word(105, 'お', { rank: 40, pos: ['v5r', 'vi'] }),
] as const;

let reader: User;
let show: Awaited<ReturnType<typeof seedTitle>>['media'];
/** The deck that learns from what a test adds. */
let deck: number;

/** What the subtitles of the show say, a sentence a line. */
function says(...sentences: SeedWord[][]) {
  const said = subtitles(sentences);
  search.mockImplementation(said.search);
  corpus.mockImplementation(said.corpus);
  timeline.mockImplementation(said.timeline);
}
const vocabulary = async () => {
  await reader.reload();
  return getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision ?? 0);
};
const settings = (options: Partial<StudyOptions> = {}) =>
  updateStudySettings(TestDataSource, reader.id, { timeZone: 'UTC', dayStartHour: 0, options });
const add = async (target: StudySourceTarget): Promise<number> => {
  const [id] = await addSources(TestDataSource, reader.id, deck, [{ target, options: null }]);
  return id ?? 0;
};
/** Chooses which words of a source come, in place of what was chosen before. */
const choose = (id: number, options: Partial<SourceOptions>) =>
  updateSource(TestDataSource, reader.id, id, { active: null, options: readSourceOptions(options).options });
const next = async (limit: number, holds: readonly SeedWord[] = []) => {
  const how = await loadStudySettings(TestDataSource, reader.id);
  const { newOrder } = (await loadByDeck(TestDataSource, reader.id, how)).settingsOf(deck).options;
  const giving = await loadGiving(TestDataSource, reader, await vocabulary(), how);
  const words = await wordsOfDeck(giving, deck, newOrder, limit, new Set(ids(...holds)));
  return words.map(({ wordId }) => wordId);
};
const views = async () => describeSources(TestDataSource, reader, await vocabulary());
const count = async (...sources: NewSource[]) =>
  countSources(
    TestDataSource,
    reader,
    await vocabulary(),
    sources.map(({ options, ...target }) => ({
      target: target as StudySourceTarget,
      options: readSourceOptions(options ?? {}).options,
    })),
  );
const ids = (...words: readonly SeedWord[]) => words.map(({ id }) => id);
/** Some of what a show can do is part of Plus. */
const hasPlus = async (has: boolean) => {
  await User.update(reader.id, { tierId: has ? 'plus' : 'free' });
  await reader.reload();
};
const know = (one: SeedWord) => setManualMark(TestDataSource, reader.id, one.id, VOCAB_STATE.KNOWN);
const episode = () => ({ kind: 'episode' as const, media: show.publicId, episode: 1 });
async function list(slug: string, words: readonly SeedWord[]) {
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], $3)`,
    [slug, ids(...words), words.length],
  );
  resetWordSetCache();
}

beforeEach(async () => {
  resetStudySourceCaches();
  ({ regular: reader } = (await seedCoreFixtures()).users);
  await hasPlus(true);
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  await seedWords([A, B, C, D, E]);
  ({ media: show } = await seedTitle());
  ({ deck } = await seedDeck(reader.id));
  await settings();
  says([C, A, B], [D, A, B], [E], [E], [E], [A]);
});

describe('the options of a source', () => {
  const read = (options: object) => readSourceOptions(options).options;

  it('are read without the ones that make no sense', () => {
    const good = { what: 'times', amount: 2, order: 'story', kanjiOnly: true, without: ['noun'] };
    expect(readSourceOptions(good)).toEqual({ options: { ...DEFAULT_SOURCE_OPTIONS, ...good }, valid: true });
    expect(readSourceOptions({ ...good, order: 'loud', colour: 'red' })).toEqual({
      options: { ...DEFAULT_SOURCE_OPTIONS, ...good, order: DEFAULT_SOURCE_OPTIONS.order },
      valid: false,
    });
    for (const bad of [null, [], 'story', { amount: -1 }, { amount: 1.5 }, { without: ['noun', 'noun'] }]) {
      expect(readSourceOptions(bad).valid).toBe(false);
    }
  });

  it('leave out whether to write the words, which a page from before may still send', () => {
    expect(readSourceOptions({ practice: 'writing', kanjiOnly: true })).toEqual({
      options: { ...DEFAULT_SOURCE_OPTIONS, kanjiOnly: true },
      valid: true,
    });
  });

  it('have the usual amount, and only where there is one', () => {
    expect(read({})).toEqual(DEFAULT_SOURCE_OPTIONS);
    expect(read({ what: 'all', amount: 9, skip: 3 })).toMatchObject({ amount: 0, skip: 0 });
    expect(read({ what: 'cover' })).toMatchObject({ amount: 80 });
    expect(read({ what: 'cover', amount: 200, skip: 5 })).toMatchObject({ amount: 100, skip: 0 });
    // Some are left, however many are skipped.
    expect(read({ what: 'common', amount: 10, skip: 10 })).toMatchObject({ amount: 10, skip: 9 });
  });

  it('are kept when they are not the usual ones', () => {
    expect(chosenOptions(read({}))).toEqual({});
    expect(chosenOptions(read({ what: 'story', without: ['verb'] }))).toEqual({
      what: 'story',
      amount: 500,
      without: ['verb'],
    });
  });
});

describe('the words of a source', () => {
  it.each([
    ['an episode', episode],
    ['a whole show', () => ({ kind: 'media' as const, media: show.publicId })],
  ])('come in the order the reader wants (%s)', async (_, target) => {
    const source = await add(target());
    // What opens the most sentences.
    expect(await next(2)).toEqual(ids(E, A));
    await choose(source, { order: 'story' });
    expect(await next(5)).toEqual(ids(C, A, B, D, E));
    expect(await next(2, [C])).toEqual(ids(A, B));
    await choose(source, { order: 'said' });
    expect((await next(3)).slice(0, 2).toSorted()).toEqual(ids(A, E));

    await choose(source, { order: 'random' });
    const once = await next(5);
    expect(once.toSorted()).toEqual(ids(A, B, C, D, E));
    expect(await next(5)).toEqual(once);
  });

  it('come in the usual order when the show cannot be read', async () => {
    const source = await add({ kind: 'media', media: show.publicId });
    await choose(source, { order: 'story' });
    corpus.mockRejectedValue(new Error('no connection'));
    expect((await next(5)).toSorted()).toEqual(ids(A, B, C, D, E));
  });

  it.each<[string, Partial<SourceOptions>, SeedWord[]]>([
    ['said a few times', { what: 'times', amount: 2 }, [A, B, E]],
    ['among the most common', { what: 'common', amount: 30 }, [A, B, D]],
    ['among the most common, without the first ones', { what: 'common', amount: 30, skip: 10 }, [A, D]],
    ['that come up first', { what: 'story', amount: 3 }, [A, B, C]],
    ['that come up first, without the first one', { what: 'story', amount: 3, skip: 1 }, [A, B]],
    ['with kanji', { kanjiOnly: true }, [A, B, D]],
    ['of some kinds', { without: ['verb'] }, [A, C, D]],
    // Each word is of the kind that the dictionary says first.
    ['of others', { without: ['noun'] }, [B, C, E]],
    ['with all that at once', { what: 'story', amount: 3, kanjiOnly: true, without: ['verb'] }, [A, D]],
  ])('can be only the ones %s', async (_, options, wanted) => {
    const source = await add(episode());
    await choose(source, options);
    expect((await next(9)).toSorted()).toEqual(ids(...wanted));
    expect(await views()).toMatchObject([{ words: { all: 5, total: wanted.length, left: wanted.length } }]);
  });

  it('stop at the share of the sentences the reader wants to understand', async () => {
    says(...Array.from({ length: 7 }, () => [A]), [B], [C], [D]);
    const source = await add(episode());
    await choose(source, { what: 'cover', amount: 70 });
    expect(await next(9)).toEqual(ids(A));
    await choose(source, { what: 'cover', amount: 80 });
    expect(await next(9)).toHaveLength(2);

    await know(A);
    await choose(source, { what: 'cover', amount: 70 });
    expect(await next(9)).toEqual([]);
    expect(await views()).toMatchObject([
      { options: { what: 'cover', amount: 70 }, words: { all: 4, total: 1, known: 1, mature: 0, left: 0 } },
    ]);
  });

  it('are all of them when without the ones left out they never understand so much', async () => {
    const source = await add(episode());
    // Without C the sentence it is in stays closed: five of six are left.
    await choose(source, { what: 'cover', amount: 80, without: ['adverb'] });
    expect((await next(9)).toSorted()).toEqual(ids(A, B, D, E));
    await choose(source, { what: 'cover', amount: 60, without: ['adverb'] });
    expect((await next(9)).toSorted()).toEqual(ids(A, E));
    await choose(source, { what: 'cover', amount: 90, without: ['adverb'] });
    expect((await next(9)).toSorted()).toEqual(ids(A, B, D, E));
  });
});

describe('without Plus', () => {
  beforeEach(() => hasPlus(false));

  it('a show gives what it says most first, until its reader has Plus', async () => {
    says([A], [B], [B], [B], [C, D, E], [C, D]);
    const source = await add(episode());
    const words = await next(5);
    expect([words[0], words.slice(1, 3).toSorted()]).toEqual([B.id, ids(C, D)]);
    await choose(source, { order: 'story' });
    expect(await next(5)).toEqual(ids(A, B, C, D, E));

    await choose(source, {});
    await hasPlus(true);
    // A opens a sentence by itself, and C and D only one between them.
    expect(await next(2)).toEqual(ids(B, A));
  });

  it('understanding so much takes the words that are said most, and fewer of them with Plus', async () => {
    // C and D are said most, but always with a word that they miss; A and B open a sentence each time.
    says([A], [A], [B], [C, D, E], [C, D, E], [C, D, E]);
    const source = await add(episode());
    await choose(source, { what: 'cover', amount: 50 });
    expect((await next(9)).toSorted()).toEqual(ids(C, D, E));
    const options = { what: 'cover', amount: 50, order: 'usual' };
    expect(await views()).toMatchObject([{ options, words: { all: 5, total: 3, left: 3 } }]);
    const asked = { ...episode(), options: { ...DEFAULT_SOURCE_OPTIONS, what: 'cover' as const, amount: 50 } };
    expect(await count(asked)).toMatchObject({ sources: [{ total: 3, understood: 0 }] });

    await hasPlus(true);
    expect((await next(9)).toSorted()).toEqual(ids(A, B));
    expect(await count(asked)).toMatchObject({ sources: [{ total: 2, understood: 0 }] });
    // With another order first, it is the ones said most again.
    await choose(source, { what: 'cover', amount: 50, order: 'story' });
    expect(await next(9)).toEqual(ids(C, D, E));
  });

  it('what they understand already counts, and a word left out closes its sentences', async () => {
    says([A], [B], [B], [C, D], [C, D]);
    const source = await add(episode());
    await know(B);
    await choose(source, { what: 'cover', amount: 40 });
    expect(await next(9)).toEqual([]);
    await choose(source, { what: 'cover', amount: 80 });
    expect((await next(9)).toSorted()).toEqual(ids(C, D));
    // Without C, only A is left to open one.
    await choose(source, { what: 'cover', amount: 60, without: ['adverb'] });
    expect(await next(9)).toContain(A.id);
    expect(await next(9)).not.toContain(C.id);
  });

  it('a list goes on as it was', async () => {
    await list('jlpt-n5', [B, C, D]);
    await add({ kind: 'word_set', list: 'jlpt-n5' });
    const free = await next(3);
    await hasPlus(true);
    expect(await next(3)).toEqual(free);
  });
});

describe('counting the words of some sources before they are added', () => {
  const options = DEFAULT_SOURCE_OPTIONS;

  it('says how many there are of each kind, and how many the options leave', async () => {
    await know(A);
    const { sources, total, left } = await count({ ...episode(), options: { ...options, without: ['verb'] } });
    expect(sources).toMatchObject([
      { all: 5, total: 3, left: 2, known: 1, kinds: { noun: 2, verb: 2, adverb: 1, other: 0 }, understood: null },
    ]);
    expect([total, left]).toEqual([3, 2]);
  });

  it('counts a word of two of them once, and one that they study or that waits on a card as not left', async () => {
    await list('jlpt-n5', [A, B]);
    const both = [episode(), { kind: 'word_set' as const, list: 'jlpt-n5' }];
    expect(await count(...both)).toMatchObject({ sources: [{ total: 5 }, { total: 2 }], total: 5, left: 5 });
    await saveReviews(TestDataSource, reader.id, [knew(A, Date.now(), { deckId: deck })]);
    expect(await count(...both)).toMatchObject({
      sources: [
        { left: 4, known: 0 },
        { left: 1, known: 0 },
      ],
      total: 5,
      left: 4,
    });
  });

  it('says how much of a show they understand already when they choose how much they want', async () => {
    await know(E);
    const source = { ...episode(), options: { ...options, what: 'cover' as const, amount: 70 } };
    expect(await count(source)).toMatchObject({ sources: [{ understood: 50 }] });
    expect(await count(episode())).toMatchObject({ sources: [{ understood: null }] });
  });

  it('says what every share of a show would take, the same as when it is asked for', async () => {
    says(...Array.from({ length: 7 }, () => [A]), [B, E], [C, D], [D]);
    await know(E);
    await saveReviews(TestDataSource, reader.id, [knew(D, Date.now(), { deckId: deck })]);
    const whole = { kind: 'media' as const, media: show.publicId };
    for (const chosen of [{}, { order: 'said' as const }, { without: ['adverb' as const] }]) {
      const ask = async (amount: number) =>
        (await count({ ...whole, options: { ...options, ...chosen, what: 'cover', amount } })).sources[0];
      const cover = (await ask(80))?.cover;
      expect([cover?.total.length, cover?.left.length]).toEqual([101, 101]);
      for (const share of [1, 10, 11, 70, 80, 81, 90, 99, 100]) {
        const one = await ask(share);
        expect([share, cover?.now, cover?.total[share], cover?.left[share]]).toEqual([
          share,
          one?.understood,
          one?.total,
          one?.left,
        ]);
      }
      // The sentences were stored when they were read, so it is there before they choose a share.
      expect((await count({ ...whole, options: { ...options, ...chosen } })).sources[0]).toMatchObject({
        understood: null,
        cover,
      });
    }
  });

  it('says that it waits for the sentences of a show, and counts them once they are read', async () => {
    const whole = { kind: 'media' as const, media: show.publicId };
    const source = { ...whole, options: { ...options, what: 'cover' as const, amount: 50 } };
    corpus.mockRejectedValueOnce(new Error('no connection'));
    const [waiting] = (await count(source)).sources;
    expect(waiting).toMatchObject({ waiting: true, total: 5, understood: null });
    expect(waiting?.cover).toBeUndefined();
    const [read] = (await count(source)).sources;
    expect(read).toMatchObject({ total: 1, left: 1, understood: 0 });
    expect(read?.waiting).toBeUndefined();
  });
});

describe('how much of a show is understood after its next words', () => {
  const understood = async () =>
    understoodShow(TestDataSource, reader.id, await vocabulary(), { mediaId: show.id, episode: 1 });

  it('goes up with the words that open the most of it', async () => {
    expect(await understood()).toEqual({ now: 0, soon: { words: 5, share: 100 } });
    await know(E);
    expect(await understood()).toEqual({ now: 50, soon: { words: 4, share: 100 } });
    const many = Array.from({ length: 51 }, (_, i) => word(200 + i, `あ${i}`));
    await seedWords(many);
    resetStudySourceCaches();
    says(...many.slice(0, 50).map((one) => [one]), ...Array.from({ length: 50 }, () => many.slice(50)));
    ({ media: show } = await seedTitle());
    expect(await understood()).toEqual({ now: 0, soon: { words: 50, share: 99 } });
  });
});

describe('the new words of several sources', () => {
  /** Two lists in one deck. Our scenes say A and E most, then B. */
  let first: number;
  beforeEach(async () => {
    await list('jlpt-n5', [B, C, D]);
    await list('jlpt-n4', [A, E]);
    first = await add({ kind: 'word_set', list: 'jlpt-n5' });
    await add({ kind: 'word_set', list: 'jlpt-n4' });
  });

  it('come from the first one until it ends', async () => {
    expect((await next(4)).slice(0, 3).toSorted()).toEqual(ids(B, C, D));
  });

  it('come from each in turn, first from the one that has given fewest today', async () => {
    await settings({ newOrder: 'turns' });
    const from = (words: number[]) => words.map((id) => (ids(A, E).includes(id) ? 2 : 1));
    expect(from(await next(5))).toEqual([1, 2, 1, 2, 1]);
    // What the page holds had its turn.
    expect(from(await next(2, [B]))).toEqual([2, 1]);

    await saveReviews(TestDataSource, reader.id, [
      knew(B, Date.now(), { sourceId: first }),
      knew(C, Date.now(), { sourceId: first }),
    ]);
    expect(from(await next(3))).toEqual([2, 2, 1]);
  });

  it('come by how often our scenes say them, whatever the source and its own order', async () => {
    await settings({ newOrder: 'common' });
    await choose(first, { order: 'random' });
    const words = await next(5);
    expect(words.slice(0, 2).toSorted()).toEqual(ids(A, E));
    expect(words[2]).toBe(B.id);
  });

  it('come from all of them at random, always the same way', async () => {
    // Each deck has its own order. With the five words alone, one in ten had a list after the other by chance.
    const more = Array.from({ length: 50 }, (_, i) => word(200 + i, `あ${i}`));
    await seedWords(more);
    await list('jlpt-n3', more);
    await add({ kind: 'word_set', list: 'jlpt-n3' });
    await settings({ newOrder: 'random' });

    const words = await next(55);
    expect(words.toSorted()).toEqual(ids(A, B, C, D, E, ...more));
    expect(await next(55)).toEqual(words);
    expect(words.slice(0, 5).toSorted()).not.toEqual(ids(A, B, C, D, E));
  });
});
