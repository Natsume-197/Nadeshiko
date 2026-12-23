import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Store per-sense JMdict example sentences (from `jmdict-examples-eng`) on `dict.sense`.
 * Resets `dict.source` for `jmdict` so the next refresh/setup immediately imports the examples asset
 * even when the upstream release tag has not changed yet.
 */
export class DictionarySenseExamples1795800000000 implements MigrationInterface {
  name = 'DictionarySenseExamples1795800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE dict.sense ADD COLUMN IF NOT EXISTS examples jsonb NOT NULL DEFAULT '[]'`);
    await queryRunner.query(`UPDATE dict.source SET version = '' WHERE name = 'jmdict'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE dict.sense DROP COLUMN IF EXISTS examples`);
  }
}
