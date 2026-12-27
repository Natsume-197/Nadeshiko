import { beforeEach, describe, expect, it, vi } from 'vitest';
import { studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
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
} from '../../helpers/studyFixtures';
import { manyWords, storeWords } from './import/files';

const { pickScenes, search } = vi.hoisted(() => ({ pickScenes: vi.fn(), search: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { actOnCards, editCard } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import { deleteDeck } from '@app/services/study/deckChanges';
import { listCards } from '@app/services/study/browse';
import { forgetWithoutScene, inTurn, practiseByEar } from '@app/services/study/listening';
import { saveReviews } from '@app/services/study/reviews';
import type { SceneRequest } from '@app/services/study/scenes';
import { nextStudyCards } from '@app/services/study/session';
import { loadStudySettings, todayOf, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { studySummary } from '@app/services/study/summary';

setupTestSuite();

let reader: User;
let now: number;
/** Words whose scenes are not clear enough for the ear. */
let unclear: Set<number>;

const ear = (word: SeedWord) => keyOf(word).replace('reading', 'listening');
const settings = () => loadStudySettings(TestDataSource, reader.id);
const listen = (listening: StudyOptions['listening'], more: Partial<StudyOptions> = {}) =>
  updateStudySettings(TestDataSource, reader.id, { options: { listening, ...more } });
const next = async (have: string[] = [], limit = 12) =>
  nextStudyCards(TestDataSource, reader, await settings(), { have, limit, locale: 'en' });
const keys = async (have: string[] = [], limit = 12) => (await next(have, limit)).cards.map((card) => card.key);
const answer = (word: SeedWord, key = keyOf(word)) =>
  saveReviews(TestDataSource, reader.id, [knew(word, Date.now(), { key })]);
/** The reading card of a word, last seen `ago` days ago with this interval. */
const settled = async (word: SeedWord, interval: number, ago = 1, kind = 0) => {
  await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, stability, difficulty, due_at, last_review_at,
                              interval_days, reps, added_from)
     VALUES ($1, $2, $3, $4, 2, $5::int, 5, $6, $7, $5::int, 3, 'word')`,
    [
      reader.id,
      word.id,
      word.kana[0],
      kind,
      interval,
      new Date(now + (interval - ago) * DAY).toISOString(),
      new Date(now - ago * DAY).toISOString(),
    ],
  );
};

beforeEach(async () => {
  forgetWithoutScene();
  unclear = new Set();
  search.mockReset().mockResolvedValue({ aggregations: {} });
  pickScenes
    .mockReset()
    .mockImplementation(
      async (_, requests: SceneRequest[]) =>
        new Map(requests.filter(({ wordId }) => !unclear.has(wordId)).map(({ key }) => [key, [{ segment: {} }]])),
    );
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
  // The day began long ago, whatever time the tests run at.
  await updateStudySettings(TestDataSource, reader.id, {
    timeZone: 'UTC',
    dayStartHour: (new Date(now).getUTCHours() + 23) % 24,
  });
});

describe('practising by ear', () => {
  it('is off until the reader asks for it', async () => {
    await settled(TABERU, 30);
    expect(await keys()).toEqual([]);
  });

  it('begins with the words that are settled, the best known first', async () => {
    await settled(TABERU, 10);
    await settled(NOMU, 60);
    await settled(KAO, 4);
    await listen(5);

    const { cards, counts } = await next();

    expect(cards.map(({ key, byEar }) => [key, byEar])).toEqual([
      [ear(NOMU), true],
      [ear(TABERU), true],
    ]);
    expect(counts).toMatchObject({ newLeft: 0, earLeft: 5 });
    expect((await studySummary(TestDataSource, reader, await settings())).counts).toMatchObject({
      newLeft: 0,
      earLeft: 2,
    });
  });

  it('begins again with a word that went away with its deck and was learned again in another', async () => {
    await settled(TABERU, 10);
    await settled(TABERU, 10, 1, 1);
    await listen(5);
    const { deck: gone } = await seedDeck(reader.id);
    await TestDataSource.query(`UPDATE "StudyCard" SET deck_id = $1`, [gone]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);
    await addCards(TestDataSource, reader.id, [{ wordId: TABERU.id, reading: 'たべる', origin: 'word' }]);
    expect(await keys()).toEqual([]);

    await deleteDeck(TestDataSource, reader.id, gone, { moveTo: null, lose: false });
    await addCards(TestDataSource, reader.id, [{ wordId: TABERU.id, reading: 'たべる', origin: 'word' }]);
    const { deck: deckId } = await seedDeck(reader.id);
    await TestDataSource.query(`UPDATE "StudyCard" SET deck_id = $1 WHERE kind = 0`, [deckId]);

    const { cards } = await next();
    expect(cards).toMatchObject([{ key: ear(TABERU), byEar: true, deck: deckId, schedule: { state: 'new' } }]);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now, { key: ear(TABERU), deckId })]);
    const byEar = await TestDataSource.query(`SELECT reps, removed_at, deck_id FROM "StudyCard" WHERE kind = 1`);
    expect(byEar).toEqual([{ reps: 1, removed_at: null, deck_id: deckId }]);
  });

  it('stops at its own amount, apart from the new words', async () => {
    await settled(TABERU, 10);
    await listen(5);
    await answer(TABERU, ear(TABERU));

    expect((await next()).counts).toMatchObject({ newDone: 0, newLeft: 0, earLeft: 4 });
    expect(await TestDataSource.query(`SELECT kind, state FROM "StudyCard" ORDER BY kind`)).toEqual([
      { kind: 0, state: 2 },
      { kind: 1, state: expect.any(Number) },
    ]);
    expect((await next([ear(NOMU)])).counts.earLeft).toBe(3);
  });

  it('passes over a word without a clear scene, and does not ask for it again', async () => {
    unclear.add(NOMU.id);
    await settled(TABERU, 10);
    await settled(NOMU, 60);
    await listen(5);

    expect(await keys()).toEqual([ear(TABERU)]);
    expect((await studySummary(TestDataSource, reader, await settings())).counts.earLeft).toBe(1);
    pickScenes.mockClear();
    await next();
    expect(pickScenes.mock.calls.flatMap(([, requests]) => requests.map((r: SceneRequest) => r.wordId))).toEqual([
      TABERU.id,
    ]);
  });

  it('looks among all the words for the ones with a clear scene, and never promises more than those', async () => {
    const words = manyWords(130).map((word) => ({ ...word, kana: [word.kana] }));
    await storeWords(manyWords(130));
    for (const [i, word] of words.entries()) await settled(word, 200 - i);
    const clear = [words[24], words[127]] as SeedWord[];
    unclear = new Set(words.filter((word) => !clear.includes(word)).map((word) => word.id));
    await listen(5);
    const promised = async () => (await studySummary(TestDataSource, reader, await settings())).counts.earLeft;

    expect(await promised()).toBe(2);
    const { cards, more } = await next();
    expect([cards.map((card) => card.key), more]).toEqual([clear.map(ear), 0]);
    expect(await promised()).toBe(2);
  });

  it('shows what the reader wrote on the reading card, unless they wrote something else', async () => {
    await settled(TABERU, 10);
    await editCard(TestDataSource, reader.id, keyOf(TABERU), { meaning: 'comer', note: 'たべもの' });
    await listen(5);
    expect((await next()).cards).toMatchObject([{ key: ear(TABERU), meaning: 'comer', note: 'たべもの' }]);

    await practiseByEar(TestDataSource, reader.id, keyOf(TABERU));
    await editCard(TestDataSource, reader.id, ear(TABERU), { meaning: 'comer algo' });
    expect((await next()).cards).toMatchObject([{ key: ear(TABERU), meaning: 'comer algo', note: 'たべもの' }]);
  });

  it.each([
    ['is due', async () => settled(TABERU, 10, 11)],
    [
      'was read today',
      async () => {
        await settled(TABERU, 10, 11);
        await answer(TABERU);
      },
    ],
  ])('never begins a word that %s', async (_, prepare) => {
    await prepare();
    await listen(5);
    expect(await keys()).not.toContain(ear(TABERU));
  });

  it('puts a card off while its word is read on the same day, unless it is three days late', async () => {
    await settled(TABERU, 10, 10.05);
    await settled(TABERU, 10, 10.05, 1);

    const first = await next();
    expect(first.cards.map((card) => card.key)).toEqual([keyOf(TABERU)]);
    expect(first).toMatchObject({ more: 0, counts: { due: 1 } });
    await answer(TABERU);
    expect(await keys()).toEqual([]);
    expect((await studySummary(TestDataSource, reader, await settings())).tomorrow.due).toBe(1);

    const daysLate = async (days: number) => {
      const saved = await settings();
      const due = new Date(studyDayStart(todayOf(saved) - days, saved.timeZone, saved.dayStartHour));
      await TestDataSource.query(`UPDATE "StudyCard" SET due_at = $1 WHERE kind = 1`, [due.toISOString()]);
    };
    await daysLate(2);
    expect(await keys()).toEqual([]);
    await daysLate(3);
    expect(await keys()).toEqual([ear(TABERU)]);
  });

  it('counts a word once, in what was done today and in what comes tomorrow', async () => {
    const summary = async () => studySummary(TestDataSource, reader, await settings());
    // Tomorrow NOMU comes to be read, so the one by ear waits. TABERU comes today in both ways, by ear very late.
    await settled(NOMU, 9, 8);
    await settled(NOMU, 5, 4, 1);
    await settled(TABERU, 5, 5);
    await settled(TABERU, 5, 12, 1);

    await answer(TABERU);
    await answer(TABERU, ear(TABERU));

    const { today, tomorrow } = await summary();
    expect(today).toMatchObject({ answers: 2, words: 1 });
    expect(tomorrow.due).toBe(1);
  });

  it('counts those days on the calendar, also when the clocks change', async () => {
    await settled(TABERU, 10);
    await settled(TABERU, 10, 1, 1);
    // The clocks of Madrid went forward on 29 March 2026 and back on 25 October.
    const startOf = (day: string) => new Date(studyDayStart(Date.parse(day) / DAY, 'Europe/Madrid', 4)).toISOString();
    const comes = async (due: string, today: string) => {
      await TestDataSource.query(
        `UPDATE "StudyCard" SET last_review_at = '2026-03-01', due_at = CASE kind WHEN 1 THEN $1 ELSE $2 END::timestamptz`,
        [startOf(due), startOf(today)],
      );
      const [card] = await TestDataSource.query(
        `SELECT ${inTurn('$2')} AS comes FROM "StudyCard" c WHERE kind = 1 AND user_id = $1`,
        [reader.id, startOf(today)],
      );
      return card.comes;
    };

    expect([await comes('2026-03-27', '2026-03-30'), await comes('2026-03-28', '2026-03-30')]).toEqual([true, false]);
    expect([await comes('2026-10-23', '2026-10-26'), await comes('2026-10-24', '2026-10-26')]).toEqual([true, false]);
  });

  it('leaves one that was half learned the day before for a day on which its word is not read', async () => {
    await settled(TABERU, 10, 10.05);
    await settled(TABERU, 10, 11, 1);
    await saveReviews(TestDataSource, reader.id, [failed(TABERU, now - DAY, { key: ear(TABERU) })]);

    expect(await next()).toMatchObject({ cards: [{ key: keyOf(TABERU) }], more: 0, counts: { due: 1, later: 0 } });
    await answer(TABERU);
    expect(await keys()).toEqual([]);
    expect((await studySummary(TestDataSource, reader, await settings())).tomorrow.due).toBe(1);

    // Failed today, it goes on today.
    await settled(NOMU, 10, 11, 1);
    await saveReviews(TestDataSource, reader.id, [failed(NOMU, Date.now() - 15 * MINUTE, { key: ear(NOMU) })]);
    expect(await keys()).toEqual([ear(NOMU)]);
  });

  it('is not brought forward with the words of tomorrow when that word comes today in the other way', async () => {
    const early = async () => {
      const options = { have: [], limit: 12, locale: 'en' as const, ahead: true };
      const session = await nextStudyCards(TestDataSource, reader, await settings(), options);
      const { ahead } = await studySummary(TestDataSource, reader, await settings());
      return { cards: session.cards.map((card) => card.key), more: session.more, ahead };
    };
    // Both come back tomorrow.
    await settled(TABERU, 10, 9);
    await settled(TABERU, 10, 9, 1);

    const { cards, more, ahead } = await early();
    expect([cards.length, more, ahead]).toEqual([1, 0, 1]);
    await answer(TABERU, ear(TABERU));
    expect(await early()).toEqual({ cards: [], more: 0, ahead: 0 });
  });

  it('waits while its word starts over, until it has been read', async () => {
    await settled(TABERU, 10, 4);
    await settled(TABERU, 5, 5.05, 1);
    const startOver = async (key: string) => {
      await actOnCards(TestDataSource, reader.id, 'restart', [key]);
      await TestDataSource.query(`UPDATE "StudyCard" SET due_at = due_at - interval '1 hour' WHERE state = 0`);
    };

    expect(await keys()).toEqual([ear(TABERU)]);
    await startOver(keyOf(TABERU));
    expect(await keys()).toEqual([keyOf(TABERU)]);
    expect(await keys([keyOf(TABERU)])).toEqual([]);
    await startOver(ear(TABERU));
    expect(await keys()).toEqual([keyOf(TABERU)]);
    expect((await next()).counts).toMatchObject({ due: 0, earLeft: 0 });
  });

  it('does not come instead of a word that was left for tomorrow', async () => {
    const later = (word: SeedWord) => actOnCards(TestDataSource, reader.id, 'later', [keyOf(word)]);
    await settled(TABERU, 10, 10.05);
    await settled(TABERU, 10, 10.05, 1);
    await settled(NOMU, 10, 10.05);
    await listen(5);
    await later(TABERU);
    await later(NOMU);

    expect(await next()).toMatchObject({ cards: [], more: 0, counts: { due: 0 } });
  });

  it('waits while the reader catches up or has too much waiting', async () => {
    await settled(TABERU, 10);
    await settled(NOMU, 10, 11);
    await settled(KAO, 10, 11);
    await listen(5, { pauseNewAbove: 1 });
    expect((await next()).counts.earLeft).toBe(0);
    await listen(5, { pauseNewAbove: 0, catchUp: { perDay: 1, since: 1 } });
    expect((await next()).counts.earLeft).toBe(0);
  });

  it('brings the words asked for by hand even when it is off', async () => {
    await settled(TABERU, 2);
    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', kind: 'listening', origin: 'word' },
    ]);

    const { cards, counts } = await next();
    expect(cards.map((card) => card.key)).toEqual([ear(TABERU)]);
    expect(counts).toMatchObject({ earLeft: 1, newLeft: 0 });
  });

  it('asks for a scene that suits the ear and is not the one last read', async () => {
    await settled(TABERU, 10, 11);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - 2 * DAY, { segmentId: 77 })]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 12, due_at = now() + interval '9 days'`);
    await listen(5);
    const asked = () => pickScenes.mock.calls.flatMap(([, requests]) => requests as SceneRequest[]);
    expect((await next()).cards).toMatchObject([{ key: ear(TABERU), scene: { segment: {} } }]);
    expect(asked()).toMatchObject([{ wordId: TABERU.id, byEar: 'only', lastRead: 77 }]);

    // Once it is a card it always shows something.
    pickScenes.mockClear();
    await practiseByEar(TestDataSource, reader.id, keyOf(TABERU));
    await next();
    expect(asked()).toMatchObject([{ key: ear(TABERU), byEar: 'rather', lastRead: 77 }]);
  });

  it('shares a session with reviews and says how many are left', async () => {
    await settled(TABERU, 10);
    await settled(NOMU, 20);
    await settled(KAO, 10, 10 + MINUTE / DAY);
    await listen(5);
    const session = await next([], 2);
    expect(session.cards).toHaveLength(2);
    expect(session.more).toBe(4);
    expect(await keys([], 3)).toEqual(expect.arrayContaining([keyOf(KAO), ear(TABERU), ear(NOMU)]));
  });

  it('begins any word the reader asks for, once, with the option off', async () => {
    await settled(TABERU, 2, 1);
    expect(await practiseByEar(TestDataSource, reader.id, keyOf(TABERU))).toEqual({ key: ear(TABERU), added: true });
    expect(await practiseByEar(TestDataSource, reader.id, keyOf(TABERU))).toEqual({ key: ear(TABERU), added: false });
    expect(await keys()).toEqual([ear(TABERU)]);
    await expect(practiseByEar(TestDataSource, reader.id, keyOf(NOMU))).rejects.toThrow('Card not found');
  });

  it('has a filter of its own in the list of cards', async () => {
    await settled(TABERU, 10);
    await settled(TABERU, 30, 1, 1);
    const listing = { ...EVERY_CARD, mark: 'byEar' as const };
    const { cards, counts } = await listCards(TestDataSource, reader.id, listing, 1, 'en');
    expect(cards.map(({ key, standing }) => [key, standing])).toEqual([[ear(TABERU), 'mature']]);
    expect(counts).toMatchObject({ all: 1, young: 0, mature: 1 });
  });
});
