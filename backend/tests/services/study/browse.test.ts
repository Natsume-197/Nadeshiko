import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';

const { pickScenes, countScenes } = vi.hoisted(() => ({ pickScenes: vi.fn(), countScenes: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
  countScenes,
}));

import { actOnCards, editCard } from '@app/services/study/actions';
import { cardDetail, listCardKeys, listCards, type CardListing } from '@app/services/study/browse';
import { addCards } from '@app/services/study/cards';
import { saveReviews } from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  EVERY_CARD,
  failed,
  KAO,
  keyOf,
  knew,
  MINUTE,
  NOMU,
  seedWords,
  TABERU,
  YABAI,
  type SeedWord,
} from '../../helpers/studyFixtures';

setupTestSuite();

const KI: SeedWord = { id: 1534600, kanji: ['木'], kana: ['き'], gloss: 'tree' };
const KIKU: SeedWord = { id: 1591110, kanji: ['聞く'], kana: ['きく'], gloss: 'to hear' };
const NANI: SeedWord = { id: 1577100, kanji: ['何'], kana: ['なに', 'なん'], gloss: 'what' };

let reader: User;
let other: User;
let now: number;

const list = (listing: Partial<CardListing> = {}, page = 1) =>
  listCards(TestDataSource, reader.id, { ...EVERY_CARD, ...listing }, page, 'en');
const words = async (listing: Partial<CardListing> = {}) => (await list(listing)).cards.map((card) => card.headword);
const add = (origin: Parameters<typeof addCards>[2][number]['origin'], ...seeds: SeedWord[]) =>
  addCards(
    TestDataSource,
    reader.id,
    seeds.map((word) => ({ wordId: word.id, reading: word.kana[0] as string, origin })),
  );
const act = (action: Parameters<typeof actOnCards>[2], ...seeds: SeedWord[]) =>
  actOnCards(TestDataSource, reader.id, action, seeds.map(keyOf));
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);

beforeEach(async () => {
  pickScenes.mockReset().mockResolvedValue(new Map());
  countScenes.mockReset().mockResolvedValue(0);
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI, KI, KIKU, NANI]);
  await updateStudySettings(TestDataSource, reader.id, { timeZone: 'America/Bogota' });
  now = Date.now();
});

describe('where each card stands', () => {
  beforeEach(async () => {
    await add('list', TABERU, NOMU, KAO, YABAI, KI, KIKU, NANI);
    await save(knew(NOMU, now - DAY), failed(KAO, now - MINUTE));
    await TestDataSource.query(
      `UPDATE "StudyCard" SET state = 2, interval_days = 30, due_at = now() + interval '30 days', lapses = 6
        WHERE word_id = $1`,
      [YABAI.id],
    );
    await act('suspend', KI);
    await act('known', KIKU);
    await act('remove', NANI);
  });

  it('is one place each, and the filters and their counts say the same', async () => {
    const { cards, counts, total } = await list();

    expect(counts).toEqual({
      all: 6,
      due: 1,
      next: 0,
      new: 1,
      learning: 1,
      young: 1,
      mature: 1,
      known: 1,
      paused: 1,
      removed: 1,
    });
    expect(total).toBe(6);
    expect(cards.map((card) => [card.headword, card.standing])).toEqual([
      ['顔', 'learning'],
      ['飲む', 'young'],
      ['やばい', 'mature'],
      ['食べる', 'new'],
      ['木', 'paused'],
      ['聞く', 'known'],
    ]);
    expect(await words({ filter: 'mature' })).toEqual(['やばい']);
    expect(await words({ filter: 'known' })).toEqual(['聞く']);
    expect(await words({ filter: 'paused' })).toEqual(['木']);
    expect(await words({ filter: 'removed' })).toEqual(['何']);
  });

  it('is for today when its day is here, and not while it is paused or known', async () => {
    await TestDataSource.query(
      `UPDATE "StudyCard" SET due_at = now() - interval '3 days' WHERE word_id = ANY($1::int[])`,
      [[TABERU.id, YABAI.id, KI.id, KIKU.id, NANI.id]],
    );

    expect(await words({ filter: 'due' })).toEqual(['やばい', '顔']);
  });

  it('comes back in days, and never by itself when it is new, paused or known by the reader', async () => {
    const days = new Map((await list()).cards.map((card) => [card.headword, card.dueIn]));

    expect(days.get('顔')).toBe(0);
    expect(days.get('飲む')).toBeGreaterThanOrEqual(0);
    expect(days.get('やばい')).toBe(30);
    expect([days.get('食べる'), days.get('木'), days.get('聞く')]).toEqual([null, null, null]);
  });
});

