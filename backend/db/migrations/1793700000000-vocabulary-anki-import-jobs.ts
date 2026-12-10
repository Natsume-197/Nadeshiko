import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Background AnkiConnect imports and the `new` vocabulary state.
 *
 * - `UserVocabularyImport` (created unused in 1792600000000) becomes the status row for a chunked Anki upload: the
 *   browser uploads chunks, the last one queues a pg-boss job, and the browser polls the row.
 * - `UserVocabularyImportChunk` stages the uploaded items until the job applies them in one transaction.
 * - State 5 (`new`, an unreviewed Anki card) becomes valid for manual marks; `UserVocabulary.new_count` counts it.
 */
export class VocabularyAnkiImportJobs1793700000000 implements MigrationInterface {
  name = 'VocabularyAnkiImportJobs1793700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularyImport"
        ADD COLUMN IF NOT EXISTS "chunk_total" integer NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS "replace_existing" boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS "config" jsonb,
        ADD COLUMN IF NOT EXISTS "skipped_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "duration_ms" integer,
        ADD COLUMN IF NOT EXISTS "started_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now()
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "UserVocabularyImportChunk" (
        "import_id" integer NOT NULL,
        "chunk_index" integer NOT NULL,
        "item_count" integer NOT NULL,
        "items" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_vocab_import_chunk" PRIMARY KEY ("import_id", "chunk_index"),
        CONSTRAINT "FK_user_vocab_import_chunk_import" FOREIGN KEY ("import_id")
          REFERENCES "UserVocabularyImport"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "UserVocabularyMark" DROP CONSTRAINT IF EXISTS "CHK_user_vocab_mark_state"
    `);
    await queryRunner.query(`
      ALTER TABLE "UserVocabularyMark"
        ADD CONSTRAINT "CHK_user_vocab_mark_state" CHECK ("state" IN (1, 2, 3, 4, 5))
    `);

    await queryRunner.query(`
      ALTER TABLE "UserVocabulary" ADD COLUMN IF NOT EXISTS "new_count" integer NOT NULL DEFAULT 0
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "UserVocabulary" DROP COLUMN IF EXISTS "new_count"`);
    // `new` marks have no older equivalent; they become plain `unknown` before the narrower check returns.
    await queryRunner.query(`DELETE FROM "UserVocabularyMark" WHERE "state" = 5`);
    await queryRunner.query(`
      ALTER TABLE "UserVocabularyMark" DROP CONSTRAINT IF EXISTS "CHK_user_vocab_mark_state"
    `);
    await queryRunner.query(`
      ALTER TABLE "UserVocabularyMark"
        ADD CONSTRAINT "CHK_user_vocab_mark_state" CHECK ("state" IN (1, 2, 3, 4))
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularyImportChunk"`);
    await queryRunner.query(`
      ALTER TABLE "UserVocabularyImport"
        DROP COLUMN IF EXISTS "updated_at",
        DROP COLUMN IF EXISTS "started_at",
        DROP COLUMN IF EXISTS "duration_ms",
        DROP COLUMN IF EXISTS "skipped_count",
        DROP COLUMN IF EXISTS "config",
        DROP COLUMN IF EXISTS "replace_existing",
        DROP COLUMN IF EXISTS "chunk_total"
    `);
  }
}
