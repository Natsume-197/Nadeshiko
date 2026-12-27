import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a reader chose for one of their decks (task 73): which of its words they study, and in what order. Only what
 * they changed is there. */
export class StudyDeckOptions1799400000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`ALTER TABLE "StudySource" ADD COLUMN "options" jsonb NOT NULL DEFAULT '{}'::jsonb`);
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "StudySource" DROP COLUMN IF EXISTS "options"');
  }
}
