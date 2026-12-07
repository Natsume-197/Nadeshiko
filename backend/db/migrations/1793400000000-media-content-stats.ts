import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaContentStats1793400000000 implements MigrationInterface {
  name = 'MediaContentStats1793400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "Media"
        ADD COLUMN IF NOT EXISTS "character_count" integer,
        ADD COLUMN IF NOT EXISTS "word_count" integer,
        ADD COLUMN IF NOT EXISTS "unique_word_count" integer,
        ADD COLUMN IF NOT EXISTS "avg_sentence_length" real,
        ADD COLUMN IF NOT EXISTS "avg_difficulty" integer
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "avg_difficulty",
        DROP COLUMN IF EXISTS "avg_sentence_length",
        DROP COLUMN IF EXISTS "unique_word_count",
        DROP COLUMN IF EXISTS "word_count",
        DROP COLUMN IF EXISTS "character_count"
    `);
  }
}
