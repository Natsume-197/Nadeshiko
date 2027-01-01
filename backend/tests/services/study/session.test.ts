import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kindOfCard } from '@brigadasos/nadeshiko-shared/study';
import { studyDayStart, studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  failed,
  KAO,
  keyOf,
  knew,
  MINUTE,
  NOMU,
  seedDeck,
  seedTitle,
  seedWords,
  type SeedWord,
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

import { actOnCards, changeDeck } from '@app/services/study/actions';
import { practiceGrid } from '@app/services/study/kanji';
import { deleteDeck } from '@app/services/study/deckChanges';
import { addCards } from '@app/services/study/cards';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import type { SceneRequest } from '@app/services/study/scenes';
import { loadDecks } from '@app/services/study/decks';
import { nextStudyCards, sampleStudyCard, sceneReader } from '@app/services/study/session';
import { countsOf, loadDay, newToday } from '@app/services/study/waiting';
import { askForMoreWords } from '@app/services/study/moreWords';
import { loadStudySettings, todayOf, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

let reader: User;
let now: number;
/** The deck of the last list. */
let deck: number;

/** A deck that learns from a list with these words, said by our scenes that many times. Returns what gives them. */
async function studyList(scenes: ReadonlyArray<[number, number]>) {
  search.mockResolvedValue({
    aggregations: { words: { buckets: scenes.map(([key, doc_count]) => ({ key, doc_count })) } },
  });
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count)
     VALUES ('jlpt-n5', 'N5', '{"jlptLevels":[5]}', $1::int[], $2)`,
    [scenes.map(([id]) => id), scenes.length],
  );
  resetWordSetCache();
  const { deck: id, sources } = await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n5' }]);
  deck = id;
  return sources[0] ?? 0;
}

const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);
const ask = async (options: Partial<Parameters<typeof nextStudyCards>[3]>) =>
  nextStudyCards(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id), {
    have: [],
    limit: 12,
    locale: 'en',
    ...options,
  });
const next = (have: string[] = [], limit = 12, inDecks = have.map(() => deck)) => ask({ have, inDecks, limit });
/** The first scene asked for in one of the searches. */
const asked = (call: number) => (pickScenes.mock.calls[call]?.[1] as SceneRequest[] | undefined)?.[0];
const keys = (session: Pick<Awaited<ReturnType<typeof next>>, 'cards'>) => session.cards.map((card) => card.key);
const makeDue = (word: { id: number }, ago = MINUTE) =>
  TestDataSource.query(`UPDATE "StudyCard" SET due_at = $3 WHERE user_id = $1 AND word_id = $2`, [
    reader.id,
    word.id,
    new Date(now - ago).toISOString(),
  ]);

beforeEach(async () => {
  resetStudySourceCaches();
  pickScenes.mockReset().mockResolvedValue(new Map());
  search.mockReset().mockResolvedValue({ aggregations: {} });
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  now = Date.now();
});

describe('kanji', () => {
  it('uses the same paid access for personal sentence selection as Smart Search', async () => {
    expect((await sceneReader(TestDataSource, { ...reader, tierId: 'free' })).personalized).toBe(true);
    expect((await sceneReader(TestDataSource, { ...reader, tierId: 'plus' })).personalized).toBe(true);
  });

  it('the words of a list are only read, even where an old page asked to write them', async () => {
    const sourceId = await studyList([[TABERU.id, 12]]);
    await TestDataSource.query(`UPDATE "StudySource" SET options='{"practice":"both"}' WHERE id=$1`, [sourceId]);
    expect(keys(await next())).toEqual([keyOf(TABERU)]);
  });

  it('kanji in their words teach writing and recognition on separate schedules', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('食',9,'{eat}','{た.べる}') ON CONFLICT (character) DO NOTHING`);
    const created = await seedDeck(reader.id, [
      { kind: 'kanji', kanji: { name: 'Custom', characters: '食', unit: 'word', skill: 'both' } },
    ]);
    deck = created.deck;
    const sourceId = created.sources[0];
    const writing = keyOf(TABERU).replace(':reading', ':writing');
    const first = await next();
    expect(keys(first)).toEqual([writing]);
    expect(first.cards[0]?.kanji).toMatchObject({
      skill: 'writing',
      character: '食べる',
      readings: ['たべる'],
      meanings: ['to eat'],
    });
    expect((await save(knew(TABERU, now, { sourceId, deckId: deck, key: writing, rating: 4 }))).vocabularyChanged).toBe(
      false,
    );
    expect(keys(await next())).toEqual([keyOf(TABERU)]);
    await actOnCards(TestDataSource, reader.id, 'known', [keyOf(TABERU)]);
    await makeDue(TABERU);
    expect(keys(await next())).toEqual([writing]);
  });

  it('a custom kanji group can supply whole words from the dictionary', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('食',9,'{eat}','{た.べる}') ON CONFLICT (character) DO NOTHING`);
    const created = await seedDeck(reader.id, [
      { kind: 'kanji', kanji: { name: 'Custom', characters: '食', unit: 'word', skill: 'writing' } },
    ]);
    deck = created.deck;
    expect(keys(await next())).toContain(keyOf(TABERU).replace(':reading', ':writing'));
  });

  it('includes kanji components, visually similar kanji, and differing-kanji homophone strokes on writing exercises', async () => {
    await seedWords([
      { id: 3101, kanji: ['本'], kana: ['ほん'], gloss: 'book', rank: 100 },
      { id: 3102, kanji: ['木'], kana: ['き'], gloss: 'tree', rank: 120 },
      { id: 3103, kanji: ['気'], kana: ['き'], gloss: 'spirit', rank: 90 },
      { id: 3104, kanji: ['校'], kana: ['こう'], gloss: 'school', rank: 130 },
    ]);
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,grade,meanings_en,kun_readings) VALUES
      ('一',1,1,'{one}','{ひと.つ}'),
      ('木',4,1,'{tree}','{き}'),
      ('本',5,1,'{book}','{もと}'),
      ('末',5,4,'{end}','{すえ}'),
      ('気',6,1,'{spirit}','{き}'),
      ('校',10,1,'{school}','{}'),
      ('絞',12,8,'{wring}','{しぼ.る}') ON CONFLICT (character) DO NOTHING`);
    await TestDataSource.query(`INSERT INTO dict.kanji_component(character,components) VALUES
      ('本','{一,木}'),
      ('校','{木,亠,父}'),
      ('絞','{糸,亠,父}') ON CONFLICT (character) DO UPDATE SET components = EXCLUDED.components`);
    await TestDataSource.query(`INSERT INTO dict.kanji_strokes(character,paths,numbers) VALUES
      ('木', ARRAY['M10,50 L90,50'], '[[10,50]]'),
      ('末', ARRAY['M10,20 L90,20'], '[[10,20]]'),
      ('気', ARRAY['M20,20 L80,20'], '[[20,20]]'),
      ('本', ARRAY['M10,50 L90,50'], '[[10,50]]'),
      ('校', ARRAY['M10,30 L90,30'], '[[10,30]]'),
      ('絞', ARRAY['M10,70 L90,70'], '[[10,70]]')
      ON CONFLICT (character) DO UPDATE SET paths = EXCLUDED.paths, numbers = EXCLUDED.numbers`);
    const created = await seedDeck(reader.id, [
      {
        kind: 'kanji',
        kanji: { name: 'Kanken 10級', characters: '本木校', unit: 'word', skill: 'writing', previous: '' },
      },
    ]);
    deck = created.deck;
    const session = await next();
    const byChar = new Map(session.cards.map((c) => [c.kanji?.character, c.kanji]));
    expect(byChar.get('本')?.parts?.[0]?.components).toEqual([
      { character: '一', meaning: 'one' },
      { character: '木', meaning: 'tree' },
    ]);
    // Curated visually similar kanji (本 → 木, 末) include meanings and strokes.
    expect(byChar.get('本')?.parts?.[0]?.similar).toEqual([
      { character: '木', meaning: 'tree', strokes: ['M10,50 L90,50'] },
      { character: '末', meaning: 'end', strokes: ['M10,20 L90,20'] },
    ]);
    // Dynamic KRADFILE component-overlap lookalikes (校 → 絞 via shared {亠,父} within ±2 strokes).
    expect(byChar.get('校')?.parts?.[0]?.similar).toEqual([
      { character: '絞', meaning: 'wring', strokes: ['M10,70 L90,70'] },
    ]);
    expect(byChar.get('木')?.homophones).toEqual([
      {
        headword: '気',
        gloss: 'spirit',
        diffIndex: 0,
        diffCharacter: '気',
        strokes: ['M20,20 L80,20'],
      },
    ]);
  });

  it('loads kana strokes for both the dictionary spelling and inflected okurigana in a writing scene', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('食',9,'{eat}','{た.べる}') ON CONFLICT (character) DO NOTHING`);
    await TestDataSource.query(`INSERT INTO dict.kanji_strokes(character,paths,numbers) VALUES
      ('食', ARRAY['M1,1'], '[[1,1]]'),
      ('べ', ARRAY['M2,2','M3,3','M4,4'], '[[2,2],[3,3],[4,4]]'),
      ('る', ARRAY['M5,5'], '[[5,5]]'),
      ('て', ARRAY['M6,6'], '[[6,6]]')
      ON CONFLICT (character) DO UPDATE SET paths = EXCLUDED.paths, numbers = EXCLUDED.numbers`);
    const writing = keyOf(TABERU).replace(':reading', ':writing');
    pickScenes.mockResolvedValue(
      new Map([
        [
          writing,
          [
            {
              segment: {
                publicId: 'seg-tabete',
                textJa: {
                  content: 'たくさん食べてね',
                  tokens: [{ s: '食べて', d: '食べる', r: 'タベテ', b: 4, e: 7 }],
                },
              },
              wordTokens: [0],
            },
          ],
        ],
      ]),
    );
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('食',9,'{eat}','{た.べる}') ON CONFLICT (character) DO NOTHING`);
    deck = (
      await seedDeck(reader.id, [
        { kind: 'kanji', kanji: { name: 'Custom', characters: '食', unit: 'word', skill: 'writing' } },
      ])
    ).deck;
    const session = await next();
    const parts = session.cards[0]?.kanji?.parts ?? [];
    expect(parts.map((part) => [part.character, part.strokes, part.strokeCount])).toEqual([
      ['食', ['M1,1'], 9],
      ['べ', ['M2,2', 'M3,3', 'M4,4'], 3],
      ['る', ['M5,5'], 1],
      ['て', ['M6,6'], 1],
    ]);
    expect(session.cards[0]?.kanji?.strokeCount).toBe(13);
  });
  it('grades and undoes each skill independently without adding vocabulary', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('雨',8,'{rain}','{あめ}') ON CONFLICT (character) DO NOTHING`);
    const created = await seedDeck(reader.id, [
      { kind: 'kanji', kanji: { name: 'Rain', characters: '雨', skill: 'both' } },
    ]);
    deck = created.deck;
    const [writing, recognition] = ['kanji:雨:writing', 'kanji:雨:recognition'] as const;
    const first = await next();
    expect(keys(first)).toEqual([writing, recognition]);
    expect(first.cards[0]?.kanji).toMatchObject({ character: '雨', skill: 'writing', strokeCount: 8 });
    const source = { deckId: deck, sourceId: created.sources[0] };
    const write = failed(TABERU, now, { ...source, key: writing });
    const recognise = knew(TABERU, now, { ...source, key: recognition, rating: 4 });
    expect((await save(write, recognise)).vocabularyChanged).toBe(false);
    expect((await save(write, recognise)).results.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(keys(await next())).toEqual([writing]);
    expect((await practiceGrid(TestDataSource, reader.id)).writing.learning).toBe('雨');
    await undoReview(TestDataSource, reader.id, recognise.clientId);
    expect(keys(await next()).sort()).toEqual([recognition, writing]);
    const grid = await practiceGrid(TestDataSource, reader.id);
    expect(grid.writing.learning).toBe('雨');
    expect(Object.values(grid.recognition).join('')).toBe('');
  });
});

describe('kana', () => {
  it('a block gives cards to read by romaji, a pair to write in two squares, and stays off the kanji grids', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji_strokes(character,paths,numbers) VALUES
      ('き', ARRAY['M1,1','M2,2','M3,3','M4,4'], '[[1,1],[2,2],[3,3],[4,4]]'),
      ('ゃ', ARRAY['M5,5','M6,6','M7,7'], '[[5,5],[6,6],[7,7]]')
      ON CONFLICT (character) DO UPDATE SET paths = EXCLUDED.paths, numbers = EXCLUDED.numbers`);
    const created = await seedDeck(reader.id, [
      { kind: 'kanji', kanji: { name: 'Hiragana', unit: 'kana', characters: 'さきゃ', skill: 'both' } },
    ]);
    deck = created.deck;
    const first = await next();
    // A row is read, then written: さ and きゃ are rows of their own.
    expect(keys(first)).toEqual([
      'kana:さ:recognition',
      'kana:さ:writing',
      'kana:きゃ:recognition',
      'kana:きゃ:writing',
    ]);
    expect(first.cards[0]).toMatchObject({
      word: { headword: 'さ' },
      scene: null,
      kanji: { kana: true, character: 'さ', skill: 'recognition', readings: ['sa'], strokes: [] },
    });
    expect(first.cards[0]?.kanji?.similar?.map((hint) => hint.character)).toEqual(['ち', 'き']);
    expect(first.cards[3]?.kanji).toMatchObject({ character: 'きゃ', readings: ['kya'], strokeCount: 7 });
    expect(first.cards[3]?.kanji?.parts?.map((part) => [part.character, part.strokes.length])).toEqual([
      ['き', 4],
      ['ゃ', 3],
    ]);
    // Nothing asks for a scene: any line of any show has a kana.
    expect(pickScenes.mock.calls.flatMap((call) => call[1] as SceneRequest[])).toEqual([]);

    const source = { deckId: deck, sourceId: created.sources[0] };
    const reviews = ['kana:さ:recognition', 'kana:きゃ:writing'].map((key) => knew(TABERU, now, { ...source, key }));
    expect((await save(...reviews)).results.map((r) => r.status)).toEqual(['saved', 'saved']);
    expect(
      await TestDataSource.query(`SELECT reading, kind FROM "StudyCard" WHERE user_id = $1 ORDER BY kind`, [reader.id]),
    ).toEqual([
      { reading: 'きゃ', kind: 2 },
      { reading: 'さ', kind: 3 },
    ]);
    const grid = await practiceGrid(TestDataSource, reader.id);
    expect([...Object.values(grid.writing), ...Object.values(grid.recognition)].join('')).toBe('');
  });
});

