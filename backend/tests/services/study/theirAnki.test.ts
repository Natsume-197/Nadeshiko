import { beforeEach, describe, expect, it, vi } from 'vitest';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ListenWords } from '@brigadasos/nadeshiko-shared/studyApi';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  type AnkiWord,
  type AnswerInAnki,
  DAY,
  dayInAnki,
  EVERY_CARD,
  failed,
  KAO,
  keyOf,
  knew,
  MINUTE,
  NOMU,
  seedAnkiDeck,
  seedAnkiLog,
  seedDeck,
  type SeedWord,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

const { search, pickScenes } = vi.hoisted(() => ({ search: vi.fn(), pickScenes: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { loadWords, reviewDecks, saveWords, wordsFromDecks } from '@app/services/anki/decks';
import { actOnCards, changeDeck } from '@app/services/study/actions';
import { ankiCardDetail, type CardListing, listCardKeys, listCards } from '@app/services/study/browse';
import { addCards, studiedWords } from '@app/services/study/cards';
import { browseCards } from '@app/services/study/comingWords';
import { wordsToListen } from '@app/services/study/listen';
import { wordsForEar } from '@app/services/study/listening';
import { saveReviews } from '@app/services/study/reviews';
import type { SceneRequest } from '@app/services/study/scenes';
import { nextStudyCards } from '@app/services/study/session';
import { loadStudySettings, saveStudySettings } from '@app/services/study/settings';
import { describeSources, resetStudySourceCaches } from '@app/services/study/sources';
import { latestAnswers, studyCalendar, studyHistory, studyStats, wordsKnown } from '@app/services/study/stats';
import { studySummary } from '@app/services/study/summary';
import { daysOf } from '@app/services/study/waiting';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

const NANI: SeedWord = { id: 1577100, kanji: ['何'], kana: ['なに', 'なん'], gloss: 'what' };
let reader: User;
let other: User;
let now: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const today = () => studyDayOf(now, 'UTC', 4);
/** When a review comes back, as the list of the deck has it: in the middle of a day. */
const dueOn = (day: number) => studyDayStart(day, 'UTC', 4) + DAY / 2;
const summary = async () => studySummary(TestDataSource, reader, await settings());
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);
/** Saves words by hand in a deck of their own. */
const add = async (...words: SeedWord[]) => {
  const { deck: deckId } = await seedDeck(reader.id, [], { name: 'Mine' });
  return addCards(
    TestDataSource,
    reader.id,
    words.map((word) => ({ wordId: word.id, reading: word.kana[0] as string, origin: 'word' as const, deckId })),
  );
};
/** The deck here that has the cards of one of their Anki. */
const deckHere = async (ankiDeckId: number): Promise<number> => {
  const [row] = await TestDataSource.query(`SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1`, [ankiDeckId]);
  return row.id;
};
/** What comes in a session here, with no deck of Anki in it. */
const dealt = async () =>
  (await nextStudyCards(TestDataSource, reader, await settings(), { have: [], limit: 12, locale: 'en' })).cards.map(
    ({ word }) => word.headword,
  );
const deck = (words: AnkiWord[], more?: Parameters<typeof seedAnkiDeck>[2]) => seedAnkiDeck(reader.id, words, more);
const log = (id: number, answers: AnswerInAnki[]) => seedAnkiLog(reader.id, id, answers);
/** An answer given here to a card of a deck of Anki, on its way there or already with a number of its history. */
const answeredHere = async (
  deckId: number,
  card: number,
  at: number,
  more: { row?: number; refused?: 'gone' } = {},
) => {
  const [{ id }] = await TestDataSource.query(
    `INSERT INTO "AnkiReview" (user_id, client_id, deck_id, card_id, rating, reviewed_at, interval, duration_ms, row_id, refused)
     VALUES ($1, gen_random_uuid(), $2, $3, 3, $4, 5, 2000, $5, $6) RETURNING client_id AS id`,
    [reader.id, deckId, card, new Date(at), more.row ?? null, more.refused ?? null],
  );
  return id as string;
};
const list = (more: Partial<CardListing> = {}) =>
  listCards(TestDataSource, reader.id, { ...EVERY_CARD, ...more }, 1, 'en');
const listed = async (more: Partial<CardListing> = {}) => (await list(more)).cards.map(({ headword }) => headword);
const setStatus = (status: string) =>
  TestDataSource.query(`UPDATE "AnkiDeck" SET status = $2 WHERE user_id = $1`, [reader.id, status]);

/** A deck that learns from a list with these words. */
async function wordList(...words: SeedWord[]) {
  search.mockResolvedValue({
    aggregations: { words: { buckets: words.map(({ id }, i) => ({ key: id, doc_count: 100 - i })) } },
  });
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count)
     VALUES ('jlpt-n5', 'N5', '{"jlptLevels":[5]}', $1::int[], $2)`,
    [words.map(({ id }) => id), words.length],
  );
  resetWordSetCache();
  return (await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n5' }])).deck;
}

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  pickScenes.mockReset().mockResolvedValue(new Map());
  resetStudySourceCaches();
  resetWordSetCache();
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI, NANI]);
  now = Date.now();
});

describe('a word that is in both', () => {
  /** Reviews of yesterday, back today. */
  const due = async (...words: SeedWord[]) => {
    await save(...words.map((word) => knew(word, now - 3 * DAY)));
    await TestDataSource.query(
      `UPDATE "StudyCard" SET state = 2, interval_days = 2, due_at = now() - interval '1 hour' WHERE word_id = ANY($1)`,
      [words.map(({ id }) => id)],
    );
  };

  it('is asked in Anki, and here again when the deck stops', async () => {
    await due(TABERU, NOMU);
    await deck([{ word: TABERU, state: 2, days: 30 }]);

    expect(await dealt()).toEqual(['飲む']);
    expect((await summary()).counts.due).toBe(1);
    for (const status of ['paused', 'blocked', 'asked']) {
      await setStatus(status);
      expect((await dealt()).toSorted(), status).toEqual(['食べる', '飲む'].toSorted());
    }
    await setStatus('ready');
    expect(await dealt()).toEqual(['飲む']);
  });

  it('is asked here while it has begun here and not there, or is suspended there', async () => {
    await due(TABERU, NOMU);
    await deck([{ word: TABERU }, { word: NOMU, state: 2, days: 30, suspended: true }]);

    expect((await dealt()).toSorted()).toEqual(['食べる', '飲む'].toSorted());
  });

  it('waits for its turn in Anki when it is new in both', async () => {
    await add(TABERU, NOMU);
    await deck([{ word: TABERU }, { word: NOMU, suspended: true }]);

    expect(await dealt()).toEqual(['飲む']);
    expect(await summary()).toMatchObject({ saved: 1, counts: { newLeft: 1 } });
  });

  it('can still be practised by ear, on another day than it is read there', async () => {
    await due(TABERU);
    await TestDataSource.query(
      `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, interval_days, due_at, last_review_at, added_from)
       VALUES ($1, $2, $3, 1, 2, 3, now() - interval '1 hour', now() - interval '3 days', 'word')`,
      [reader.id, TABERU.id, TABERU.kana[0]],
    );
    await deck([{ word: TABERU, state: 2, days: 30 }]);
    const dates = (dueIn: number, seenAgo: number) =>
      TestDataSource.query(`UPDATE "AnkiEntry" SET due_at = $1, last_review_at = $2`, [
        new Date(dueOn(today() + dueIn)),
        new Date(now - seenAgo * DAY),
      ]);

    await dates(30, 9);
    expect((await summary()).counts.due).toBe(1);
    await dates(0, 9);
    expect((await summary()).counts.due).toBe(0);
    await dates(30, 0);
    expect((await summary()).counts.due).toBe(0);
  });

  it('can begin to be practised by ear', async () => {
    await due(TABERU, NOMU, KAO);
    await TestDataSource.query(
      `UPDATE "StudyCard" SET interval_days = 30, due_at = now() + interval '9 days', last_review_at = now() - interval '21 days'`,
    );
    await deck([
      { word: TABERU, state: 2, days: 30, dueAt: dueOn(today() + 9), last: now - 21 * DAY },
      { word: NOMU, state: 2, days: 30, dueAt: dueOn(today()), last: now - 30 * DAY },
    ]);

    // 飲む is read today in Anki.
    const words = await wordsForEar(
      TestDataSource,
      reader.id,
      await settings(),
      new Date(today() * DAY + 4 * 60 * MINUTE).toISOString(),
      5,
    );
    expect(words.map(({ wordId }) => wordId).toSorted()).toEqual([TABERU.id, KAO.id].toSorted());
  });

  it('takes no place of the day here when it is answered there', async () => {
    await saveStudySettings(TestDataSource, reader.id, { newPerDay: 1, options: { maxReviews: 1 } });
    await due(NOMU, KAO);
    const deckId = await wordList(YABAI);
    await changeDeck(TestDataSource, reader.id, [NOMU, KAO].map(keyOf), deckId);
    // 食べる began today in Anki and 飲む came back there. Both are here too, where their answers came.
    await save(knew(TABERU, now - MINUTE, { deckId }), knew(NOMU, now - MINUTE));
    await TestDataSource.query(`UPDATE "StudyReview" SET origin = 1 WHERE reviewed_at > now() - interval '1 hour'`);
    expect((await summary()).counts).toMatchObject({ due: 0, newDone: 1, newLeft: 0 });

    await deck([
      { word: TABERU, state: 1 },
      { word: NOMU, state: 2, days: 30, dueAt: now + 9 * DAY, last: now - MINUTE },
    ]);
    expect((await summary()).counts).toMatchObject({ due: 1, newDone: 0, newLeft: 1 });
    expect((await dealt()).toSorted()).toEqual(['顔', 'やばい'].toSorted());
  });

  it('is only for its reader', async () => {
    await due(TABERU);
    await seedAnkiDeck(other.id, [{ word: TABERU, state: 2, days: 30 }]);

    expect(await dealt()).toEqual(['食べる']);
  });
});

describe('the new words of a list', () => {
  it('leave out what the deck has, begun or not', async () => {
    await wordList(TABERU, NOMU, KAO, YABAI);
    await deck([{ word: TABERU, state: 1 }, { word: NOMU }, { word: YABAI, suspended: true }]);

    expect(await dealt()).toEqual(['顔', 'やばい']);
    const vocabulary = await getCachedUserVocabulary(TestDataSource, reader.id, reader.vocabularyRevision ?? 0);
    const [source] = await describeSources(TestDataSource, reader.id, vocabulary);
    // One in its first minutes there, and one that waits for its turn, are still to go: neither is left for the list.
    expect(source?.words).toEqual({ all: 4, total: 4, known: 0, mature: 0, young: 1, left: 2, out: 0 });
    // The words to come are the same ones, with the number that the page says.
    const { cards, counts } = await browseCards(TestDataSource, reader, { ...EVERY_CARD, filter: 'next' }, 1, 'en');
    expect(cards.map(({ headword }) => headword)).toEqual(['顔', 'やばい']);
    expect(counts.next).toBe(2);
    expect((await browseCards(TestDataSource, reader, EVERY_CARD, 1, 'en')).counts.next).toBe(2);
  });

  it('come again when the deck stops', async () => {
    await wordList(TABERU, NOMU);
    await deck([{ word: TABERU }, { word: NOMU, state: 2, days: 3 }], { status: 'paused' });

    expect(await dealt()).toEqual(['食べる', '飲む']);
  });
});

describe('the list of cards', () => {
  it('has the words of the deck with the ones here, each once', async () => {
    await save(knew(TABERU, now - DAY), knew(KAO, now - DAY));
    await add(YABAI);
    const id = await deck([
      { word: TABERU, state: 2, days: 40, dueAt: now + 5 * DAY, last: now - 35 * DAY },
      { word: TABERU, state: 2, days: 12, second: true },
      { word: NOMU, state: 2, days: 6, dueAt: now + 2 * DAY, lapses: 9 },
      { word: KAO },
      { word: '顔を洗う' },
      { word: NANI, state: 2, days: 6, suspended: true },
    ]);

    const { cards, counts, marks, decks, total, own } = await list();
    const found = new Map(cards.map((card) => [card.headword, card]));
    expect([...found.keys()].toSorted()).toEqual(['食べる', '飲む', '顔', 'やばい', '顔を洗う', '何'].toSorted());
    expect([total, cards.length]).toEqual([6, 6]);
    // Only the ones of here can be changed from here.
    expect(own).toBe(2);
    expect((await list({ mark: 'slipping' })).own).toBe(0);
    expect(found.get('食べる')).toEqual({
      key: 'anki:1',
      headword: '食べる',
      reading: 'たべる',
      furigana: null,
      meaning: 'to eat',
      deck: await deckHere(id),
      standing: 'mature',
      slipping: false,
      lapses: 0,
      dueIn: 5,
    });
    // One that has begun here and not there is the one of here.
    expect(found.get('顔')).toMatchObject({ key: keyOf(KAO), deck: null, standing: 'young' });
    const mine = found.get('やばい')?.deck ?? 0;
    expect(found.get('飲む')).toMatchObject({ standing: 'young', slipping: true, dueIn: 2 });
    // What is no word of the dictionary is what the card says.
    expect(found.get('顔を洗う')).toMatchObject({
      key: 'anki:5',
      reading: null,
      meaning: null,
      standing: 'new',
      dueIn: null,
    });
    expect(found.get('何')).toMatchObject({ standing: 'paused', dueIn: null });
    expect(counts).toMatchObject({ all: 6, new: 2, learning: 0, young: 2, mature: 1, paused: 1 });
    expect(marks).toEqual({ slipping: 1, byEar: 0 });
    expect(new Map(decks.map((one) => [one.deck, one.cards]))).toEqual(
      new Map([
        [await deckHere(id), 4],
        [mine, 1],
      ]),
    );
    // The start page tells the ones of here apart, which are what goes with a deck.
    const here = new Map((await summary()).decks.map((one) => [one.id, one]));
    expect(here.get(await deckHere(id))).toMatchObject({ cards: 0, known: 0, anki: id });
    expect(here.get(mine)).toMatchObject({ cards: 1, known: 0, anki: null });
  });

  it('can be of the deck alone, searched and in order', async () => {
    const { deck: deckId } = await seedDeck(reader.id);
    await save(knew(KAO, now - DAY, { deckId }));
    const id = await deck([
      { word: NOMU },
      { word: TABERU, state: 2, days: 9, dueAt: now + 9 * DAY },
      { word: '顔を洗う', state: 2, days: 1, dueAt: now + DAY },
    ]);

    const theirs = await deckHere(id);
    expect(await listed({ deck: theirs })).toEqual(['顔を洗う', '食べる', '飲む']);
    expect(await listed({ deck: deckId })).toEqual(['顔']);
    expect(await listed({ q: '顔' })).toEqual(['顔', '顔を洗う']);
    expect(await listed({ q: 'eat' })).toEqual(['食べる']);
    expect(await listed({ q: 'のむ' })).toEqual(['飲む']);
    expect(await listed({ filter: 'new' })).toEqual(['飲む']);
    // The last card made in Anki is the last one added.
    expect(await listed({ deck: theirs, sort: 'added' })).toEqual(['顔を洗う', '食べる', '飲む']);
  });

  it('gives no keys of the ones of Anki, where nothing can be done from here', async () => {
    await save(knew(KAO, now - DAY));
    await deck([{ word: NOMU }, { word: TABERU, state: 2, days: 9 }]);

    expect(await listCardKeys(TestDataSource, reader.id, EVERY_CARD)).toEqual([keyOf(KAO)]);
  });

  it('keeps the words of a deck that is paused, and shows the ones of here for the ones in both', async () => {
    await save(knew(TABERU, now - DAY));
    await deck([{ word: TABERU, state: 2, days: 40 }, { word: NOMU }], { status: 'paused' });

    const { cards } = await list();
    expect(cards.map(({ key }) => key).toSorted()).toEqual([keyOf(TABERU), 'anki:2'].toSorted());
  });

  it('shows the ones that were removed here, whatever Anki has', async () => {
    await save(knew(TABERU, now - DAY));
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);
    await deck([{ word: TABERU, state: 2, days: 40 }]);

    expect((await list()).cards.map(({ key }) => key)).toEqual(['anki:1']);
    expect((await list({ filter: 'removed' })).cards.map(({ key }) => key)).toEqual([keyOf(TABERU)]);
  });
});

describe('one card of the deck', () => {
  const detail = (key: string) => ankiCardDetail(TestDataSource, reader, key, 'en');

  it('says how its word is going, and which one waits here', async () => {
    await save(knew(TABERU, now - DAY));
    await deck([
      { word: TABERU, state: 2, days: 12, dueAt: now + 3 * DAY, lapses: 2, last: now - 9 * DAY, stability: 14 },
      { word: '顔を洗う', state: 1 },
      { word: NOMU, dueAt: 250_000 },
    ]);

    const { recall, ...first } = (await detail('anki:1'))!;
    expect(first).toEqual({
      key: 'anki:1',
      headword: '食べる',
      reading: 'たべる',
      furigana: null,
      meaning: 'to eat',
      standing: 'young',
      slipping: false,
      lapses: 2,
      dueIn: 3,
      schedule: {
        state: 'review',
        step: 0,
        stability: 14,
        difficulty: 5,
        dueAt: now + 3 * DAY,
        lastReviewAt: now - 9 * DAY,
        intervalDays: 12,
        reps: 4,
        lapses: 2,
      },
      memory: null,
      position: null,
      addedAt: 1,
      reviews: [],
      drawn: null,
      own: keyOf(TABERU),
    });
    // Nine days of the fourteen that it lasts.
    expect(recall).toBeGreaterThan(0.91);
    expect(recall).toBeLessThan(0.95);
    const learning = { headword: '顔を洗う', standing: 'learning', dueIn: 0, recall: null, position: null, own: null };
    expect(await detail('anki:2')).toMatchObject(learning);
    // The place that Anki gives it.
    expect(await detail('anki:3')).toMatchObject({ standing: 'new', dueIn: null, position: 250 });
  });

  it('has all its history, with what was answered here that is not there yet', async () => {
    const id = await deck([
      { word: TABERU, state: 2, days: 12, dueAt: now + 11 * DAY, last: now - DAY },
      { word: NOMU, state: 2, days: 12 },
    ]);
    await log(id, [
      { at: now - 70 * DAY, card: 1, ease: 3, interval: -600, last: 0, type: 0 },
      { at: now - 70 * DAY + 5, card: 2 },
      { at: now - 69 * DAY, card: 1, ease: 3, interval: 4, last: -600, type: 0 },
      { at: now - 65 * DAY, card: 1, ease: 1, interval: -600, last: 4 },
      { at: now - 20 * DAY, card: 1, ease: 0, interval: 0, last: 9, factor: 0, type: 4 },
      { at: now - 12 * DAY, card: 1, ease: 4, interval: 11, last: 0, type: 0 },
    ]);
    // The first one is in Anki already.
    await answeredHere(id, 1, now - 12 * DAY - 300, { row: now - 12 * DAY });
    await answeredHere(id, 1, now - 2 * DAY, { refused: 'gone' });
    const waiting = await answeredHere(id, 1, now - DAY);
    await answeredHere(id, 2, now - DAY);

    const { reviews, memory } = (await detail('anki:1'))!;
    expect(
      reviews.map(({ at, rating, interval, ms, origin }) => [(at - now) / DAY, rating, interval, ms, origin]),
    ).toEqual([
      [-70, 3, -600, 3_000, 'anki'],
      [-69, 3, 4, 3_000, 'anki'],
      [-65, 1, -600, 3_000, 'anki'],
      // It was started over there.
      [-20, 0, 0, 0, 'anki'],
      [-12, 4, 11, 3_000, 'anki'],
      [-1, 3, 5, 2_000, 'web'],
    ]);
    expect(new Set(reviews.map((review) => review.id)).size).toBe(6);
    expect(reviews.at(-1)?.id).toBe(waiting);
    // Since it was started over.
    expect(memory?.curve[0]).toEqual([now - 12 * DAY, 1]);
  });

  it('is only of its reader', async () => {
    await seedAnkiDeck(other.id, [{ word: TABERU, state: 2, days: 12 }]);
    expect(await detail('anki:1')).toBeNull();
    await deck([{ word: NOMU }, { word: KAO, second: true }]);
    expect(await detail('anki:1')).toMatchObject({ headword: '飲む', standing: 'new', dueIn: null });
    // The list has a word once. An answer to another card of its note leads to that card.
    expect(await detail('anki:2')).toMatchObject({ headword: '顔', standing: 'new' });
    for (const key of ['anki:9', 'anki:', 'anki:0', 'anki:1e3', 'anki:99999999999999999999', keyOf(NOMU)]) {
      expect(await detail(key), key).toBeNull();
    }
  });
});

describe('a word anywhere on the site', () => {
  it('says that it is in the deck, or studied here', async () => {
    await save(knew(TABERU, now - DAY), knew(KAO, now - DAY));
    await add(YABAI);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(YABAI)]);
    await deck([{ word: TABERU, state: 2, days: 12 }, { word: NOMU }, { word: KAO }, { word: NANI, suspended: true }]);
    const words = [TABERU, NOMU, KAO, YABAI, NANI].map(({ id }) => id);

    const found = await studiedWords(TestDataSource, reader.id, words);
    const said = words
      .map((id) => found.get(id))
      .map((card) => card && [card.key, card.suspended_at !== null, card.deck]);
    expect(said).toEqual([
      ['anki:1', false, 'Mining'],
      ['anki:2', false, 'Mining'],
      [keyOf(KAO), false, null],
      [keyOf(YABAI), true, 'Mine'],
      undefined,
    ]);

    await setStatus('paused');
    expect((await studiedWords(TestDataSource, reader.id, words)).get(TABERU.id)?.key).toBe(keyOf(TABERU));
  });
});

describe('the words to listen to', () => {
  const heard = async (words: ListenWords) => {
    const list = await wordsToListen(TestDataSource, reader, await settings(), words, 'en');
    return list.words.map(({ key }) => key);
  };

  beforeEach(async () => {
    pickScenes.mockImplementation(
      async (_, requests: SceneRequest[]) =>
        new Map(requests.map(({ key }) => [key, [{ segment: { publicId: key } }]])),
    );
    await save(knew(KAO, now - MINUTE));
  });

  it('are those of both', async () => {
    const [, tomorrow] = daysOf(await settings());
    await deck([
      { word: TABERU, state: 2, days: 12, dueAt: Date.parse(tomorrow) + DAY / 2, last: now - MINUTE },
      { word: NOMU, state: 3, dueAt: now + DAY / 100, last: now - 2 * MINUTE, lapses: 9 },
      { word: '顔を洗う', state: 2, days: 12, last: now - MINUTE },
      { word: YABAI, state: 2, days: 12, last: now - 9 * DAY },
    ]);

    // The ones failed go first, and a sentence of a card is no word that a scene can say.
    expect(await heard('today')).toEqual(['anki:2', keyOf(KAO), 'anki:1']);
    expect(await heard('missed')).toEqual(['anki:2']);
    expect(await heard('slipping')).toEqual(['anki:2']);
    expect(await heard('tomorrow')).toContain('anki:1');
    await setStatus('paused');
    expect(await heard('tomorrow')).not.toContain('anki:1');
  });

  it('are those of the last day that they studied, wherever it was', async () => {
    await TestDataSource.query(`DELETE FROM "StudyReview"`);
    await deck([{ word: TABERU, state: 2, days: 12, last: now - 5 * DAY }]);

    const list = await wordsToListen(TestDataSource, reader, await settings(), 'today', 'en');
    expect(list).toMatchObject({ isToday: false, total: 1 });
    expect(list.words.map(({ key }) => key)).toEqual(['anki:1']);
  });
});

describe('the figures', () => {
  const stats = async () => studyStats(TestDataSource, reader.id, await settings(), 30);
  const NONE = { learning: 0, relearning: 0, young: 0, mature: 0 };
  /** The days with answers. */
  const answered = async () =>
    (await stats()).points
      .filter(({ answers }) => Object.values(answers).some((count) => count > 0))
      .map(({ day, answers, minutes }) => ({ day, answers, minutes }));
  const cameFromAnki = () =>
    TestDataSource.query(`UPDATE "StudyReview" SET origin = 1 WHERE user_id = $1`, [reader.id]);

  it('add what was done in Anki, once', async () => {
    // Yesterday in Anki: 食べる, which is here too and its answer came to its card, and nine more.
    await save(knew(TABERU, now - DAY));
    await cameFromAnki();
    // Today here: 飲む, which is only here.
    await save(knew(NOMU, now - MINUTE), failed(KAO, now - 2 * DAY));
    const done = dayInAnki(
      today() - 1,
      [
        ['learning', 3, 3],
        ['relearning', 3],
        ['young', 1],
        ['young', 3, 4],
        ['mature', 3, 3],
      ],
      { words: 10, met: 2, ms: 7_500, learned: 1 },
    );
    await deck([{ word: TABERU, state: 2, days: 40, dueAt: now + 5 * DAY }], {
      history: [dayInAnki(today() - 40, [['learning', 3, 5]]), done],
    });

    expect(await answered()).toMatchObject([
      { day: today() - 2, answers: { ...NONE, learning: 1 } },
      {
        day: today() - 1,
        answers: { learning: 3, relearning: 1, young: 5, mature: 3 },
        minutes: { learning: 0.38, relearning: 0.13, young: 0.63, mature: 0.38 },
      },
      { day: today(), answers: { ...NONE, learning: 1 } },
    ]);
    const days = [
      [today() - 40, 5],
      [today() - 2, 1],
      [today() - 1, 12],
      [today(), 1],
    ];
    const { memory, ...history } = await studyHistory(TestDataSource, reader.id, await settings());
    expect(history).toMatchObject({ since: today() - 40, streak: 3, days, today: { answers: 1 } });
    expect(memory.yesterday).toEqual({ young: { asked: 5, remembered: 4 }, mature: { asked: 3, remembered: 3 } });

    const calendar = await studyCalendar(TestDataSource, reader.id, await settings());
    expect(calendar).toMatchObject({ since: today() - 40, streak: 3, days });
    expect(calendar.coming.find(({ day }) => day === today() + 5)?.due).toBeGreaterThanOrEqual(1);
  });

  it('go on as they were while Anki has not told what was done there', async () => {
    await save(knew(TABERU, now - DAY));
    await cameFromAnki();
    await deck([{ word: TABERU, state: 2, days: 40 }]);

    expect(await answered()).toMatchObject([{ day: today() - 1, answers: { ...NONE, learning: 1 } }]);
  });

  it('say what was done today in both', async () => {
    await save(knew(NOMU, now - MINUTE));
    await deck([{ word: TABERU, state: 2, days: 40 }], {
      history: [
        dayInAnki(
          today(),
          [
            ['learning', 1],
            ['learning', 3, 4],
            ['young', 1, 2],
            ['young', 3, 18],
            ['mature', 3, 5],
          ],
          { words: 25, ms: 10_000 },
        ),
      ],
    });

    const { today: done } = await summary();
    expect(done).toMatchObject({ answers: 31, words: 26 });
    expect(done.seconds).toBe(304);
    expect((await studyHistory(TestDataSource, reader.id, await settings())).today).toEqual({
      answers: 31,
      seconds: 304,
      again: 3,
      kinds: { learning: 6, relearning: 0, young: 20, mature: 5 },
      right: 5,
    });
  });

  it('know the words of both, and how many there were before', async () => {
    await TestDataSource.query(
      `INSERT INTO "StudyCard" (user_id, word_id, reading, state, interval_days, due_at, added_from)
       SELECT $1, id, reading, 2, 30, now() + interval '9 days', 'import'
         FROM unnest($2::int[], $3::text[]) AS w(id, reading)`,
      [reader.id, [TABERU.id, NOMU.id], ['たべる', 'のむ']],
    );
    await deck(
      [
        { word: TABERU, state: 2, days: 40 },
        { word: KAO, state: 2, days: 21 },
        { word: KAO, state: 2, days: 99, second: true },
        { word: YABAI, state: 2, days: 20 },
        { word: '顔を洗う', state: 2, days: 30, suspended: true },
      ],
      {
        history: [
          dayInAnki(today() - 10, [['young', 3, 9]], { learned: 2 }),
          dayInAnki(today(), [['young', 3, 9]], { learned: -1 }),
        ],
      },
    );

    const { points } = await wordsKnown(TestDataSource, reader.id, await settings(), 30);
    const on = (day: number) => points.find((point) => point.day === day)?.known;
    // 飲む is only here. Of the deck: 食べる, 顔 and a sentence.
    expect(on(today())).toBe(4);
    expect(on(today() - 1)).toBe(5);
    expect(on(today() - 10)).toBe(5);
    expect(on(today() - 11)).toBe(3);
  });
});

describe('the latest answers', () => {
  const latest = (before: string | null = null, limit = 20) =>
    latestAnswers(TestDataSource, reader.id, { before, limit, locale: 'en' });
  const told = ({ answers }: Awaited<ReturnType<typeof latest>>) =>
    answers.map(({ headword, origin, key, rating }) => [headword, rating, origin, key]);
  /** All of them, so many at a time. */
  const inPages = async (limit: number) => {
    const seen: string[] = [];
    for (let before: string | null = null; ; before = seen.at(-1) ?? null) {
      const page = await latest(before, limit);
      seen.push(...page.answers.map((one) => one.id));
      if (!page.more) return seen;
    }
  };

  it('are the ones given here and the ones given there, each once and in order', async () => {
    const id = await deck(
      [
        { word: TABERU, state: 2, days: 40 },
        { word: '顔を洗う', state: 2, days: 4 },
        { word: KAO, state: 2, days: 4 },
        { word: KAO, state: 2, days: 4, second: true },
      ],
      { history: [dayInAnki(today(), [['young', 3, 4]])] },
    );
    await save(knew(TABERU, now - 3 * MINUTE), knew(KAO, now - 9 * MINUTE));
    // What is answered in Anki comes to the card of its word here too.
    await TestDataSource.query(`UPDATE "StudyReview" SET origin = 1 WHERE user_id = $1`, [reader.id]);
    await save(knew(NOMU, now - 4 * MINUTE));
    await answeredHere(id, 1, now - 3 * MINUTE, { row: now - 3 * MINUTE + 7 });
    await answeredHere(id, 2, now - 5 * MINUTE);
    await answeredHere(id, 2, now - 6 * MINUTE, { refused: 'gone' });
    await answeredHere(id + 1, 1, now - 7 * MINUTE);
    await log(id, [
      { at: now - 80 * DAY, card: 1, ease: 2 },
      { at: now - 79 * DAY, card: 77 },
      { at: now - 3 * DAY, card: 4, ease: 1 },
      { at: now - 2 * DAY, card: 2, ease: 0, type: 4, factor: 0 },
      { at: now - 9 * MINUTE, card: 3 },
      { at: now - 3 * MINUTE + 7, card: 1 },
    ]);

    const all = await latest();
    expect(all.more).toBe(false);
    expect(told(all)).toEqual([
      ['食べる', 3, 'web', 'anki:1'],
      ['飲む', 3, 'web', keyOf(NOMU)],
      ['顔を洗う', 3, 'web', 'anki:2'],
      ['顔', 3, 'anki', 'anki:3'],
      ['顔', 1, 'anki', 'anki:4'],
      ['食べる', 2, 'anki', 'anki:1'],
    ]);
    expect((await latest(null, 6)).more).toBe(false);
    const ids = all.answers.map((one) => one.id);
    for (const limit of [1, 2, 5]) expect(await inPages(limit), String(limit)).toEqual(ids);
  });

  it('go on after one of the same moment', async () => {
    const [first, second] = [
      await deck([{ word: TABERU, state: 2, days: 40 }]),
      await deck([{ word: KAO, state: 2, days: 4 }]),
    ];
    await save(knew(NOMU, now - DAY), knew(YABAI, now - DAY));
    // Two profiles, one made from the other.
    for (const id of [first, second])
      await log(id, [
        { at: now - DAY, card: 1 },
        { at: now - DAY - 1, card: 1 },
      ]);

    const ids = (await latest()).answers.map((one) => one.id);
    expect(ids.slice(2)).toEqual([
      `anki:${second}:${now - DAY}`,
      `anki:${first}:${now - DAY}`,
      `anki:${second}:${now - DAY - 1}`,
      `anki:${first}:${now - DAY - 1}`,
    ]);
    for (const limit of [1, 2, 3, 5]) expect(await inPages(limit), String(limit)).toEqual(ids);
  });

  it('are the ones of the cards here while Anki has not told its own', async () => {
    await save(knew(TABERU, now - 3 * MINUTE));
    await TestDataSource.query(`UPDATE "StudyReview" SET origin = 1 WHERE user_id = $1`, [reader.id]);
    await deck([{ word: TABERU, state: 2, days: 40 }]);

    expect(told(await latest())).toEqual([['食べる', 3, 'anki', keyOf(TABERU)]]);
  });

  it('do not go on after one that there is not', async () => {
    const id = await deck([{ word: TABERU, state: 2, days: 40 }]);
    await log(id, [{ at: now - DAY, card: 1 }]);

    expect(await latest('00000000-0000-4000-8000-000000000001')).toEqual({ answers: [], more: false });
    expect(told(await latest(`anki:${id}:${now}`))).toHaveLength(1);
  });
});

describe('with several decks', () => {
  it('a word is asked in Anki when any of them has it, and shows with the deck it is in', async () => {
    const { deck: deckId } = await seedDeck(reader.id);
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 9 * DAY, { deckId })));
    expect((await dealt()).toSorted()).toEqual(['食べる', '飲む', '顔'].toSorted());
    const first = await deck([{ word: TABERU, state: 2, days: 30, last: now }], {
      history: [dayInAnki(today(), [['mature', 3]], { ms: 60_000, learned: 1 })],
    });
    const second = await deck([{ word: NOMU, state: 2, days: 30, last: now }], {
      first: 50,
      history: [
        dayInAnki(
          today(),
          [
            ['mature', 3],
            ['mature', 1],
          ],
          { ms: 30_000, learned: 1 },
        ),
      ],
    });
    expect(await dealt()).toEqual(['顔']);

    const { decks } = await browseCards(TestDataSource, reader, EVERY_CARD, 1, 'en');
    expect(decks.toSorted((a, b) => a.deck - b.deck)).toEqual([
      { deck: deckId, cards: 1 },
      { deck: await deckHere(first), cards: 1 },
      { deck: await deckHere(second), cards: 1 },
    ]);
    // What was done today is the sum of them, and the settings are still the reader's only ones.
    const { points } = await studyStats(TestDataSource, reader.id, await settings(), 30);
    expect(points.at(-1)).toMatchObject({ day: today(), answers: { mature: 3 }, minutes: { mature: 2 } });
    expect((await wordsKnown(TestDataSource, reader.id, await settings(), 30)).points.at(-1)?.known).toBe(2);

    await TestDataSource.query(`UPDATE "AnkiDeck" SET status = 'paused' WHERE id = $1`, [second]);
    expect((await dealt()).toSorted()).toEqual(['飲む', '顔'].toSorted());
  });
});

describe('where the answers of every day come from', () => {
  const query = (name: string) => `deck:"${name}" -is:new -is:suspended`;
  const asked = async () =>
    (await reviewDecks(TestDataSource, reader.id, await loadWords(TestDataSource, reader.id))).reviews;

  it('is the deck too, for the cards of its words', async () => {
    await deck([{ word: TABERU, state: 2, days: 4 }]);
    // Nobody studies here yet.
    expect(await asked()).toEqual([]);

    await add(TABERU);
    expect(await asked()).toEqual([{ decksQuery: query('Mining'), wordField: 'Expression', readingField: null }]);
    await wordsFromDecks(TestDataSource, reader.id, [], ['Mining']);
    expect(await asked()).toHaveLength(1);
    await saveWords(TestDataSource, reader.id, {
      decksQuery: query('Core'),
      wordField: 'Word',
      readingField: 'Reading',
      matureIntervalDays: 21,
    });
    expect(await asked()).toEqual([
      { decksQuery: query('Core'), wordField: 'Word', readingField: 'Reading' },
      { decksQuery: query('Mining'), wordField: 'Word', readingField: 'Reading' },
    ]);
  });
});
