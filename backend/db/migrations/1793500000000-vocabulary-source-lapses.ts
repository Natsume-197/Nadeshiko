import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds packed Anki metadata array columns (`lapses`, `is_leech`, `card_count`, `suspended_count`)
 * to `UserVocabularySource` so AnkiConnect imports can mirror Anki's real `leech` tag and track
 * per-card suspension counts (e.g. "1 of 2 cards suspended") in My Vocabulary.
 */
export class VocabularySourceLapses1793500000000 implements MigrationInterface {
  name = 'VocabularySourceLapses1793500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        ADD COLUMN IF NOT EXISTS "lapses" smallint[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS "is_leech" boolean[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS "card_count" smallint[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS "suspended_count" smallint[] NOT NULL DEFAULT '{}'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        DROP COLUMN IF EXISTS "suspended_count",
        DROP COLUMN IF EXISTS "card_count",
        DROP COLUMN IF EXISTS "is_leech",
        DROP COLUMN IF EXISTS "lapses"
    `);
  }
}