describe('new words', () => {
  it('come from the list in the order our scenes say them most', async () => {
    await studyList([
      [NOMU.id, 3],
      [KAO.id, 40],
      [TABERU.id, 12],
    ]);

    const session = await next();

    expect(keys(session)).toEqual([keyOf(KAO), keyOf(TABERU), keyOf(NOMU)]);
    expect(session.cards[0]).toMatchObject({ word: { headword: '顔' }, schedule: { state: 'new' }, scene: null });
    expect(session.counts).toEqual({ due: 0, learning: 0, later: 0, canWait: 0, newLeft: 3, newDone: 0 });
  });

  it('do not make a card until they are answered', async () => {
    await studyList([[KAO.id, 40]]);
    await next();

    expect(await TestDataSource.query(`SELECT 1 FROM "StudyCard" WHERE user_id = $1`, [reader.id])).toEqual([]);
  });

  it('put what the reader saved before any list', async () => {
    await studyList([[KAO.id, 40]]);
    await addCards(TestDataSource, reader.id, [
      { wordId: YABAI.id, reading: 'やばい', origin: 'scene', segmentId: 5, deckId: deck },
    ]);

    expect(keys(await next())).toEqual([keyOf(YABAI), keyOf(KAO)]);
    // And show it in the scene it was saved from.
    expect(asked(0)).toMatchObject({ key: keyOf(YABAI), segmentId: 5 });
  });

  it('stop at the daily limit, counting the ones the page still holds', async () => {
    await studyList([
      [KAO.id, 40],
      [TABERU.id, 12],
      [NOMU.id, 3],
    ]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 2 });

    const first = await next();
    expect(keys(first)).toEqual([keyOf(KAO), keyOf(TABERU)]);
    expect(first.more).toBe(0);
    expect(keys(await next(keys(first)))).toEqual([]);

    await save(knew(KAO, now, { deckId: deck }), knew(TABERU, now, { deckId: deck }));
    const after = await next();
    expect(keys(after)).toEqual([]);
    expect(after.counts).toMatchObject({ newLeft: 0, newDone: 2 });
    expect(after.done).toBe(2);
  });

  it('go on when the reader asks for more today', async () => {
    await studyList([
      [KAO.id, 40],
      [TABERU.id, 12],
    ]);
    const settings = await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    await save(knew(KAO, now, { deckId: deck }));
    expect(keys(await next())).toEqual([]);

    await askForMoreWords(TestDataSource, reader, settings, 5);

    expect(keys(await next())).toEqual([keyOf(TABERU)]);
  });

  it('wait while more reviews are pending than the reader wants', async () => {
    await studyList([[KAO.id, 40]]);
    await save(knew(TABERU, now - 9 * DAY, { deckId: deck }), knew(NOMU, now - 9 * DAY, { deckId: deck }));
    await makeDue(TABERU);
    await makeDue(NOMU);
    await updateStudySettings(TestDataSource, reader.id, { options: { pauseNewAbove: 1 } });

    expect((await next()).cards.map((card) => card.schedule.state)).toEqual(['review', 'review']);
  });

  it('leave out what the reader knows, took out of a deck or studies in another tool', async () => {
    const sourceId = await studyList([
      [KAO.id, 40],
      [TABERU.id, 12],
      [NOMU.id, 3],
    ]);
    await actOnCards(TestDataSource, reader.id, 'known', [keyOf(KAO)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)], { sourceId });
    await TestDataSource.query(
      `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states) VALUES ($1, 'anki', $2::int[], '{2}')`,
      [reader.id, [NOMU.id]],
    );
    reader.vocabularyRevision += 1;

    expect(keys(await next())).toEqual([]);
  });
});

