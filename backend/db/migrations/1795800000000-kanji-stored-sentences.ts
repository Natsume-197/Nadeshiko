import type { MigrationInterface, QueryRunner } from 'typeorm';

/** A kanji page's example sentences and its sentence and title counts (`app/services/dictionary/kanjiSentences.ts`),
 * the same for every visitor. A visit reads them instead of searching the corpus; the `jobs` role rebuilds every
 * jōyō and JLPT kanji nightly, and a kanji nobody stored yet is built on its first visit. */
export class KanjiStoredSentences1795800000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "KanjiStoredSentences" (
        "character" varchar(2) PRIMARY KEY,
        "data" jsonb NOT NULL,
        "computed_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "KanjiStoredSentences"');
  }
}
