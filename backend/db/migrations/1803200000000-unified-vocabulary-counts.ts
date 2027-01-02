import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds per-state counts for the unified 7-state vocabulary model (`mature`, `mastered`, `young`, `learning`, `new`,
 * `suspended`, `ignored`) and marks existing snapshots for recomputation on next read. */
export class UnifiedVocabularyCounts1803200000000 implements MigrationInterface {
  name = 'UnifiedVocabularyCounts1803200000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`
      ALTER TABLE "UserVocabulary"
        ADD COLUMN "mature_count" int NOT NULL DEFAULT 0,
        ADD COLUMN "mastered_count" int NOT NULL DEFAULT 0,
        ADD COLUMN "young_count" int NOT NULL DEFAULT 0,
        ADD COLUMN "suspended_count" int NOT NULL DEFAULT 0
    `);
    await db.query(`UPDATE "UserVocabulary" SET covered_ids = NULL`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`
      ALTER TABLE "UserVocabulary"
        DROP COLUMN "suspended_count",
        DROP COLUMN "young_count",
        DROP COLUMN "mastered_count",
        DROP COLUMN "mature_count"
    `);
  }
}