describe('the cards that a page has beforehand', () => {
  const inOrder = [KAO, TABERU, NOMU, YABAI];
  const all = () => studyList(inOrder.map(({ id }, at) => [id, 40 - at]));

  it('are the words after the ones of today, whole, and only when it asks for them', async () => {
    await all();
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });

    const dealt = await ask({ reserve: 2 });
    expect(keys(dealt)).toEqual([keyOf(KAO)]);
    expect(keys({ cards: dealt.reserve })).toEqual([keyOf(TABERU), keyOf(NOMU)]);
    expect(dealt.reserve[0]).toMatchObject({ deck, word: { headword: '食べる' }, schedule: { state: 'new' } });
    // They are no part of the day.
    expect(dealt).toMatchObject({ more: 0, counts: { newLeft: 1 } });

    expect(await next()).toMatchObject({ reserve: [], soon: [] });
  });

  it('take a place of today only once they are in the hand, where one was put away and may not be saved yet', async () => {
    await all();
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 2 });
    const hand = { have: [keyOf(NOMU)], inDecks: [deck] };

    // The first one was known, and the third is there for it: the second one has still its place.
    const dealt = await ask({ ...hand, apart: [keyOf(KAO)], reserve: 2 });
    expect(keys(dealt)).toEqual([keyOf(TABERU)]);
    expect(keys({ cards: dealt.reserve })).toEqual([keyOf(YABAI)]);

    const apart = [keyOf(KAO), keyOf(YABAI)];
    expect(await ask({ ...hand, apart, limit: 0, reserve: 2 })).toMatchObject({ cards: [], reserve: [], more: 1 });
  });

  it('come from the decks that have words today, as many of each', async () => {
    await all();
    const { deck: other } = await seedDeck(reader.id, [], { settings: { newPerDay: 1 } });
    const save = [YABAI, NOMU].map(({ id, kana }) => ({
      wordId: id,
      reading: kana[0] ?? '',
      origin: 'word' as const,
      deckId: other,
    }));
    await addCards(TestDataSource, reader.id, save);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 2 });

    const { cards, reserve } = await ask({ reserve: 2 });
    expect(cards.map((card) => [card.key, card.deck])).toEqual([
      [keyOf(YABAI), other],
      [keyOf(KAO), deck],
    ]);
    expect(reserve.map((card) => [card.key, card.deck])).toEqual([
      [keyOf(NOMU), other],
      [keyOf(TABERU), deck],
    ]);
  });

  it('leave out a word with another card that can come up today', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji(character,stroke_count,meanings_en,kun_readings)
      VALUES ('食',9,'{eat}','{た.べる}'), ('飲',12,'{drink}','{の.む}') ON CONFLICT (character) DO NOTHING`);
    ({ deck } = await seedDeck(reader.id, [
      { kind: 'kanji', kanji: { name: 'Custom', characters: '食飲', unit: 'word', skill: 'writing' } },
    ]));
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    const inReserve = async () => keys({ cards: (await ask({ reserve: 2 })).reserve });
    const writing = (word: SeedWord) => keyOf(word).replace(':reading', ':writing');
    const [second] = await inReserve();
    const word = second === writing(NOMU) ? NOMU : TABERU;
    expect(second).toBe(writing(word));
    expect(keys(await next())).toEqual([writing(word === NOMU ? TABERU : NOMU)]);

    await save(knew(word, now - 9 * DAY));
    await makeDue(word);
    expect(await inReserve()).toEqual([]);
    await makeDue(word, -9 * DAY);
    expect(await inReserve()).toEqual([second]);
  });

  it('include the first words that wait for the reviews, with the last of those', async () => {
    await all();
    await save(knew(TABERU, now - 9 * DAY, { deckId: deck }), knew(NOMU, now - 9 * DAY, { deckId: deck }));
    await makeDue(TABERU, 2 * DAY);
    await makeDue(NOMU);
    await updateStudySettings(TestDataSource, reader.id, { options: { pauseNewAbove: 1 } });

    expect(await ask({ limit: 1, soon: 5, reserve: 5 })).toMatchObject({ more: 1, newLater: 2, soon: [], reserve: [] });
    const last = await ask({ soon: 1, reserve: 5 });
    expect(keys(last)).toEqual([keyOf(TABERU), keyOf(NOMU)]);
    expect(last).toMatchObject({ more: 0, newLater: 2 });
    expect(keys({ cards: last.soon })).toEqual([keyOf(KAO)]);
  });
});

describe('a word whose deck is gone', () => {
  const card = async () =>
    (
      await TestDataSource.query(
        `SELECT deck_id, state, reps, removed_at IS NOT NULL AS removed FROM "StudyCard" WHERE word_id = $1`,
        [TABERU.id],
      )
    )[0];
  const history = () =>
    TestDataSource.query(`SELECT rating, state_before FROM "StudyReview" WHERE user_id = $1 ORDER BY reviewed_at`, [
      reader.id,
    ]);
  /** The word was studied in a deck, taken out of it, and the deck deleted. */
  const leave = async () => {
    const sourceId = await studyList([[TABERU.id, 40]]);
    await save(knew(TABERU, now - 5 * DAY, { sourceId }), knew(TABERU, now - 2 * DAY, { sourceId }));
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);
    expect(keys(await next())).toEqual([]);
    await deleteDeck(TestDataSource, reader.id, deck, { moveTo: null, lose: false });
  };

  it('begins again in the next one that has it, and keeps what was answered in its history', async () => {
    await leave();
    const sourceId = await studyList([[TABERU.id, 40]]);

    const { cards, counts } = await next();
    expect(cards).toMatchObject([{ key: keyOf(TABERU), deck, source: sourceId, schedule: { state: 'new', reps: 0 } }]);
    expect(counts).toMatchObject({ newLeft: 1, newDone: 0 });

    const { results } = await save(knew(TABERU, now, { sourceId }));
    expect(results).toMatchObject([{ schedule: { reps: 1 } }]);
    expect(await card()).toEqual({ deck_id: deck, state: 2, reps: 1, removed: false });
    expect((await history()).map((answer: { rating: number }) => answer.rating)).toEqual([3, 3, 0, 3]);
    expect((await history()).at(-1)).toMatchObject({ state_before: 0 });
    expect((await next()).counts).toMatchObject({ newDone: 1 });
  });

  it('does not come back for an answer given before it left, nor for a deck that is not there', async () => {
    await leave();
    const gone = deck;
    const sourceId = await studyList([[NOMU.id, 40]]);

    await save(knew(TABERU, now - DAY, { sourceId }), knew(NOMU, now, { sourceId }));
    await save(knew(TABERU, now + MINUTE, { sourceId: 999_999 }));
    await save(knew(TABERU, now + 2 * MINUTE, { deckId: gone }));

    expect(await card()).toMatchObject({ reps: 5, removed: true });
  });

  it('is one of the new ones of today while a page has it', async () => {
    await leave();
    await studyList([
      [TABERU.id, 40],
      [NOMU.id, 9],
    ]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    expect((await next()).counts).toMatchObject({ newLeft: 1 });
    expect((await next([keyOf(TABERU)], 12, [deck])).counts).toMatchObject({ newLeft: 0 });
  });

  it('goes on from where it was when the reader asks for it', async () => {
    await leave();
    const { deck: deckId } = await seedDeck(reader.id);
    await addCards(TestDataSource, reader.id, [{ wordId: TABERU.id, reading: 'たべる', origin: 'word', deckId }]);

    expect(await card()).toEqual({ deck_id: deckId, state: 2, reps: 2, removed: false });
  });
});

describe('what comes after the cards of a request', () => {
  it('is told by kind, with only the new words there are', async () => {
    const { deck: deckId } = await seedDeck(reader.id);
    const saved = [TABERU, NOMU].map(({ id, kana }) => ({
      wordId: id,
      reading: kana[0] ?? '',
      origin: 'word' as const,
      deckId,
    }));
    await addCards(TestDataSource, reader.id, saved);
    await save(knew(KAO, now - 60 * DAY), failed(YABAI, now - DAY));

    const first = await next([], 1);
    expect(first).toMatchObject({ more: 3 });
    const all = { fresh: 2, learning: 1, reviews: 1 };
    const [dealt] = first.cards.map(({ schedule }) => kindOfCard(schedule));
    expect(first.moreByKind).toEqual({ ...all, [dealt]: all[dealt] - 1 });
    expect(await next(keys(first))).toMatchObject({ more: 0, moreByKind: { fresh: 0, learning: 0, reviews: 0 } });
  });
});

describe('a day set to "None" in Easy days', () => {
  /** Today is one, and the lists have three words. */
  async function rest(options: Partial<StudyOptions> = {}, newPerDay = 10) {
    await studyList([
      [KAO.id, 40],
      [NOMU.id, 12],
      [YABAI.id, 3],
    ]);
    const today = todayOf(await loadStudySettings(TestDataSource, reader.id));
    const weekdayLoad = [1, 1, 1, 1, 1, 1, 1];
    weekdayLoad[studyWeekday(today)] = 0;
    await updateStudySettings(TestDataSource, reader.id, { newPerDay, options: { weekdayLoad, ...options } });
    return today;
  }
  const addSaved = (...words: SeedWord[]) =>
    addCards(
      TestDataSource,
      reader.id,
      words.map((word) => ({
        wordId: word.id,
        reading: word.kana[0] ?? '',
        origin: 'word' as const,
        deckId: deck,
      })),
    );

  it('brings no new words from the lists, and says there are none', async () => {
    await rest();

    expect(await next()).toMatchObject({ cards: [], counts: { newLeft: 0, newDone: 0 }, more: 0 });
  });

  it('leaves the reviews alone', async () => {
    await save(knew(TABERU, now - 9 * DAY));
    await makeDue(TABERU);
    await rest();

    expect(await next()).toMatchObject({ cards: [{ key: keyOf(TABERU) }], counts: { due: 1, newLeft: 0 }, more: 0 });
  });

  it('still brings the words the reader saved, up to the daily amount', async () => {
    await rest({}, 2);
    await addSaved(TABERU);
    const one = await next();
    expect(keys(one)).toEqual([keyOf(TABERU)]);
    expect(one).toMatchObject({ counts: { newLeft: 1 }, more: 0 });
    expect(keys(await next(keys(one)))).toEqual([]);

    await addSaved(NOMU, KAO);
    const first = await next([], 1);
    expect(first).toMatchObject({ cards: [{ key: keyOf(TABERU) }], counts: { newLeft: 2 }, more: 1 });
    expect(await next(keys(first), 1)).toMatchObject({ cards: [{ key: keyOf(NOMU) }], more: 0 });
    await save(knew(TABERU, now), knew(NOMU, now));
    expect(await next()).toMatchObject({ cards: [], counts: { newLeft: 0, newDone: 2 } });
  });

  it('gives the words asked for on top of the ones already done, saved words first', async () => {
    await rest();
    await addSaved(TABERU);
    await save(knew(TABERU, now));
    expect(keys(await next())).toEqual([]);

    await askForMoreWords(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id), 2);
    const more = await next();
    expect(keys(more)).toEqual([keyOf(KAO), keyOf(NOMU)]);
    expect(more).toMatchObject({ counts: { newLeft: 2 }, more: 0 });
    expect(keys(await next(keys(more)))).toEqual([]);

    await addSaved(YABAI);
    expect(keys(await next())).toEqual([keyOf(YABAI), keyOf(KAO)]);
    // One answered and the other still in the page's hands: that is all of it.
    await save(knew(YABAI, now));
    expect(await next([keyOf(KAO)])).toMatchObject({ cards: [], counts: { newLeft: 0 }, more: 0 });
  });
});

describe('words written alike', () => {
  const NANI: SeedWord = { id: 1577100, kanji: ['何'], kana: ['なに'], jlpt: 5 };
  const NAN: SeedWord = { id: 1577150, kanji: ['何'], kana: ['なん'], jlpt: 5 };

  it('are marked when our scenes use both, so the front can show the sentence', async () => {
    await seedWords([NANI, NAN]);
    await studyList([
      [NANI.id, 500],
      [NAN.id, 200],
      [TABERU.id, 90],
    ]);

    const { cards } = await next();

    expect(cards.map((card) => [card.key, card.ambiguous])).toEqual([
      [keyOf(NANI), true],
      [keyOf(NAN), true],
      [keyOf(TABERU), false],
    ]);
  });

  it('are left alone when the other one is hardly ever said', async () => {
    await seedWords([NANI, NAN]);
    await studyList([
      [NANI.id, 500],
      [NAN.id, 2],
    ]);

    expect((await next()).cards.map((card) => card.ambiguous)).toEqual([false, true]);
  });
});

describe('reviews', () => {
  beforeEach(async () => {
    await save(knew(TABERU, now - 9 * DAY), knew(NOMU, now - 9 * DAY), knew(KAO, now - 9 * DAY));
    for (const word of [TABERU, NOMU, KAO]) await makeDue(word, -20 * DAY);
  });

  it('are the cards whose day has come', async () => {
    await makeDue(TABERU);

    const session = await next();

    expect(keys(session)).toEqual([keyOf(TABERU)]);
    expect(session.counts).toMatchObject({ due: 1, newLeft: 0 });
  });

  it('say how many are left after the ones they answer with and the ones the page holds', async () => {
    for (const word of [TABERU, NOMU, KAO]) await makeDue(word);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 0 });

    const first = await next([], 1);

    expect(first.more).toBe(2);
    expect((await next(keys(first), 1)).more).toBe(1);
    expect((await next([keyOf(TABERU), keyOf(NOMU), keyOf(KAO)])).more).toBe(0);
  });

  it('do not include what the page already holds, nor what was suspended or removed', async () => {
    for (const word of [TABERU, NOMU, KAO]) await makeDue(word);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NOMU)]);

    expect(keys(await next([keyOf(KAO)]))).toEqual([keyOf(TABERU)]);
  });

  it('bring back a word just failed before anything else, once its minutes are up', async () => {
    await makeDue(TABERU, 5 * DAY);
    await save(failed(NOMU, now - 11 * MINUTE));

    expect(keys(await next())).toEqual([keyOf(NOMU), keyOf(TABERU)]);
  });

  it('come with the words failed minutes ago, each with its own time, so another device can finish them', async () => {
    await save(failed(NOMU, now));
    await makeDue(TABERU);

    const session = await next();

    expect(keys(session)).toEqual([keyOf(NOMU), keyOf(TABERU)]);
    expect(session.cards[0]?.schedule.dueAt).toBe(now + 10 * MINUTE);
    expect(session.counts).toMatchObject({ due: 1, later: 1 });
    expect(keys(await next([keyOf(NOMU), keyOf(TABERU)]))).toEqual([]);
  });

  it('leave out a word that is more than twenty minutes away, or as many as the reader says', async () => {
    await save(failed(NOMU, now));
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() + interval '25 minutes' WHERE user_id = $1`, [
      reader.id,
    ]);
    const wait = (learnAhead: number) =>
      updateStudySettings(TestDataSource, reader.id, { newPerDay: 0, options: { learnAhead } });

    expect(await next()).toMatchObject({ cards: [], more: 0 });
    await wait(30);
    expect(keys(await next())).toEqual([keyOf(NOMU)]);
    await wait(0);
    expect(await next()).toMatchObject({ cards: [], more: 0 });
  });

  it('keep the scene of a word being learned, and change it once it is learned', async () => {
    await save(failed(TABERU, now - 11 * MINUTE, { segmentId: 31 }));
    await next();
    expect(asked(0)).toMatchObject({ segmentId: 31, recent: [31] });

    await save(knew(TABERU, now, { segmentId: 32 }));
    await makeDue(TABERU);
    pickScenes.mockClear();
    await next();
    expect(asked(0)).toMatchObject({ segmentId: null, recent: [32, 31] });
  });

  it('look for another scene when the one a card should show is gone', async () => {
    await save(failed(TABERU, now - 11 * MINUTE, { segmentId: 31 }));

    await next();

    expect(pickScenes).toHaveBeenCalledTimes(2);
    expect(asked(1)).toMatchObject({ segmentId: null });
  });

  it('come oldest first by default, and the most forgotten first when asked', async () => {
    await makeDue(TABERU, 2 * DAY);
    await makeDue(NOMU, 6 * DAY);
    await makeDue(KAO, 4 * DAY);
    expect(keys(await next())).toEqual([keyOf(NOMU), keyOf(KAO), keyOf(TABERU)]);

    await TestDataSource.query(`UPDATE "StudyCard" SET stability = 0.5 WHERE word_id = $1`, [TABERU.id]);
    await updateStudySettings(TestDataSource, reader.id, { options: { order: 'fragile' } });
    expect(keys(await next())[0]).toBe(keyOf(TABERU));
  });
});

