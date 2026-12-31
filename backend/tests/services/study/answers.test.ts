import { beforeEach, describe, expect, it } from 'vitest';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { type AskedAnswers, answerPage } from '@app/services/study/answers';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  failed,
  KAO,
  knew,
  MINUTE,
  NOMU,
  seedAnkiDeck,
  seedAnkiLog,
  seedWords,
  TABERU,
} from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
/** Noon of a day, far from where one ends. */
const NOON = Date.parse('2026-03-20T12:00:00Z');
const day = studyDayOf(NOON, 'UTC', 4);

const page = async (asked: Partial<AskedAnswers> = {}) =>
  answerPage(TestDataSource, reader.id, await loadStudySettings(TestDataSource, reader.id), {
    ...{ before: null, limit: 20, locale: 'en' },
    ...asked,
  });
const wordsOf = async (asked: Partial<AskedAnswers>) => (await page(asked)).answers.map(({ headword }) => headword);
beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO]);
  await saveReviews(TestDataSource, reader.id, [
    knew(NOMU, NOON - DAY),
    failed(TABERU, NOON),
    knew(TABERU, NOON + 11 * MINUTE),
    knew(KAO, NOON + 12 * MINUTE),
  ]);
});

describe('the history', () => {
  it('says what was done on each of its days, also of what is in another page', async () => {
    const { answers, days, more } = await page({ limit: 1 });
    expect([answers.map((one) => [one.headword, one.day]), more]).toEqual([[['顔', day]], true]);
    expect(days).toEqual([{ day, answers: 3, failed: 1, minutes: expect.any(Number) }]);
    expect((await page()).days.map((one) => [one.day, one.answers, one.failed])).toEqual([
      [day, 3, 1],
      [day - 1, 1, 0],
    ]);
  });

  it('counts what was answered in their Anki on those days', async () => {
    const deck = await seedAnkiDeck(reader.id, [{ word: '顔を洗う', state: 2, days: 4 }]);
    await TestDataSource.query(
      `INSERT INTO "AnkiReview" (user_id, client_id, deck_id, card_id, rating, reviewed_at, interval, duration_ms)
       VALUES ($1, gen_random_uuid(), $2, 1, 1, $3, -600, 60000)`,
      [reader.id, deck, new Date(NOON)],
    );
    const { days, answers } = await page();
    expect(days[0]).toMatchObject({ day, answers: 4, failed: 2 });
    expect(answers.find(({ key }) => key === 'anki:1')).toMatchObject({
      rating: 1,
      standing: 'young',
    });
  });

  it('says how each card is going now', async () => {
    await TestDataSource.query(`UPDATE "StudyCard" SET state = 2, interval_days = 30 WHERE word_id = $1`, [KAO.id]);
    await TestDataSource.query(`UPDATE "StudyCard" SET suspended_at = now() WHERE word_id = $1`, [NOMU.id]);
    const { answers } = await page();
    expect(answers.map(({ headword, standing }) => [headword, standing])).toEqual([
      ['顔', 'mature'],
      ['食べる', 'young'],
      ['食べる', 'young'],
      ['飲む', 'paused'],
    ]);
  });

  it('finds a word, what was failed and where a day ends', async () => {
    expect(await wordsOf({ q: '食べ' })).toEqual(['食べる', '食べる']);
    expect(await wordsOf({ q: 'face' })).toEqual(['顔']);
    expect(await wordsOf({ failed: true })).toEqual(['食べる']);
    expect(await wordsOf({ failed: true, q: '顔' })).toEqual([]);
    expect(await wordsOf({ until: day - 1 })).toEqual(['飲む']);
    // What a day has in all is not what is listed then.
    expect((await page({ failed: true })).days).toEqual([]);
  });

  it('finds them in the history of their Anki too', async () => {
    const deck = await seedAnkiDeck(reader.id, [
      { word: '顔を洗う', state: 2 },
      { word: '海', state: 2 },
    ]);
    await seedAnkiLog(reader.id, deck, [
      { at: NOON - 3 * DAY, card: 1, ease: 1 },
      { at: NOON - 2 * DAY, card: 2 },
      { at: NOON - DAY - MINUTE, card: 1 },
    ]);
    expect(await wordsOf({ q: '顔' })).toEqual(['顔', '顔を洗う', '顔を洗う']);
    expect(await wordsOf({ q: '顔', failed: true })).toEqual(['顔を洗う']);
    expect(await wordsOf({ until: day - 2 })).toEqual(['海', '顔を洗う']);
  });
});
