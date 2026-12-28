import type { MigrationInterface, QueryRunner } from 'typeorm';

/** When the reader last stopped reviewing their Anki deck here (task 73): the answers before it can go to Anki at once. */
export class AnkiDeckDone1799900000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiDeck" ADD "done_at" timestamptz');
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiDeck" DROP "done_at"');
  }
}