describe('what a card is besides', () => {
  beforeEach(async () => {
    await add('list', TABERU, NOMU);
    await add('scene', KAO, YABAI);
    await add('word', KIKU);
    await add('episode', KI);
    await TestDataSource.query(
      `UPDATE "StudyCard" SET state = 2, interval_days = 5, due_at = now() + interval '5 days', lapses = 6
        WHERE word_id = ANY($1::int[])`,
      [[NOMU.id, KAO.id]],
    );
  });

  it('is one that keeps being forgotten, among those of any filter', async () => {
    expect((await words({ mark: 'slipping' })).toSorted()).toEqual(['顔', '飲む'].toSorted());
    expect(await words({ mark: 'slipping', filter: 'mature' })).toEqual([]);
    expect(await words({ mark: 'slipping', from: 'scene' })).toEqual(['顔']);
    expect((await list({ filter: 'young' })).marks).toEqual({ slipping: 2 });
    expect((await list({ from: 'list' })).marks).toEqual({ slipping: 1 });
  });

  it('is still one that keeps being forgotten while it is paused, and not once the reader knows it', async () => {
    await act('suspend', NOMU);
    const { cards, counts } = await list({ mark: 'slipping' });
    expect(cards.map((card) => [card.headword, card.standing, card.slipping]).toSorted()).toEqual(
      [
        ['顔', 'young', true],
        ['飲む', 'paused', true],
      ].toSorted(),
    );
    expect(counts).toMatchObject({ all: 2, young: 1, paused: 1 });
    expect(await words({ mark: 'slipping', filter: 'paused' })).toEqual(['飲む']);
    expect(await listCardKeys(TestDataSource, reader.id, { ...EVERY_CARD, mark: 'slipping' })).toHaveLength(2);

    await act('known', KAO);
    await act('remove', NOMU);
    expect(await words({ mark: 'slipping' })).toEqual([]);
  });

  it('is of the decks when an episode or a collection gave it', async () => {
    expect((await words({ from: 'list' })).toSorted()).toEqual(['食べる', '飲む', '木'].toSorted());
    expect((await list()).origins).toEqual({ scene: 2, word: 1, list: 3, import: 0, anki: 0 });
    expect((await list({ mark: 'slipping' })).origins).toEqual({ scene: 1, word: 0, list: 1, import: 0, anki: 0 });
  });

  it('is not asked of the removed ones, and the counts of the filters are with it', async () => {
    await act('remove', TABERU);
    const { counts, total, own } = await list({ mark: 'slipping', from: 'scene' });

    expect(counts).toMatchObject({ all: 1, young: 1, new: 0, removed: 1 });
    expect([total, own]).toEqual([1, 1]);
    const removed = await list({ mark: 'slipping', from: 'scene', filter: 'removed' });
    expect(removed.cards.map((card) => card.headword)).toEqual(['食べる']);
    expect([removed.total, removed.marks.slipping, removed.origins.scene]).toEqual([1, 1, 1]);
  });
});

