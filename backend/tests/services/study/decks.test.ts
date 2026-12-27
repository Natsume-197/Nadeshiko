import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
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

import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { actOnCards, changeDeck } from '@app/services/study/actions';
import { studyAhead } from '@app/services/study/ahead';
import { listCards } from '@app/services/study/browse';
import { addCards } from '@app/services/study/cards';
import { removeSource, updateDeck, updateSource } from '@app/services/study/deckChanges';
import { wordsToListen } from '@app/services/study/listen';
import { practiseByEar } from '@app/services/study/listening';
import { saveReviews } from '@app/services/study/reviews';
import type { SceneRequest } from '@app/services/study/scenes';
import { nextStudyCards } from '@app/services/study/session';
import { loadStudySettings, todayOf, updateStudySettings } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { studyCalendar } from '@app/services/study/stats';
import { studySummary } from '@app/services/study/summary';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

/** A reader with two decks, each with a list: the first has 食べる and 飲む, the second 顔 and 食べる too. */
let reader: User;
let other: User;
let now: number;
let first: number;
let second: number;
/** The lists of those. */
let firstList: number;
let secondList: number;

const settings = () => loadStudySettings(TestDataSource, reader.id);
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);
const summary = async () => studySummary(TestDataSource, reader, await settings());
async function numbers() {
  const { decks } = await summary();
  return Object.fromEntries(decks.map(({ id, today: { fresh, learning, due } }) => [id, [fresh, learning, due]]));
}
/** The cards that come of all the decks or of one, each with the deck it is in. */
const next = async (deck: number | null = null) => {
  const session = await nextStudyCards(TestDataSource, reader, await settings(), {
    have: [],
    limit: 12,
    locale: 'en',
    deck,
  });
  return { ...session, words: session.cards.map((card) => [card.key, card.deck]) };
};
const deckOf = async (word: SeedWord, kind = 0) => {
  const [card] = await TestDataSource.query(
    `SELECT deck_id FROM "StudyCard" WHERE user_id = $1 AND word_id = $2 AND kind = $3`,
    [reader.id, word.id, kind],
  );
  return card?.deck_id;
};
const makeDue = (word: SeedWord, state = 2) =>
  TestDataSource.query(
    `UPDATE "StudyCard" SET due_at = $3, state = $4 WHERE user_id = $1 AND word_id = $2 AND kind = 0`,
    [reader.id, word.id, new Date(now - MINUTE).toISOString(), state],
  );

