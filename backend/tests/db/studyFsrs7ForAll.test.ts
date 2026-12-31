import { beforeEach, describe, expect, it } from 'vitest';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import type { User } from '@app/models';
import { loadStudySettings, updateStudySettings, type StudySettingsPatch } from '@app/services/study/settings';
import { StudyFsrs7ForAll1802000000000 } from '../../db/migrations/1802000000000-study-fsrs-7-for-all';
import { seedCoreFixtures } from '../fixtures/core';
import { setupTestSuite, TestDataSource } from '../helpers/setup';

setupTestSuite();

let reader: User;
const OF_SIX = usualWeights(6).map((weight, i) => (i === 2 ? 3 : weight));

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
});

const migrate = async () => {
  const runner = TestDataSource.createQueryRunner();
  const migration = new StudyFsrs7ForAll1802000000000();
  try {
    await migration.down(runner);
    await migration.up(runner);
  } finally {
    await runner.release();
  }
};
const stored = async () =>
  (
    await TestDataSource.query(
      `SELECT options->>'fsrs' AS fsrs, weights_checked_at IS NULL AS waits, weights_reviews AS reviews,
              weights_kept AS kept
         FROM "StudySettings" WHERE user_id = $1`,
      [reader.id],
    )
  )[0];
const set = (patch: StudySettingsPatch) => updateStudySettings(TestDataSource, reader.id, patch);

describe('FSRS-7 for every reader', () => {
  it.each<[string, StudySettingsPatch, object]>([
    ['the usual weights', { options: { fsrs: 6 } }, {}],
    [
      'weights learned from their answers',
      { weights: OF_SIX, weightsFrom: 'fit' },
      { 6: { weights: OF_SIX, weightsFrom: 'fit', weightsReviews: 900, weightsLookedAt: null } },
    ],
  ])('takes there who had %s, keeps all they had, and has their cards worked out again', async (_, patch, kept) => {
    await set({ newPerDay: 25, options: { buttons: 4 } });
    const { weightsAt } = await set(patch);
    await TestDataSource.query('UPDATE "StudySettings" SET weights_reviews = 900, weights_checked_at = now()');

    await migrate();

    expect(await loadStudySettings(TestDataSource, reader.id)).toMatchObject({
      newPerDay: 25,
      weights: null,
      weightsFrom: null,
      options: { fsrs: 7, buttons: 4 },
    });
    const now = await stored();
    expect(now).toMatchObject({ fsrs: '7', waits: true, reviews: 0, kept });
    expect(now.kept[6]?.weightsAt ?? null).toBe(weightsAt);
  });

  it.each(['hand', 'import'] as const)('leaves alone the weights that somebody brought: %s', async (weightsFrom) => {
    const before = await set({ weights: OF_SIX, weightsFrom });
    // From before the version was written down.
    await TestDataSource.query(`UPDATE "StudySettings" SET options = options - 'fsrs', weights_checked_at = now()`);

    await migrate();

    expect(await loadStudySettings(TestDataSource, reader.id)).toEqual(before);
    expect(await stored()).toMatchObject({ fsrs: '6', waits: false });
  });

  it('does nothing to who had it already', async () => {
    const before = await set({ weights: [...usualWeights(7)], weightsFrom: 'fit' });
    await TestDataSource.query('UPDATE "StudySettings" SET weights_checked_at = now()');
    await migrate();
    expect(await loadStudySettings(TestDataSource, reader.id)).toEqual(before);
    expect(await stored()).toMatchObject({ waits: false });
  });

  it('is what undoing an import goes back to', async () => {
    const side = (weights: number[] | null) => ({ weights, options: { fsrs: 6 } });
    await TestDataSource.query(`INSERT INTO "StudyBatch" (user_id, kind, before) VALUES ($1, 'import', $2)`, [
      reader.id,
      JSON.stringify({ settings: { was: side(null), now: side(OF_SIX) } }),
    ]);
    await migrate();
    const [{ before }] = await TestDataSource.query('SELECT before FROM "StudyBatch"');
    expect(before.settings.was.options.fsrs).toBe(7);
    expect(before.settings.now.options.fsrs).toBe(6);
  });
});
