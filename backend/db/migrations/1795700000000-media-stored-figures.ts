import type { MigrationInterface, QueryRunner } from 'typeorm';

/** A title's figures that are the same for every visitor (`app/services/media/storedFigures.ts`): grammar counts and
 * the reference vocabulary charts per title, and the minute chart and word list per opened episode. A visit reads them
 * instead of querying Elasticsearch. `data:sync` fills the title-wide ones (`title_figures`). */
export class MediaStoredFigures1795700000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "MediaStoredFigures" (
        "media_id" integer NOT NULL REFERENCES "Media"("id") ON DELETE CASCADE,
        "kind" varchar(32) NOT NULL,
        "part" varchar(32) NOT NULL DEFAULT '',
        "data" jsonb NOT NULL,
        "figures_key" varchar(96) NOT NULL,
        "computed_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY ("media_id", "kind", "part")
      )
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "MediaStoredFigures"');
  }
}