async function addList(slug: 'jlpt-n5' | 'jlpt-n4', words: SeedWord[]) {
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ($1, $1, '{}', $2::int[], $3)`,
    [slug, words.map(({ id }) => id), words.length],
  );
  resetWordSetCache();
  const { deck, sources } = await seedDeck(reader.id, [{ kind: 'word_set', list: slug }]);
  return [deck, sources[0] ?? 0] as const;
}

beforeEach(async () => {
  pickScenes.mockReset().mockResolvedValue(new Map());
  const said = [TABERU, NOMU, KAO, YABAI].map(({ id }, i) => ({ key: id, doc_count: 40 - i }));
  search.mockReset().mockResolvedValue({ aggregations: { words: { buckets: said } } });
  resetStudySourceCaches();
  const { users } = await seedCoreFixtures();
  [reader, other] = [users.regular, users.kevin];
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  await TestDataSource.query(`DELETE FROM "WordSet"`);
  // The last one made goes first.
  [second, secondList] = await addList('jlpt-n4', [KAO, TABERU]);
  [first, firstList] = await addList('jlpt-n5', [TABERU, NOMU]);
  now = Date.now();
});

describe('the cards of a paused source', () => {
  const pause = (id: number, paused = true) =>
    updateSource(TestDataSource, reader.id, id, { active: !paused, options: null });
  const wait = (pausedWait: boolean) =>
    updateStudySettings(TestDataSource, reader.id, { options: { pausedWait }, newPerDay: 0 });
  const ear = (word: SeedWord) => keyOf(word).replace('reading', 'listening');
  /** What comes of all the decks, in each place that says or gives it. */
  async function comes() {
    const wanted = await settings();
    const [session, { counts, ahead, tomorrow }, { coming }, kept, { words: heard }] = await Promise.all([
      next(),
      summary(),
      studyCalendar(TestDataSource, reader.id, wanted),
      studyAhead(TestDataSource, reader, wanted, 'en'),
      wordsToListen(TestDataSource, reader, wanted, 'tomorrow', 'en'),
    ]);
    return {
      words: session.words.map(([key]) => key).sort(),
      due: counts.due,
      ahead,
      tomorrow: tomorrow.due,
      forecast: coming.slice(0, 2).map(({ due }) => due),
      /** Reviews on the days to come, which new dates keep away from. */
      load: session.load.length,
      kept: kept.cards.map(({ key }) => key).sort(),
      heard: heard.map(({ key }) => key),
    };
  }
  beforeEach(async () => {
    await save(
      knew(TABERU, now - 9 * DAY, { sourceId: firstList }),
      knew(NOMU, now - 9 * DAY, { sourceId: firstList }),
      knew(KAO, now - 9 * DAY, { sourceId: secondList }),
      knew(YABAI, now - 9 * DAY, { deckId: second }),
    );
    for (const word of [TABERU, KAO, YABAI]) await makeDue(word);
    // This one comes back tomorrow.
    const tomorrow = studyDayStart(studyDayOf(now, 'UTC', 4) + 1, 'UTC', 4);
    await TestDataSource.query(
      `UPDATE "StudyCard" SET due_at = $3, interval_days = 10 WHERE user_id = $1 AND word_id = $2`,
      [reader.id, NOMU.id, new Date(tomorrow + MINUTE).toISOString()],
    );
    pickScenes.mockImplementation(
      async (_: unknown, requests: SceneRequest[]) => new Map(requests.map(({ key }) => [key, [{ segment: {} }]])),
    );
  });

  it('go on unless the reader wants them to wait too', async () => {
    await pause(firstList);
    await wait(false);
    expect(await comes()).toEqual({
      words: [TABERU, KAO, YABAI].map(keyOf).sort(),
      due: 3,
      ahead: 1,
      tomorrow: 1,
      forecast: [3, 1],
      load: 1,
      kept: [TABERU, KAO, YABAI, NOMU].map(keyOf).sort(),
      heard: [keyOf(NOMU)],
    });
  });

  it('wait until it goes on again, wherever they would come', async () => {
    await pause(firstList);
    await wait(true);
    const others = [KAO, YABAI].map(keyOf).sort();
    expect(await comes()).toEqual({
      words: others,
      due: 2,
      ahead: 0,
      tomorrow: 0,
      forecast: [2, 0],
      load: 0,
      kept: others,
      heard: [],
    });
    expect((await next(first)).cards).toEqual([]);
    expect(await numbers()).toEqual({ [first]: [0, 0, 0], [second]: [0, 0, 2] });

    await pause(firstList, false);
    expect(await comes()).toMatchObject({ due: 3, tomorrow: 1, forecast: [3, 1] });
    expect(await numbers()).toMatchObject({ [first]: [0, 0, 1] });
  });

  it('go on in another deck, and once that source is taken away', async () => {
    await pause(firstList);
    await wait(true);
    await changeDeck(TestDataSource, reader.id, [keyOf(TABERU)], second);
    expect(await comes()).toMatchObject({ due: 3, tomorrow: 0 });
    await removeSource(TestDataSource, reader.id, firstList);
    expect(await comes()).toMatchObject({ due: 3, tomorrow: 1 });
  });

  it('wait also when they are still new, and give no words to begin with by ear', async () => {
    await pause(firstList);
    await TestDataSource.query(
      `UPDATE "StudyCard" SET due_at = now() + interval '5 days', interval_days = 10 WHERE user_id = $1`,
      [reader.id],
    );
    await TestDataSource.query(`UPDATE "StudyCard" SET state = 0, due_at = now() WHERE user_id = $1 AND word_id = $2`, [
      reader.id,
      NOMU.id,
    ]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5, options: { listening: 5 } });
    const words = async () => (await next()).words.map(([key]) => key).sort();
    expect(await words()).toEqual([keyOf(NOMU), ...[TABERU, KAO, YABAI].map(ear)].sort());
    expect(await summary()).toMatchObject({ saved: 1, counts: { newLeft: 1, earLeft: 3 } });

    await updateStudySettings(TestDataSource, reader.id, { options: { pausedWait: true } });
    expect(await words()).toEqual([KAO, YABAI].map(ear).sort());
    expect(await summary()).toMatchObject({ saved: 0, counts: { newLeft: 0, earLeft: 2 } });
  });

  it('are not when the next one comes', async () => {
    await pause(firstList);
    await TestDataSource.query(`DELETE FROM "StudyCard" WHERE user_id = $1 AND source_id IS DISTINCT FROM $2`, [
      reader.id,
      firstList,
    ]);
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() + interval '9 days' WHERE user_id = $1`, [
      reader.id,
    ]);
    expect((await summary()).nextDueAt).not.toBeNull();
    await wait(true);
    expect((await summary()).nextDueAt).toBeNull();
  });
});

