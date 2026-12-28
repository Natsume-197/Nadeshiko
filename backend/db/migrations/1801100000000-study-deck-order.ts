import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The reader can put their decks in another order. Until they do, all of them have the same position and the last one made
 * goes first, as before. */
export class StudyDeckOrder1801100000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('ALTER TABLE "StudyDeck" ADD COLUMN "position" integer NOT NULL DEFAULT 0');
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "StudyDeck" DROP COLUMN "position"');
  }
}
