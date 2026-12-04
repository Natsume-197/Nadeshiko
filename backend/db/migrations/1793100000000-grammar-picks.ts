import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A lesson's chosen sentences, stored (task 57). Choosing them reads a point's 20,000 shortest sentences, which takes
 * several seconds on a cold cache at full corpus size; `grammar:tag` now chooses them once and a lesson reads them
 * back. Null means "choose on the next read": the import clears them when a lesson's text, pins or hidden list change.
 */
export class GrammarPicks1793100000000 implements MigrationInterface {
  name = 'GrammarPicks1793100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE grammar.point ADD COLUMN picks jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE grammar.point DROP COLUMN IF EXISTS picks`);
  }
}