describe('a session', () => {
  it('of one deck brings the new words that it gives, each of the first deck that has it', async () => {
    expect((await next()).words).toEqual([
      [keyOf(TABERU), first],
      [keyOf(NOMU), first],
      [keyOf(KAO), second],
    ]);
    expect((await next(second)).words).toEqual([[keyOf(KAO), second]]);
    // What the first one does not take is left for the second.
    await updateDeck(TestDataSource, reader.id, first, { own: { newPerDay: 0 }, usual: [] });
    expect((await next(second)).words.toSorted()).toEqual([
      [keyOf(KAO), second],
      [keyOf(TABERU), second],
    ]);
  });

  it('of one deck brings its reviews only', async () => {
    await save(knew(TABERU, now - 9 * DAY, { sourceId: firstList }), knew(KAO, now - 9 * DAY, { deckId: second }));
    await save(knew(YABAI, now - 9 * DAY));
    for (const word of [TABERU, KAO, YABAI]) await makeDue(word);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 0 });

    expect((await next(first)).words).toEqual([[keyOf(TABERU), first]]);
    expect((await next(second)).words).toEqual([[keyOf(KAO), second]]);
    // One of no deck comes with all.
    expect((await next()).cards).toHaveLength(3);
    expect((await next(first)).counts).toMatchObject({ due: 1, learning: 0, newLeft: 0 });
  });

  it('goes by the order of its deck, or by the one of the reader with all of them', async () => {
    const [hard, easy] = [NOMU, TABERU].map(keyOf);
    await save(knew(TABERU, now - 9 * DAY, { deckId: first }), knew(NOMU, now - 9 * DAY, { deckId: first }));
    for (const word of [TABERU, NOMU]) await makeDue(word);
    await TestDataSource.query(`UPDATE "StudyCard" SET difficulty = CASE word_id WHEN $1::int THEN 9 ELSE 2 END`, [
      NOMU.id,
    ]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 0, options: { order: 'easiest' } });
    await updateDeck(TestDataSource, reader.id, first, { own: { order: 'hardest' }, usual: [] });
    expect((await next()).words.map(([key]) => key)).toEqual([easy, hard]);
    expect((await next(first)).words.map(([key]) => key)).toEqual([hard, easy]);
  });

  it('of a deck brings the words saved in it before the ones of its sources', async () => {
    await addCards(TestDataSource, reader.id, [
      { wordId: YABAI.id, reading: 'やばい', origin: 'scene', deckId: second },
    ]);
    expect((await next(second)).words).toEqual([
      [keyOf(YABAI), second],
      [keyOf(KAO), second],
    ]);
    expect((await next(first)).words).not.toContainEqual([keyOf(YABAI), second]);
  });

  it('of a deck with its source paused brings what is due and nothing new', async () => {
    await save(knew(TABERU, now - 9 * DAY, { sourceId: firstList }));
    await makeDue(TABERU);
    await updateSource(TestDataSource, reader.id, firstList, { active: false, options: null });
    expect((await next(first)).words).toEqual([[keyOf(TABERU), first]]);
  });

  it('brings more new words of the first decks that have them when the reader asks for more', async () => {
    const day = todayOf(await settings());
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    expect((await next()).words).toEqual([
      [keyOf(TABERU), first],
      [keyOf(KAO), second],
    ]);
    await updateStudySettings(TestDataSource, reader.id, { options: { extraNew: { day, count: 1 } } });
    expect((await next()).words.toSorted()).toEqual(
      [
        [keyOf(TABERU), first],
        [keyOf(NOMU), first],
        [keyOf(KAO), second],
      ].toSorted(),
    );
    expect((await next(second)).words).toEqual([[keyOf(KAO), second]]);
  });
});

describe('the numbers of each deck', () => {
  it('are what a session of it would bring', async () => {
    await save(
      knew(TABERU, now - 9 * DAY, { sourceId: firstList }),
      knew(KAO, now - 9 * DAY, { sourceId: secondList }),
    );
    await makeDue(TABERU);
    await makeDue(KAO, 1);
    await addCards(TestDataSource, reader.id, [
      { wordId: YABAI.id, reading: 'やばい', origin: 'word', deckId: second },
    ]);

    // Of the second list no word is left: 顔 and 食べる have a card already.
    expect(await numbers()).toEqual({ [first]: [1, 0, 1], [second]: [1, 1, 0] });
    for (const id of [first, second]) {
      const { cards } = await next(id);
      expect(cards).toHaveLength((await numbers())[id]?.reduce((sum, count) => sum + count, 0) ?? 0);
    }
  });

  it('never pass what each one brings in a day', async () => {
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    expect(await numbers()).toEqual({ [first]: [1, 0, 0], [second]: [1, 0, 0] });
    await save(knew(TABERU, now, { sourceId: firstList }));
    expect(await numbers()).toEqual({ [first]: [0, 0, 0], [second]: [1, 0, 0] });
  });
});

