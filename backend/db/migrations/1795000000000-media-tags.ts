import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaTags1795000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        ADD COLUMN "tags" text[] NOT NULL DEFAULT '{}'
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "tags"
    `);
  }
}
