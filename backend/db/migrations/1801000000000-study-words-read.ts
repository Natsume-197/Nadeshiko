import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The words of a show, a list or a text are only read: writing is for a deck of kanji. A source that was set to write
 * its words, or to read and write them, goes back to reading them. The writing cards it already made stay, with their
 * reviews.
 */
export class StudyWordsRead1801000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`UPDATE "StudySource" SET options = options - 'practice' WHERE options ? 'practice'`);
  }

  async down() {
    // Which sources wrote their words is not kept: they all go on reading them.
  }
}