describe('a card', () => {
  it('stays in the deck that gave its word, answered or put away', async () => {
    await save(knew(TABERU, now, { sourceId: firstList }));
    await save(knew(TABERU, now + MINUTE, { sourceId: secondList }));
    expect(await deckOf(TABERU)).toBe(first);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(KAO)], { deckId: second });
    expect(await deckOf(KAO)).toBe(second);
  });

  it('is in no deck of somebody else', async () => {
    const theirs = await seedDeck(other.id, [{ kind: 'word_set', list: 'jlpt-n5' }]);
    await save(knew(NOMU, now, { sourceId: theirs.sources[0] }));
    expect(await deckOf(NOMU)).toBeNull();
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(KAO)], { deckId: theirs.deck });
    expect(await deckOf(KAO)).toBeNull();
  });

  it('by ear is in the deck of the word', async () => {
    await save(knew(TABERU, now - 9 * DAY, { sourceId: firstList }));
    await practiseByEar(TestDataSource, reader.id, keyOf(TABERU));
    expect(await deckOf(TABERU, 1)).toBe(first);
  });

  it('goes by what its deck remembers of a word and by its steps', async () => {
    await updateDeck(TestDataSource, reader.id, first, {
      own: { retention: 0.75, learningSteps: [3, 10] },
      usual: [],
    });
    const answer = (word: SeedWord, deckId: number, at = now - 9 * DAY) => knew(word, at, { deckId });
    const { results } = await save(failed(TABERU, now, { deckId: first }), failed(KAO, now, { deckId: second }));
    expect(results.map(({ schedule }) => Math.round(((schedule?.dueAt ?? 0) - now) / MINUTE))).toEqual([3, 10]);

    // The same answers: the deck that wants to remember less of it lets it go for longer.
    await save(answer(NOMU, first), answer(YABAI, second));
    const { results: again } = await save(knew(NOMU, now), knew(YABAI, now));
    const [loose, strict] = again.map(({ schedule }) => schedule?.intervalDays ?? 0);
    expect(loose).toBeGreaterThan(2 * (strict ?? 0));
  });
});

describe('changing the deck of cards', () => {
  const change = (deckId: number, ...keys: string[]) => changeDeck(TestDataSource, reader.id, keys, deckId);
  let third: number;

  beforeEach(async () => {
    ({ deck: third } = await seedDeck(reader.id));
    await save(knew(TABERU, now - 9 * DAY, { deckId: first }), knew(KAO, now - 9 * DAY, { deckId: second }));
    await addCards(TestDataSource, reader.id, [{ wordId: YABAI.id, reading: 'やばい', origin: 'word', deckId: third }]);
  });

  it('says which were moved and where from, and with that they go back', async () => {
    const { cards, before } = await change(second, keyOf(TABERU), keyOf(KAO), keyOf(YABAI));
    expect(cards).toBe(2);
    expect(before.sort((a, b) => a.deck - b.deck)).toEqual([
      { deck: first, keys: [keyOf(TABERU)] },
      { deck: third, keys: [keyOf(YABAI)] },
    ]);
    expect([await deckOf(TABERU), await deckOf(KAO), await deckOf(YABAI)]).toEqual([second, second, second]);

    for (const { deck: was, keys } of before) await change(was, ...keys);
    expect([await deckOf(TABERU), await deckOf(KAO), await deckOf(YABAI)]).toEqual([first, second, third]);
  });

  it('moves the two cards of a word, whichever was asked for', async () => {
    await practiseByEar(TestDataSource, reader.id, keyOf(TABERU));
    await change(second, keyOf(TABERU));
    expect([await deckOf(TABERU), await deckOf(TABERU, 1)]).toEqual([second, second]);
  });

  it('takes no deck and no card of somebody else', async () => {
    const { deck: theirs } = await seedDeck(other.id);
    await expect(change(theirs, keyOf(TABERU))).rejects.toThrow('Deck not found');
    expect(await deckOf(TABERU)).toBe(first);

    expect(await changeDeck(TestDataSource, other.id, [keyOf(TABERU)], theirs)).toEqual({ cards: 0, before: [] });
    expect(await deckOf(TABERU)).toBe(first);
  });

  it('the list of cards shows one deck, and always counts them all', async () => {
    const listed = async (id: number | null) => {
      const listing = { ...EVERY_CARD, deck: id };
      const page = await listCards(TestDataSource, reader.id, listing, 1, 'en');
      expect(page.decks.sort((a, b) => a.deck - b.deck)).toEqual([
        { deck: second, cards: 1 },
        { deck: first, cards: 1 },
        { deck: third, cards: 1 },
      ]);
      return [page.total, page.counts.all, page.cards.map((card) => [card.headword, card.deck])];
    };
    expect(await listed(first)).toEqual([1, 1, [['食べる', first]]]);
    expect(await listed(third)).toEqual([1, 1, [['やばい', third]]]);
    expect((await listed(null))[0]).toBe(3);
  });
});
