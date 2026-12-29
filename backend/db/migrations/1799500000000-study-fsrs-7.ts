import type { MigrationInterface, QueryRunner } from 'typeorm';

/** FSRS-7, for the readers who choose it (task 73). It keeps two memories of a card. `stability` stays what it was, the
 * days until recall falls to 90%, so everything that orders or shows cards by it works with both versions. */
export class StudyFsrs71799500000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(
      `ALTER TABLE "StudyCard" ADD COLUMN "stability_slow" double precision, ADD COLUMN "stability_fast" double precision`,
    );
  }

  async down(db: QueryRunner) {
    await db.query(
      'ALTER TABLE "StudyCard" DROP COLUMN IF EXISTS "stability_slow", DROP COLUMN IF EXISTS "stability_fast"',
    );
  }
}
