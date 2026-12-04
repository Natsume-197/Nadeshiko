import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * English → Japanese lookup (task 62): every JMdict word under each English term its meanings contain (`eat`,
 * `put into the mouth`, `mouth`), with a score computed when the table is built. A search is one index range read:
 * `WHERE term = $1 ORDER BY score DESC LIMIT n`, answered from the index alone. No foreign key: the table is rebuilt
 * whole from `dict.*` (services/dictionary/glossTerms.ts), never edited row by row.
 */
export class DictionaryGlossTerms1792900000000 implements MigrationInterface {
  name = 'DictionaryGlossTerms1792900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE dict.gloss_term (
        term varchar NOT NULL,
        word_id integer NOT NULL,
        score real NOT NULL
      )`);
    await queryRunner.query(`CREATE INDEX gloss_term_lookup_idx ON dict.gloss_term (term, score DESC, word_id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE dict.gloss_term`);
  }
}
