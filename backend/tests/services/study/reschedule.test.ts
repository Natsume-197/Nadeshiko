import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { moveDates, previewMovedDates, undoMovedDates } from '@app/services/study/reschedule';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings, type StudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, failed, KAO, keyOf, knew, NOMU, seedWords, TABERU } from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
let other: User;
let now: number;

const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);

const cards = async (): Promise<Array<{ word_id: number; interval_days: number; due_at: Date; given: number }>> =>
  TestDataSource.query(
    `SELECT c.word_id, c.interval_days, c.due_at,
            (SELECT interval FROM "StudyReview" r WHERE r.card_id = c.id AND undone_at IS NULL
              ORDER BY reviewed_at DESC LIMIT 1) AS given
       FROM "StudyCard" c WHERE c.user_id = $1 ORDER BY c.word_id`,
    [reader.id],
  );

const preview = async (changes: Partial<StudySettings>) =>
  previewMovedDates(TestDataSource, reader.id, {
    ...(await loadStudySettings(TestDataSource, reader.id)),
    ...changes,
  });

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
  // Two words known for months, and one being learned.
  for (const word of [TABERU, NOMU]) {
    await save(
      knew(word, now - 100 * DAY),
      knew(word, now - 95 * DAY),
      knew(word, now - 80 * DAY),
      knew(word, now - 20 * DAY),
    );
  }
  await save(failed(KAO, now));
});

describe('moving dates to new settings', () => {
  it('has nothing to move while the settings are the same', async () => {
    expect(await preview({})).toMatchObject({ moved: 0, cards: 2 });
    expect(await moveDates(TestDataSource, reader.id)).toMatchObject({ moved: 0, batch: null });
  });

  it('shows what a change would do without doing it', async () => {
    const before = await cards();

    const result = await preview({ retention: 0.97 });

    expect(result).toMatchObject({ moved: 2, cards: 2 });
    expect(result.after.reduce((sum, count) => sum + count, 0)).toBeGreaterThan(
      result.before.reduce((sum, count) => sum + count, 0),
    );
    expect(await cards()).toEqual(before);
  });

  it('moves the dates, and the next answer goes on from the new ones', async () => {
    const before = await cards();
    await updateStudySettings(TestDataSource, reader.id, { retention: 0.97 });

    const { moved } = await moveDates(TestDataSource, reader.id);

    const after = await cards();
    expect(moved).toBe(2);
    for (const [i, card] of after.entries()) {
      const old = before[i];
      if (card.word_id === KAO.id) expect(card).toEqual(old);
      else {
        expect(card.interval_days).toBeLessThan(old?.interval_days ?? 0);
        expect(card.given).toBe(card.interval_days);
      }
    }
    // Undoing the next answer rebuilds the card from its history: it has to come back to the new date.
    const answer = knew(TABERU, now);
    await save(answer);
    await undoReview(TestDataSource, reader.id, answer.clientId);
    expect(await cards()).toEqual(after);
  });

  it('puts the dates back, except on words answered since', async () => {
    const before = await cards();
    await updateStudySettings(TestDataSource, reader.id, { retention: 0.97 });
    const { batch } = await moveDates(TestDataSource, reader.id);
    await save(knew(NOMU, now));
    const answered = (await cards()).find((card) => card.word_id === NOMU.id);

    expect(await undoMovedDates(TestDataSource, other.id, String(batch))).toBeNull();
    expect(await undoMovedDates(TestDataSource, reader.id, String(batch))).toEqual({ cards: 1 });

    const after = await cards();
    expect(after.find((card) => card.word_id === TABERU.id)).toEqual(before.find((card) => card.word_id === TABERU.id));
    expect(after.find((card) => card.word_id === NOMU.id)).toEqual(answered);
    expect(await undoMovedDates(TestDataSource, reader.id, String(batch))).toBeNull();
  });

  it('leaves alone a word that waits already, and one put off until tomorrow', async () => {
    await TestDataSource.query(
      `UPDATE "StudyCard" SET due_at = due_at - interval '400 days', last_review_at = last_review_at - interval '400 days'
        WHERE user_id = $1 AND state = 2`,
      [reader.id],
    );
    // Its days would be fewer, but they were over long ago.
    expect(await preview({ retention: 0.97 })).toMatchObject({ moved: 0 });

    await actOnCards(TestDataSource, reader.id, 'later', [keyOf(NOMU)]);
    const { moved, before, after } = await preview({});
    expect(moved).toBe(0);
    expect(before.slice(0, 3)).toEqual([1, 1, 0]);
    expect(after).toEqual(before);
  });

  it('does not bring a word put off sooner than the reader said, and undoing keeps their day', async () => {
    const dueIn = (days: number) =>
      TestDataSource.query(
        `UPDATE "StudyCard" SET due_at = date_trunc('day', now()) + make_interval(days => $2, hours => 4)
          WHERE user_id = $1 AND word_id = $3`,
        [reader.id, days, NOMU.id],
      );
    // Far beyond its own days, as if it had been put off again and again.
    await dueIn(300);
    const putOff = await cards();
    await updateStudySettings(TestDataSource, reader.id, { retention: 0.97 });
    const { moved, batch } = await moveDates(TestDataSource, reader.id);
    expect(moved).toBe(1);
    const due = async () => (await cards()).find((card) => card.word_id === NOMU.id)?.due_at;
    expect(await due()).toEqual(putOff.find((card) => card.word_id === NOMU.id)?.due_at);

    // One day beyond them: a lower goal gives more days than that, and undoing goes back to the day it was on.
    await undoMovedDates(TestDataSource, reader.id, String(batch));
    expect(await cards()).toEqual(putOff);
    const own = putOff.find((card) => card.word_id === NOMU.id)?.interval_days ?? 0;
    await dueIn(own - 20 + 1);
    const dayLater = await cards();
    await updateStudySettings(TestDataSource, reader.id, { retention: 0.8 });
    const second = await moveDates(TestDataSource, reader.id);
    expect(second.moved).toBe(2);
    await undoMovedDates(TestDataSource, reader.id, String(second.batch));
    expect(await cards()).toEqual(dayLater);
  });

  it('counts every word with a date in the columns, and only the ones not paused', async () => {
    await TestDataSource.query(`UPDATE "StudyCard" SET due_at = now() + interval '3 days' WHERE user_id = $1`, [
      reader.id,
    ]);
    const all = (days: number[]) => days.reduce((sum, count) => sum + count, 0);
    expect(all((await preview({})).before)).toBe(2);
    // It arrived already learned: no answer to work out another date from, but it is still there on its day.
    await TestDataSource.query(
      `UPDATE "StudyReview" SET rating = 0 WHERE user_id = $1 AND card_id = (
         SELECT id FROM "StudyCard" WHERE user_id = $1 AND word_id = $2)`,
      [reader.id, TABERU.id],
    );
    const learned = await preview({ retention: 0.97 });
    expect([all(learned.before), all(learned.after), learned.moved]).toEqual([2, 2, 1]);

    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(TABERU)]);
    expect(all((await preview({})).before)).toBe(1);
  });

  it('leaves alone a word marked as known, which has no answer to go by', async () => {
    await actOnCards(TestDataSource, reader.id, 'known', [keyOf(TABERU)]);
    const result = await preview({ retention: 0.97 });
    expect(result.after.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(1);
  });
});
