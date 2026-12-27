import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Learning an episode before watching it, and going over it afterwards (task 73, phase 4). */
export class StudyShows1797000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // The plan of a source: "ready_by" is its date, "ready_share" how much of the sentences to understand by then (null:
    // all of its words), and "plan_start" what the reader was told when they made it, to say how far they have come.
    await db.query('ALTER TABLE "StudySource" ADD COLUMN "ready_share" smallint');
    await db.query('ALTER TABLE "StudySource" ADD COLUMN "plan_start" jsonb');
    // Said by the reader, not by their tracker: its rows are replaced whole at every sync, and many have none.
    await db.query('ALTER TABLE "StudySource" ADD COLUMN "watched_at" timestamptz');
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "StudySource" DROP COLUMN IF EXISTS "watched_at"');
    await db.query('ALTER TABLE "StudySource" DROP COLUMN IF EXISTS "plan_start"');
    await db.query('ALTER TABLE "StudySource" DROP COLUMN IF EXISTS "ready_share"');
  }
}
