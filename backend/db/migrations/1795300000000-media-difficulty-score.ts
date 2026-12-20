import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaDifficultyScore1795300000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        ADD COLUMN "difficulty_score" real
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "difficulty_score"
    `);
  }
}