describe('the most reviews of a day', () => {
  const MIRU: SeedWord = { id: 1259290, kanji: ['見る'], kana: ['みる'], pos: ['v1'] };
  beforeEach(async () => {
    await seedWords([MIRU]);
    await studyList([[MIRU.id, 40]]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 0 });
    await save(...[TABERU, NOMU, KAO, YABAI].map((word) => knew(word, now - 9 * DAY, { deckId: deck })));
    for (const word of [TABERU, NOMU, KAO, YABAI]) await makeDue(word);
  });
  const limit = (options: Partial<StudyOptions>) => updateStudySettings(TestDataSource, reader.id, { options });

  it('leaves the rest for another day, counting the ones already done', async () => {
    await limit({ maxReviews: 3 });
    const first = await next();
    expect(first).toMatchObject({ more: 0, counts: { due: 3, canWait: 1 } });
    expect(first.cards).toHaveLength(3);

    await save(knew(TABERU, now));
    const after = await next();
    expect(after.counts).toMatchObject({ due: 2, canWait: 1 });
    expect(after.cards).toHaveLength(2);
    // Nor does the page get another one for each it holds.
    expect((await next(keys(after))).cards).toEqual([]);
  });

  it('does not hide from the brake on new words how many wait', async () => {
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 10 });
    await limit({ maxReviews: 1, pauseNewAbove: 3 });
    expect(await next()).toMatchObject({ counts: { due: 1, newLeft: 0 }, newLater: 1 });
    await limit({ pauseNewAbove: 4 });
    expect((await next()).counts).toMatchObject({ due: 1, newLeft: 1 });
  });

  it('can stop the new words while there are more reviews than fit in the day', async () => {
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 10 });
    await limit({ maxReviews: 3, pauseNewAbove: 'day' });
    expect(await next()).toMatchObject({ counts: { due: 3, canWait: 1, newLeft: 0 }, newLater: 0 });
    // The one that is left does not fit in today either.
    await save(knew(TABERU, now), knew(NOMU, now), knew(KAO, now));
    expect(await next()).toMatchObject({ counts: { due: 0, canWait: 1, newLeft: 0 }, newLater: 0 });

    await limit({ maxReviews: 4 });
    expect((await next()).counts).toMatchObject({ due: 1, canWait: 0, newLeft: 1 });
    // Without a most, all of them fit.
    await limit({ maxReviews: 0 });
    expect((await next()).counts).toMatchObject({ due: 1, newLeft: 1 });
  });

  it('gives way to the pace of a catch-up', async () => {
    await limit({ maxReviews: 1, catchUp: { perDay: 2, since: 1 } });
    expect((await next()).cards).toHaveLength(2);
  });

  describe('when a failed word takes a place each time', () => {
    it('keeps one for the words that come back, and the page knows how many answers are left', async () => {
      await limit({ maxReviews: 3, countFails: true });
      expect(await next()).toMatchObject({ counts: { due: 3, canWait: 1 }, rooms: { [deck]: { free: 3, more: 0 } } });
      expect((await next([], 1)).rooms).toEqual({ [deck]: { free: 3, more: 2 } });

      await save(failed(TABERU, now));
      expect(await next()).toMatchObject({
        done: 0,
        counts: { due: 1, later: 1, canWait: 2 },
        rooms: { [deck]: { free: 2 } },
      });
      await makeDue(TABERU);
      const back = await next();
      expect(keys(back)).toHaveLength(2);
      expect(back).toMatchObject({ counts: { due: 2, learning: 1, canWait: 2 }, rooms: { [deck]: { free: 2 } } });

      await save(failed(TABERU, now + 1000), knew(TABERU, now + 2000));
      expect(await next()).toMatchObject({ cards: [], counts: { due: 0, canWait: 3 }, rooms: { [deck]: { free: 0 } } });
    });

    it('does not count the answers to a new word, nor anything at the pace of a catch-up', async () => {
      await limit({ maxReviews: 3, countFails: true });
      const deckId = deck;
      await save(failed(MIRU, now, { deckId }), failed(MIRU, now + 1000, { deckId }), failed(TABERU, now));
      expect(await next()).toMatchObject({ counts: { due: 1, canWait: 2 }, rooms: { [deck]: { free: 2 } } });
      await limit({ catchUp: { perDay: 3, since: 1 } });
      expect(await next()).toMatchObject({ counts: { due: 2, canWait: 1 }, rooms: {} });
    });

    it('is not what happens unless the reader asks for it', async () => {
      await limit({ maxReviews: 3 });
      await save(failed(TABERU, now), failed(TABERU, now + 1000));
      expect(await next()).toMatchObject({ counts: { due: 2, canWait: 1 }, rooms: {} });
    });
  });

  it('is of each deck, with what it decides for itself', async () => {
    const other = await seedDeck(reader.id, [], { settings: { maxReviews: 1 } });
    await changeDeck(TestDataSource, reader.id, [TABERU, NOMU].map(keyOf), other.deck);
    const session = await next();
    expect(session).toMatchObject({ more: 0, counts: { due: 3, canWait: 1 } });
    expect(session.decks).toEqual([{ id: other.deck, settings: { maxReviews: 1 } }]);
    expect(keys(session)).toEqual(expect.arrayContaining([KAO, YABAI].map(keyOf)));

    await limit({ maxReviews: 1 });
    expect((await next()).counts).toMatchObject({ due: 2, canWait: 2 });
    // A page that holds one of a deck has all that today brings of it.
    const [held] = (await next()).cards;
    const rest = await next([held?.key ?? ''], 12, [held?.deck ?? 0]);
    expect(rest.cards).toHaveLength(1);
    expect(rest.cards[0]?.deck).not.toBe(held?.deck);
  });

  it('is there also for the cards of no deck', async () => {
    await TestDataSource.query(`UPDATE "StudyCard" SET deck_id = NULL WHERE user_id = $1`, [reader.id]);
    await limit({ maxReviews: 3 });
    const session = await next();
    expect(session).toMatchObject({ more: 0, counts: { due: 3, canWait: 1 } });
    expect(session.cards).toHaveLength(3);
  });
});

