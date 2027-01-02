import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Clears orphaned Mastered/Ignored manual marks on words that already have an active, unsuspended reading card
 * (left behind by earlier imports before the importer cleared marks on active cards). */
export class CleanActiveCardMarks1803100000000 implements MigrationInterface {
  name = 'CleanActiveCardMarks1803100000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`
      WITH deleted AS (
        DELETE FROM "UserVocabularyMark" m
         WHERE m.state IN (1, 4)
           AND EXISTS (
                 SELECT 1 FROM "StudyCard" c
                  WHERE c.user_id = m.user_id
                    AND c.kind = 0
                    AND c.removed_at IS NULL
                    AND c.suspended_at IS NULL
                    AND c.word_id = CASE WHEN m.word_id = 2842390 THEN 1311110 ELSE m.word_id END
               )
        RETURNING m.user_id
      )
      UPDATE "UserVocabulary" v
         SET covered_ids = NULL
       WHERE v.user_id IN (SELECT DISTINCT user_id FROM deleted)
    `);
  }

  async down(): Promise<void> {
    // Irreversible data cleanup of contradictory marks on active unsuspended cards.
  }
}
