import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The words to study of each sentence of a title, packed (`app/services/study/showSentences.ts`), so that the study area
 * reads one row instead of every sentence of the title in Elasticsearch. `data:sync` fills it (`title_figures`). */
export class MediaStudySentences1802700000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "MediaStudySentences" (
        "media_id" integer PRIMARY KEY REFERENCES "Media"("id") ON DELETE CASCADE,
        "data" bytea NOT NULL,
        "figures_key" varchar(96) NOT NULL,
        "computed_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // It is packed already: trying to compress it again only makes it slower to read.
    await db.query(`ALTER TABLE "MediaStudySentences" ALTER COLUMN "data" SET STORAGE EXTERNAL`);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "MediaStudySentences"');
  }
}