describe('where new words go', () => {
  const MIRU: SeedWord = { id: 1259290, kanji: ['見る'], kana: ['みる'], pos: ['v1'] };
  beforeEach(async () => {
    await seedWords([MIRU]);
    await studyList([
      [KAO.id, 40],
      [YABAI.id, 12],
    ]);
    await save(knew(TABERU, now - 9 * DAY), knew(NOMU, now - 9 * DAY), failed(MIRU, now - 11 * MINUTE));
    await makeDue(TABERU, 2 * DAY);
    await makeDue(NOMU);
  });
  const dealt = async (newPlace: StudyOptions['newPlace'], have: string[] = [], limit = 12) => {
    await updateStudySettings(TestDataSource, reader.id, { options: { newPlace } });
    return keys(await next(have, limit));
  };

  it('is before the reviews when the reader wants, though not before a word that is being learned', async () => {
    expect(await dealt('first')).toEqual([MIRU, KAO, YABAI, TABERU, NOMU].map(keyOf));
    // Also in a request with room for few.
    expect(await dealt('first', [], 2)).toEqual([MIRU, KAO].map(keyOf));
    expect(await dealt('first', [MIRU, KAO].map(keyOf), 2)).toEqual([YABAI, TABERU].map(keyOf));
  });

  it('is after all of them, not only the ones of a request', async () => {
    expect(await dealt('last')).toEqual([MIRU, TABERU, NOMU, KAO, YABAI].map(keyOf));
    expect(await dealt('last', [], 2)).toEqual([MIRU, TABERU].map(keyOf));
    expect(await dealt('last', [MIRU, TABERU].map(keyOf), 2)).toEqual([NOMU, KAO].map(keyOf));
  });
});

