import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `DerivedData`: which version of each derived dataset (word derivations, gloss terms, frequency, grammar tags, title
 * stats) this database holds and when it was built. `npm run data:sync` reads it to rebuild only what is out of date;
 * see `app/services/derivedData/registry.ts`. The search index keeps its own stamp in its `_meta`, because Postgres and
 * Elasticsearch can be restored apart.
 */
export class DerivedData1793800000000 implements MigrationInterface {
  name = 'DerivedData1793800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "DerivedData" (
        "name" varchar(64) PRIMARY KEY,
        "version" text NOT NULL,
        "built_at" timestamptz NOT NULL
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "DerivedData"`);
  }
}
