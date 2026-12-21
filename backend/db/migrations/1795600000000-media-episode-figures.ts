import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Every episode's figures per title (`app/services/media/episodeFigures.ts`), so the title page reads them instead of
 * aggregating the title's sentences in Elasticsearch on each visit. `data:sync` fills them (`episode_figures`). */
export class MediaEpisodeFigures1795600000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "MediaEpisodeFigures" (
        "media_id" integer PRIMARY KEY REFERENCES "Media"("id") ON DELETE CASCADE,
        "episodes" jsonb NOT NULL,
        "figures_key" varchar(64) NOT NULL,
        "computed_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "MediaEpisodeFigures"');
  }
}