describe('the order of reviews', () => {
  it('can also go by how sure, how hard or how common each word is', async () => {
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 9 * DAY)));
    for (const word of [TABERU, NOMU, KAO]) await makeDue(word);
    const cards: Array<[SeedWord, number, number, number]> = [
      [TABERU, 4, 5, 2],
      [NOMU, 8, 2, 3],
      [KAO, 2, 9, 1],
    ];
    for (const [word, difficulty, stability, rank] of cards) {
      await TestDataSource.query(`UPDATE "StudyCard" SET difficulty = $2, stability = $3 WHERE word_id = $1`, [
        word.id,
        difficulty,
        stability,
      ]);
      await TestDataSource.query(`INSERT INTO dict.frequency VALUES ($1, 10, 1, $2)`, [word.id, rank]);
    }
    const inOrder = async (order: StudyOptions['order']) => {
      await updateStudySettings(TestDataSource, reader.id, { options: { order } });
      return keys(await next());
    };
    expect(await inOrder('sure')).toEqual([KAO, TABERU, NOMU].map(keyOf));
    expect(await inOrder('hardest')).toEqual([NOMU, TABERU, KAO].map(keyOf));
    expect(await inOrder('easiest')).toEqual([KAO, TABERU, NOMU].map(keyOf));
    expect(await inOrder('common')).toEqual([KAO, TABERU, NOMU].map(keyOf));
  });
});

