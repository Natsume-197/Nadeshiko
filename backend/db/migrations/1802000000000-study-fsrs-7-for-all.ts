import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The weights that a reader brought, from another app or by hand. They say which FSRS they are for. */
const BROUGHT = `weights IS NOT NULL AND weights_from IS DISTINCT FROM 'fit'`;

/**
 * FSRS-7 for every reader. Version 6 was stored with any other setting, so it does not say that anybody chose it.
 *
 * What was learned from their answers for FSRS-6 is of no use to the other one, and is kept for the day they go back.
 * An empty `weights_checked_at` asks for others, and for the memory of their cards to be worked out again; until then
 * each card goes on from the one it has. No date moves.
 */
export class StudyFsrs7ForAll1802000000000 implements MigrationInterface {
  name = 'StudyFsrs7ForAll1802000000000';

  public async up(db: QueryRunner): Promise<void> {
    // "weights_kept": what there is for the version of FSRS that is not in use, by its number.
    // "weights_looked_at": when they were last put to the test, with the answers of "weights_reviews".
    // "fit_asked_at": when the reader asked for that, until it is done.
    await db.query(`
      ALTER TABLE "StudySettings"
        ADD COLUMN "weights_kept" jsonb NOT NULL DEFAULT '{}',
        ADD COLUMN "weights_looked_at" timestamptz,
        ADD COLUMN "fit_asked_at" timestamptz
    `);
    await db.query(`
      UPDATE "StudySettings"
         SET options = jsonb_set(COALESCE(options, '{}'), '{fsrs}', '7'),
             weights_kept = CASE WHEN weights IS NULL THEN '{}' ELSE jsonb_build_object('6', jsonb_build_object(
               'weights', to_jsonb(weights), 'weightsFrom', weights_from,
               'weightsAt', floor(extract(epoch FROM weights_at) * 1000),
               'weightsReviews', weights_reviews, 'weightsLookedAt', NULL)) END,
             weights = NULL, weights_from = NULL, weights_at = NULL, weights_reviews = 0, weights_checked_at = NULL
       WHERE COALESCE(options->>'fsrs', '6') = '6' AND NOT (${BROUGHT})
    `);
    // The ones that never said which version theirs are of: the usual one is another now.
    await db.query(`
      UPDATE "StudySettings" SET options = jsonb_set(COALESCE(options, '{}'), '{fsrs}', '6')
       WHERE ${BROUGHT} AND cardinality(weights) <> 34 AND NOT COALESCE(options, '{}') ? 'fsrs'
    `);
    // Undoing an import goes back to the settings of before it, which are these now.
    for (const side of ['was', 'now']) {
      await db.query(`
        UPDATE "StudyBatch" SET before = jsonb_set(before, '{settings,${side},options,fsrs}', '7')
         WHERE before #>> '{settings,${side},options,fsrs}' = '6' AND before #>> '{settings,${side},weights}' IS NULL
      `);
    }
  }

  /** Who had chosen which is not known, and FSRS-7 was there before. */
  public async down(db: QueryRunner): Promise<void> {
    await db.query(`
      ALTER TABLE "StudySettings"
        DROP COLUMN "weights_kept", DROP COLUMN "weights_looked_at", DROP COLUMN "fit_asked_at"
    `);
  }
}