describe('looking for a card', () => {
  beforeEach(async () => {
    await add('list', TABERU, NOMU, KAO, YABAI, KIKU, KI);
  });

  it('in Japanese looks anywhere in the word and its reading, in either kana, the whole word first', async () => {
    expect(await words({ q: '食' })).toEqual(['食べる']);
    expect(await words({ q: 'べる' })).toEqual(['食べる']);
    expect(await words({ q: 'タベル' })).toEqual(['食べる']);
    expect(await words({ q: 'ヤバ' })).toEqual(['やばい']);
    expect(await words({ q: 'き' })).toEqual(['木', '聞く']);
    expect(await words({ q: '木' })).toEqual(['木']);
  });

  it('in romaji looks from the start of the reading, and in the meanings too', async () => {
    expect(await words({ q: 'ki', kana: 'き' })).toEqual(['木', '聞く']);
    expect(await words({ q: 'beru', kana: 'べる' })).toEqual([]);
  });

  it('by meaning looks at the start of a word, with or without its accents', async () => {
    await editCard(TestDataSource, reader.id, keyOf(NOMU), { meaning: 'acción de beber' });

    expect(await words({ q: 'EAT' })).toEqual(['食べる']);
    expect(await words({ q: 'ear' })).toEqual([]);
    expect(await words({ q: 'accion' })).toEqual(['飲む']);
    expect(await words({ q: 'to dri' })).toEqual(['飲む']);
  });

  it("finds the reader's own notes, and takes symbols as they are", async () => {
    await editCard(TestDataSource, reader.id, keyOf(KAO), { note: "100% (N5) 顔文字 ⭐ don't mix up" });

    expect(await words({ q: '文字' })).toEqual(['顔']);
    for (const q of ['(N5', 'N5)', '%', '⭐', "don't", 'don’t']) expect([q, await words({ q })]).toEqual([q, ['顔']]);
    for (const q of ['顔_字', '.*', '\\', '5']) expect([q, await words({ q })]).toEqual([q, []]);
  });

  it('counts what it finds under every filter', async () => {
    await act('suspend', KI);

    const { counts, total } = await list({ q: 'き', filter: 'paused' });

    expect(counts).toMatchObject({ all: 2, new: 1, paused: 1 });
    expect(total).toBe(1);
  });

  it('by where the card came from', async () => {
    await add('anki', NANI);

    expect(await words({ from: 'anki' })).toEqual(['何']);
    expect((await list({ from: 'scene' })).counts.all).toBe(0);
  });
});