describe('a word that keeps being failed', () => {
  /** A word learned nine days ago, failed that many times until now, a minute apart, with these options. */
  async function failing(times: number, options: Partial<StudyOptions>) {
    await updateStudySettings(TestDataSource, reader.id, { options });
    await save(knew(TABERU, now - 9 * DAY));
    const answers = Array.from({ length: times }, (_, i) => failed(TABERU, now - (times - i) * MINUTE));
    await save(...answers);
    return answers.at(-1)?.clientId ?? '';
  }
  const card = async () => {
    const [row] = await TestDataSource.query(
      `SELECT due_at, suspended_at FROM "StudyCard" WHERE user_id = $1 AND kind = 0`,
      [reader.id],
    );
    return { paused: row.suspended_at !== null, minutes: Math.round((row.due_at.getTime() - now) / MINUTE) };
  };

  it('says how many times it was failed today, and after the last one it waits for tomorrow', async () => {
    await failing(2, { failsToday: 3 });
    await makeDue(TABERU);
    expect((await next()).cards).toMatchObject([{ failed: 2 }]);

    const last = failed(TABERU, now);
    const { results } = await save(last);
    const tomorrow = studyDayStart(todayOf(await loadStudySettings(TestDataSource, reader.id)) + 1, 'UTC', 4);
    expect(results[0]?.schedule).toMatchObject({ state: 'relearning', dueAt: tomorrow });
    expect((await next()).cards).toEqual([]);

    // Taken back, it was failed twice.
    await undoReview(TestDataSource, reader.id, last.clientId);
    expect((await card()).minutes).toBe(9);
  });

  it('says so of a word that was started over after that too', async () => {
    await failing(1, { failsToday: 2 });
    await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(TABERU)]);
    expect((await next()).cards).toMatchObject([{ schedule: { state: 'new' }, failed: 1 }]);
  });

  it('counts the failures of the day of each answer, however late it arrives', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { failsToday: 2 } });
    await save(knew(TABERU, now - 9 * DAY), failed(TABERU, now - 2 * DAY));
    const { results } = await save(failed(TABERU, now));
    expect(results[0]?.schedule?.dueAt).toBe(now + 10 * MINUTE);
  });

  it('is paused when the reader wants, and taking the answer back brings it back', async () => {
    await save(knew(TABERU, now - 9 * DAY));
    // The other card of the word goes on.
    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', kind: 'writing', origin: 'word' },
    ]);
    const last = await failing(1, { slipAt: 1, slipPause: true });
    const paused = () =>
      TestDataSource.query(
        `SELECT kind FROM "StudyCard" WHERE user_id = $1 AND suspended_at IS NOT NULL ORDER BY kind`,
        [reader.id],
      );
    expect(await paused()).toEqual([{ kind: 0 }]);

    await undoReview(TestDataSource, reader.id, last);
    expect(await paused()).toEqual([]);
  });

  it('is not paused before the time the reader said, nor when it only brings help', async () => {
    await failing(1, { slipAt: 2, slipPause: true });
    expect((await card()).paused).toBe(false);
    await updateStudySettings(TestDataSource, reader.id, { options: { slipAt: 1, slipPause: false } });
    expect((await next()).cards).toMatchObject([{ slipping: true }]);
    await updateStudySettings(TestDataSource, reader.id, { options: { slipAt: 0 } });
    expect((await next()).cards).toMatchObject([{ slipping: false }]);
  });
});

