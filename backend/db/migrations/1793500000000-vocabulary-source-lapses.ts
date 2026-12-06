import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a packed `lapses` (`smallint[]`) array column to `UserVocabularySource` so AnkiConnect
 * imports can track per-word lapse counts and surface Anki leeches in My Vocabulary.
 */
export class VocabularySourceLapses1793500000000 implements MigrationInterface {
  name = 'VocabularySourceLapses1793500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        ADD COLUMN IF NOT EXISTS "lapses" smallint[] NOT NULL DEFAULT '{}'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        DROP COLUMN IF EXISTS "lapses"
    `);
  }
}
