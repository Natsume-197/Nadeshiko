import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaAnilistMetrics1795100000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        ADD COLUMN "anilist_score" int,
        ADD COLUMN "anilist_popularity" int
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "anilist_score",
        DROP COLUMN IF EXISTS "anilist_popularity"
    `);
  }
}
