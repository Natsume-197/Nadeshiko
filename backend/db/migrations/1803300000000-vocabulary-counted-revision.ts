import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The `revision` that the per-state counts of `UserVocabulary` belong to. A deploy applies the migrations while the
 * version before still serves: that one writes a new `revision` and leaves this column and the newer counts as they
 * were, so a profile where the two differ is merged again on its next read. */
export class VocabularyCountedRevision1803300000000 implements MigrationInterface {
  name = 'VocabularyCountedRevision1803300000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "UserVocabulary" ADD COLUMN "counted_revision" int`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "UserVocabulary" DROP COLUMN "counted_revision"`);
  }
}
