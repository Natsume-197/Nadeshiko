import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Extend `grammar.point` and `grammar.unit` to support Non-JLPT points (`level = 0`) and a top-level `meaning`
 * column so search-only points (`lesson = false`) can carry a short gloss for the search bar popover without a full
 * lesson page.
 */
export class GrammarNonJlpt1793300000000 implements MigrationInterface {
  name = 'GrammarNonJlpt1793300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE grammar.unit DROP CONSTRAINT IF EXISTS unit_level_check`);
    await queryRunner.query(`ALTER TABLE grammar.unit ADD CONSTRAINT unit_level_check CHECK (level BETWEEN 0 AND 5)`);
    await queryRunner.query(`ALTER TABLE grammar.point DROP CONSTRAINT IF EXISTS point_level_check`);
    await queryRunner.query(`ALTER TABLE grammar.point ADD CONSTRAINT point_level_check CHECK (level BETWEEN 0 AND 5)`);
    await queryRunner.query(`ALTER TABLE grammar.point ADD COLUMN IF NOT EXISTS meaning text NOT NULL DEFAULT ''`);
    await queryRunner.query(`
      UPDATE grammar.point
         SET meaning = COALESCE(text->>'meaning', '')
       WHERE meaning = '' AND text IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE grammar.point DROP COLUMN IF EXISTS meaning`);
    await queryRunner.query(`DELETE FROM grammar.point WHERE level = 0`);
    await queryRunner.query(`DELETE FROM grammar.unit WHERE level = 0`);
    await queryRunner.query(`ALTER TABLE grammar.point DROP CONSTRAINT IF EXISTS point_level_check`);
    await queryRunner.query(`ALTER TABLE grammar.point ADD CONSTRAINT point_level_check CHECK (level BETWEEN 1 AND 5)`);
    await queryRunner.query(`ALTER TABLE grammar.unit DROP CONSTRAINT IF EXISTS unit_level_check`);
    await queryRunner.query(`ALTER TABLE grammar.unit ADD CONSTRAINT unit_level_check CHECK (level BETWEEN 1 AND 5)`);
  }
}