describe('the scene of a card', () => {
  it('is from where its source says, also when the last one was not', async () => {
    const { media } = await seedTitle(['食べる']);
    const { deck: id, sources } = await seedDeck(reader.id, [
      { kind: 'media', media: media.publicId, options: { scenes: 'not' } },
    ]);
    deck = id;
    await updateStudySettings(TestDataSource, reader.id, { options: { scenes: 'same' } });
    await save(knew(TABERU, now - 9 * DAY, { segmentId: 31, sourceId: sources[0], deckId: deck }));
    await makeDue(TABERU);
    const from = (publicId: string) =>
      new Map([[keyOf(TABERU), [{ wordTokens: [0], media: { publicId }, segment: { publicId: 's' } }]]]);
    pickScenes.mockResolvedValueOnce(from(media.publicId)).mockResolvedValueOnce(from('other'));
    const { cards } = await next();
    expect(asked(0)).toMatchObject({
      segmentId: 31,
      title: { scenes: 'not', mediaId: media.id, publicId: media.publicId },
    });
    expect(asked(1)).toMatchObject({ segmentId: null, title: { scenes: 'not' } });
    expect(cards[0]?.scene?.media.publicId).toBe('other');
  });

  it('replaces an unmarked automatic example at display time and leaves pinned examples alone', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { scenes: 'same' } });
    await save(knew(TABERU, now - 9 * DAY, { segmentId: 31 }));
    await makeDue(TABERU);
    const load = () => TestDataSource.query('SELECT * FROM "StudyCard" WHERE user_id=$1', [reader.id]);
    const before = await load();
    const unmarked = new Map([[keyOf(TABERU), [{ wordTokens: [] }]]]);
    pickScenes.mockResolvedValueOnce(unmarked).mockResolvedValueOnce(new Map());
    await next();
    expect(pickScenes.mock.calls.map(([, requests]) => requests[0].segmentId)).toEqual([31, null]);
    expect(await load()).toEqual(before);
    await TestDataSource.query('UPDATE "StudyCard" SET pinned=true,segment_id=31 WHERE user_id=$1', [reader.id]);
    pickScenes.mockClear().mockResolvedValueOnce(unmarked);
    await next();
    expect(pickScenes).toHaveBeenCalledTimes(1);
    expect(asked(0)).toMatchObject({ segmentId: 31 });
  });

  it('stays the same for a reader who wants that', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { scenes: 'same' } });
    await save(knew(TABERU, now - 9 * DAY, { segmentId: 31 }));
    await makeDue(TABERU);
    await next();
    expect(asked(0)).toMatchObject({ segmentId: 31 });
  });

  it('is as usual for who had chosen their shows first, which each source says now', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { scenes: 'same', pitch: false } });
    const profiles = JSON.stringify([{ id: 1, name: 'Mine', look: { scenes: 'mine', pitch: false } }]);
    await TestDataSource.query(
      `UPDATE "StudySettings" SET options = options || jsonb_build_object('scenes', 'mine', 'profiles', $2::jsonb)
        WHERE user_id = $1`,
      [reader.id, profiles],
    );
    const { options } = await loadStudySettings(TestDataSource, reader.id);
    expect(options).toMatchObject({
      scenes: 'best',
      pitch: false,
      profiles: [{ name: 'Mine', look: { pitch: false } }],
    });
    expect(options.profiles[0]?.look).not.toHaveProperty('scenes', 'mine');
  });

  it('is picked without looking at what they know, for one who prefers that', async () => {
    await save(knew(TABERU, now - 9 * DAY));
    await makeDue(TABERU);
    for (const [scenes, personalized] of [
      ['best', true],
      ['new', false],
    ] as const) {
      await updateStudySettings(TestDataSource, reader.id, { options: { scenes } });
      pickScenes.mockClear();
      await next();
      expect([scenes, pickScenes.mock.calls.map(([, , by]) => by.personalized)]).toEqual([scenes, [personalized]]);
    }
  });

  it('is picked by what they know in every card, without Plus too', async () => {
    const words = Array.from({ length: 14 }, (_, i): SeedWord => ({ id: 900 + i, kana: [`あ${i}`] }));
    await seedWords(words);
    ({ deck } = await seedDeck(reader.id));
    await save(...words.map((word) => knew(word, now - 9 * DAY, { deckId: deck, segmentId: 30 })));
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() WHERE user_id = $1`, [reader.id]);
    for (const tierId of ['free', 'plus']) {
      reader.tierId = tierId;
      pickScenes.mockClear();
      const all = keys(await next());
      const looked = pickScenes.mock.calls.flatMap(([, requests, { personalized }]) =>
        personalized ? (requests as SceneRequest[]).map(({ key }) => key) : [],
      );
      expect(all).toHaveLength(12);
      expect(looked).toEqual(all);
    }
  });
});

describe('the new words left for today', () => {
  beforeEach(async () => {
    ({ deck } = await seedDeck(reader.id));
  });
  const counts = async () => {
    const settings = await loadStudySettings(TestDataSource, reader.id);
    const day = await loadDay(TestDataSource, reader.id, settings, await loadDecks(TestDataSource, reader.id));
    return countsOf(day, newToday(day, deck));
  };

  it('leave less of the day for whoever met new words today in another app', async () => {
    await save(knew(TABERU, now - DAY, { deckId: deck }), knew(NOMU, now, { deckId: deck }));
    await TestDataSource.query(`UPDATE "StudyReview" SET origin = 2 WHERE user_id = $1`, [reader.id]);

    expect(await counts()).toMatchObject({ newDone: 1, newLeft: 9 });
  });

  it('do not take starting a word over for an answer', async () => {
    await addCards(TestDataSource, reader.id, [{ wordId: TABERU.id, reading: 'たべる', origin: 'word', deckId: deck }]);
    await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(TABERU)]);

    expect(await counts()).toMatchObject({ newDone: 0, newLeft: 10 });
  });

  it('give a taken back new word its place in the day again', async () => {
    const answer = knew(TABERU, now, { deckId: deck });
    await save(answer);
    expect((await counts()).newLeft).toBe(9);

    await TestDataSource.query(`UPDATE "StudyReview" SET undone_at = now() WHERE client_id = $1`, [answer.clientId]);
    expect((await counts()).newLeft).toBe(10);
  });
});

describe('the sample to try a design on', () => {
  const scene = { segment: { publicId: 'scene' } };
  /** Our clips say only these words. */
  const said = (...words: SeedWord[]) =>
    pickScenes.mockImplementation(
      async (_db: unknown, requests: SceneRequest[]) =>
        new Map(
          requests.filter(({ wordId }) => words.some(({ id }) => id === wordId)).map(({ key }) => [key, [scene]]),
        ),
    );
  const sample = async () => (await sampleStudyCard(TestDataSource, reader, 'en'))?.key;

  it('is the last card the reader answered', async () => {
    said(TABERU, NOMU, KAO);
    await studyList([[KAO.id, 9]]);
    await save(knew(TABERU, now - DAY), knew(NOMU, now - MINUTE));
    expect(await sample()).toBe(keyOf(NOMU));
  });

  it('has a scene, even if the last word has none', async () => {
    said(TABERU);
    await save(knew(TABERU, now - DAY), knew(NOMU, now - MINUTE));
    expect(await sample()).toBe(keyOf(TABERU));
  });

  it('is the next new word before the first answer, and leaves no card behind', async () => {
    said(TABERU, KAO);
    await studyList([[KAO.id, 9]]);
    expect(await sample()).toBe(keyOf(KAO));
    expect(await TestDataSource.query('SELECT 1 FROM "StudyCard"')).toEqual([]);
  });

  it('is 食べる for a reader with nothing to study yet, and nothing where our clips do not say it', async () => {
    said(TABERU);
    expect(await sample()).toBe(keyOf(TABERU));
    said();
    expect(await sample()).toBeUndefined();
  });
});