describe('the order', () => {
  const inOrder = async (sort: CardListing['sort'], back = false) => (await words({ sort, back })).join(' ');

  beforeEach(async () => {
    await add('list', KI, KAO);
    await save(knew(TABERU, now - 10 * DAY), knew(TABERU, now - 7 * DAY), failed(TABERU, now - DAY));
    await save(knew(TABERU, now - DAY + 11 * MINUTE), knew(NOMU, now - 40 * DAY));
    await TestDataSource.query(
      `UPDATE "StudyCard" SET created_at = now() - array_position($1::int[], word_id) * interval '1 day'`,
      [[KAO.id, TABERU.id, KI.id, NOMU.id]],
    );
    await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 10, 1, 900), ($2, 10, 1, 40)`, [NOMU.id, KI.id]);
  });

  it('goes by what comes back first, or by any other thing that a card says', async () => {
    expect(await inOrder('due')).toBe('飲む 食べる 木 顔');
    expect(await inOrder('reading')).toBe('顔 木 食べる 飲む');
    expect(await inOrder('added')).toBe('顔 食べる 木 飲む');
    expect(await inOrder('reviewed')).toBe('食べる 飲む 木 顔');
    expect(await inOrder('common')).toBe('木 飲む 顔 食べる');
    expect(await inOrder('weakest')).toBe('食べる 飲む 木 顔');
    expect(await inOrder('hardest')).toBe('食べる 飲む 木 顔');
    expect(await inOrder('lapses')).toBe('食べる 飲む 木 顔');
  });

  it('goes the other way too, with what has nothing to compare always at the end', async () => {
    expect(await inOrder('due', true)).toBe('食べる 飲む 木 顔');
    expect(await inOrder('reading', true)).toBe('飲む 食べる 木 顔');
    expect(await inOrder('added', true)).toBe('飲む 木 食べる 顔');
    expect(await inOrder('reviewed', true)).toBe('飲む 食べる 木 顔');
    expect(await inOrder('common', true)).toBe('飲む 木 顔 食べる');
    expect(await inOrder('hardest', true)).toBe('飲む 食べる 木 顔');
  });
});

it('shows a card under its own reading, and with the meaning its reader wrote', async () => {
  await addCards(TestDataSource, reader.id, [{ wordId: NANI.id, reading: 'なん', origin: 'word' }]);
  await editCard(TestDataSource, reader.id, `${NANI.id}:なん:reading`, { meaning: 'qué' });

  expect((await list()).cards).toEqual([
    {
      key: `${NANI.id}:なん:reading`,
      headword: '何',
      reading: 'なん',
      furigana: null,
      meaning: 'qué',
      deck: null,
      standing: 'new',
      slipping: false,
      lapses: 0,
      dueIn: null,
    },
  ]);
});

it('comes in pages of 50, and the keys come all together', async () => {
  const many = Array.from({ length: 60 }, (_, i): SeedWord => ({ id: 5_000_000 + i, kana: ['あ'.repeat(i + 1)] }));
  await seedWords(many);
  await add('list', ...many);

  expect((await list()).cards).toHaveLength(50);
  const last = await list({}, 2);
  expect(last.cards).toHaveLength(10);
  expect(last.total).toBe(60);
  expect(await listCardKeys(TestDataSource, reader.id, EVERY_CARD)).toEqual(many.map(keyOf));
  expect(await listCardKeys(TestDataSource, reader.id, { ...EVERY_CARD, filter: 'paused' })).toEqual([]);
});

describe('one card', () => {
  it('comes with its history, oldest first, and how likely it is to be remembered', async () => {
    await save(failed(TABERU, now - 9 * DAY), knew(TABERU, now - 9 * DAY + 11 * MINUTE), knew(TABERU, now - 5 * DAY));
    await editCard(TestDataSource, reader.id, keyOf(TABERU), { note: 'con palillos' });

    const detail = await cardDetail(TestDataSource, reader, keyOf(TABERU), 'en');

    expect(detail).toMatchObject({
      card: { key: keyOf(TABERU), word: { headword: '食べる' }, scene: null, note: 'con palillos' },
      standing: 'young',
      addedFrom: 'list',
      position: null,
      reviews: [
        { at: now - 9 * DAY, rating: 1, interval: -600, origin: 'web' },
        { at: now - 9 * DAY + 11 * MINUTE, rating: 3 },
        { at: now - 5 * DAY, rating: 3 },
      ],
    });
    expect(detail?.recall).toBeGreaterThan(0.5);
    expect(detail?.recall).toBeLessThan(1);
  });

  it('has no chance to remember to show while it is being learned, and is there after it is removed', async () => {
    await save(failed(TABERU, now));
    await act('remove', TABERU);

    const detail = await cardDetail(TestDataSource, reader, keyOf(TABERU), 'en');

    expect(detail).toMatchObject({ standing: 'removed', recall: null, dueIn: null });
  });

  it('comes with its place in the line of its deck while it is new, and with how many scenes say it', async () => {
    const place = async (word: SeedWord) =>
      (await cardDetail(TestDataSource, reader, keyOf(word), 'en'))?.position ?? null;
    countScenes.mockResolvedValue(12);
    await add('list', TABERU, NOMU, KAO);
    await act('suspend', TABERU);

    expect([await place(NOMU), await place(KAO), await place(TABERU)]).toEqual([1, 2, null]);
    expect(await cardDetail(TestDataSource, reader, keyOf(NOMU), 'en')).toMatchObject({ scenes: 12, memory: null });
  });

  it("is not found when it is another reader's or no card at all", async () => {
    await add('list', TABERU);

    expect(await cardDetail(TestDataSource, other, keyOf(TABERU), 'en')).toBeNull();
    expect(await cardDetail(TestDataSource, reader, keyOf(NOMU), 'en')).toBeNull();
    expect(await cardDetail(TestDataSource, reader, 'nothing', 'en')).toBeNull();
  });
});

describe('words marked as known without a card yet', () => {
  it('appear under Already knew and All, are searchable, and open in detail with resume support', async () => {
    const coffee: SeedWord = { id: 1051960, kana: ['コーヒー'], gloss: 'coffee' };
    const watashi: SeedWord = { id: 1311110, kanji: ['私'], kana: ['わたし'], gloss: 'I' };
    await seedWords([coffee, watashi]);

    await act('known', TABERU);
    await TestDataSource.query(
      `INSERT INTO "UserVocabularyMark" (user_id, word_id, state) VALUES ($1, $2, 1), ($1, $3, 1)`,
      [reader.id, coffee.id, 2842390],
    );

    const page = await list();
    expect(page.counts).toMatchObject({ all: 3, known: 3, new: 0, paused: 0 });
    expect(page.origins).toEqual({ scene: 0, word: 0, list: 0, import: 0, anki: 0 });
    expect((await words({ filter: 'known' })).toSorted()).toEqual(['コーヒー', '私', '食べる'].toSorted());
    expect(await words({ q: 'コーヒー' })).toEqual(['コーヒー']);
    expect(await words({ q: 'こーひー' })).toEqual(['コーヒー']);
    expect(await words({ q: 'coffee' })).toEqual(['コーヒー']);
    expect(await words({ from: 'word' })).toEqual([]);

    const keys = await listCardKeys(TestDataSource, reader.id, { ...EVERY_CARD, filter: 'known' });
    expect(keys.toSorted()).toEqual([`${coffee.id}:こーひー:reading`, keyOf(watashi), keyOf(TABERU)].toSorted());

    const detail = await cardDetail(TestDataSource, reader, `${coffee.id}:こーひー:reading`, 'en');
    expect(detail).toMatchObject({
      standing: 'known',
      addedFrom: null,
      dueIn: null,
      reviews: [],
      card: { key: `${coffee.id}:こーひー:reading`, word: { headword: 'コーヒー' } },
    });
    expect(detail?.addedAt).toEqual(expect.any(Number));
    expect(await cardDetail(TestDataSource, reader, keyOf(watashi), 'en')).toMatchObject({
      standing: 'known',
      addedFrom: null,
      card: { key: keyOf(watashi), word: { headword: '私' } },
    });

    const resumed = await actOnCards(TestDataSource, reader.id, 'resume', [keyOf(TABERU), keyOf(watashi)], {
      existing: true,
    });
    expect(resumed).toMatchObject({ cards: 2, paused: [], ignored: [] });
    expect(resumed.known.toSorted()).toEqual([keyOf(watashi), keyOf(TABERU)].toSorted());
    expect(await words({ filter: 'known' })).toEqual(['コーヒー']);
    const studyCards = await TestDataSource.query(`SELECT id FROM "StudyCard" WHERE user_id = $1`, [reader.id]);
    expect(studyCards).toEqual([]);
  });

  it('are not duplicated when a card exists, and stay in Deleted after a known card is deleted', async () => {
    await add('list', TABERU, NOMU);
    await act('known', TABERU, NOMU);
    expect((await list()).counts).toMatchObject({ all: 2, known: 2, removed: 0 });

    await act('remove', NOMU);
    expect((await list()).counts).toMatchObject({ all: 1, known: 1, removed: 1 });
    expect(await words({ filter: 'known' })).toEqual(['食べる']);
    expect(await words({ filter: 'removed' })).toEqual(['飲む']);

    // Re-marking a previously deleted word later surfaces it under Already knew again.
    await TestDataSource.query(
      `UPDATE "UserVocabularyMark" SET updated_at = now() + interval '1 minute' WHERE user_id = $1 AND word_id = $2`,
      [reader.id, NOMU.id],
    );
    expect((await words({ filter: 'known' })).toSorted()).toEqual(['食べる', '飲む'].toSorted());
  });

  it('keeps mastered words visible and hides cards from Deleted when their whole deck was deleted', async () => {
    const [{ id: deckId }]: Array<{ id: number }> = await TestDataSource.query(
      `INSERT INTO "StudyDeck" (user_id, name) VALUES ($1, 'Temp') RETURNING id`,
      [reader.id],
    );
    await TestDataSource.query(
      `INSERT INTO "UserVocabularyMark" (user_id, word_id, state, updated_at) VALUES ($1, $2, 1, now() - interval '1 hour')`,
      [reader.id, NOMU.id],
    );
    await addCards(TestDataSource, reader.id, [
      { wordId: NOMU.id, reading: NOMU.kana[0] as string, origin: 'anki', deckId },
    ]);
    await TestDataSource.query(`UPDATE "StudyCard" SET removed_at = now() WHERE user_id = $1 AND deck_id = $2`, [
      reader.id,
      deckId,
    ]);
    await TestDataSource.query(`UPDATE "StudyDeck" SET removed_at = now() WHERE id = $1`, [deckId]);

    expect((await list()).counts).toMatchObject({ all: 1, known: 1, removed: 0 });
    expect(await words({ filter: 'known' })).toEqual(['飲む']);
    expect(await words({ filter: 'removed' })).toEqual([]);
  });
});
