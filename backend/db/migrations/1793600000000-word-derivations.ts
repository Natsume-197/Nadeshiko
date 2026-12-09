import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Derivation families for i+N: `dict.word_derivation` links a word to the words built from it by regular grammar
 * (約束 → お約束, 見る → 見れる, 食べる → 食べ過ぎる), and `UserVocabulary.covered_ids` holds the derived words a
 * reader knows through their base. NULL means "not computed yet": the profile is recomputed on its next read.
 * `User.derivation_groups` is the families a reader turned on; NULL means the defaults.
 */
export class WordDerivations1793600000000 implements MigrationInterface {
  name = 'WordDerivations1793600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS dict.word_derivation (
        base_id integer NOT NULL,
        derived_id integer NOT NULL,
        category smallint NOT NULL,
        PRIMARY KEY (base_id, derived_id)
      )`);
    await queryRunner.query(`ALTER TABLE "UserVocabulary" ADD COLUMN IF NOT EXISTS "covered_ids" integer[]`);
    await queryRunner.query(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "derivation_groups" text[]`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "User" DROP COLUMN IF EXISTS "derivation_groups"`);
    await queryRunner.query(`ALTER TABLE "UserVocabulary" DROP COLUMN IF EXISTS "covered_ids"`);
    await queryRunner.query(`DROP TABLE IF EXISTS dict.word_derivation`);
  }
}
