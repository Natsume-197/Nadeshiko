import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Schema for Smart Search / "Sentences at your level" (task 56):
 * - Packed per-user, per-source vocabulary storage (`UserVocabularySource`) + merged search snapshot (`UserVocabulary`)
 * - Row-per-item tables only where counts are small (`UserVocabularyMark`, `UserVocabularyAlias`, `UserVocabularyUnmatched`)
 * - Global curated/rule-based `WordSet` + one-row-per-subscription `UserWordSet`
 * - Chunked import tracking (`UserVocabularyImport`), `AnkiSyncConfig`, and atomic daily free quota (`SmartSearchQuotaUsage`)
 * - `Tier.features` (`text[]`) and `User.smart_search_trial_ends_at` for tier gating and 7-day trials.
 */
export class SmartSearchVocabulary1792600000000 implements MigrationInterface {
  name = 'SmartSearchVocabulary1792600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "User"
        ADD COLUMN IF NOT EXISTS "vocabulary_revision" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "frequency_bootstrap_rank" integer,
        ADD COLUMN IF NOT EXISTS "smart_search_trial_ends_at" timestamptz
    `);

    await queryRunner.query(`
      ALTER TABLE "Tier"
        ADD COLUMN IF NOT EXISTS "features" text[] NOT NULL DEFAULT '{}'
    `);

    // Grant 'smart-search' to paid tiers (Seed / plus and above) idempotently.
    await queryRunner.query(`
      UPDATE "Tier"
         SET "features" = array_append("features", 'smart-search')
       WHERE ("patreon_tier_id" IS NOT NULL OR "monthly_request_boosts" > 0)
         AND NOT ('smart-search' = ANY("features"))
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabularySource" (
        "user_id" integer NOT NULL,
        "source" varchar(24) NOT NULL,
        "word_ids" integer[] NOT NULL DEFAULT '{}',
        "states" smallint[] NOT NULL DEFAULT '{}',
        "observed_at" bigint[] NOT NULL DEFAULT '{}',
        "revision" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "source"),
        CONSTRAINT "FK_user_vocab_source_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabularyMark" (
        "user_id" integer NOT NULL,
        "word_id" integer NOT NULL,
        "state" smallint NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "word_id"),
        CONSTRAINT "FK_user_vocab_mark_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_user_vocab_mark_state" CHECK ("state" IN (1, 2, 3, 4))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "WordSet" (
        "id" SERIAL PRIMARY KEY,
        "slug" varchar(64) NOT NULL,
        "name" varchar(120) NOT NULL,
        "description" text,
        "rule_json" jsonb,
        "word_ids" integer[] NOT NULL DEFAULT '{}',
        "exclusions" integer[] NOT NULL DEFAULT '{}',
        "word_count" integer NOT NULL DEFAULT 0,
        "revision" integer NOT NULL DEFAULT 1,
        "regenerated_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_word_set_slug" UNIQUE ("slug")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "UserWordSet" (
        "user_id" integer NOT NULL,
        "set_id" integer NOT NULL,
        "state" smallint NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "set_id"),
        CONSTRAINT "FK_user_word_set_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_user_word_set_set" FOREIGN KEY ("set_id") REFERENCES "WordSet"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_user_word_set_state" CHECK ("state" IN (1, 4))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabulary" (
        "user_id" integer PRIMARY KEY,
        "known_ids" integer[] NOT NULL DEFAULT '{}',
        "ignored_ids" integer[] NOT NULL DEFAULT '{}',
        "known_count" integer NOT NULL DEFAULT 0,
        "learning_count" integer NOT NULL DEFAULT 0,
        "ignored_count" integer NOT NULL DEFAULT 0,
        "revision" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_user_vocab_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabularyAlias" (
        "user_id" integer NOT NULL,
        "raw" text NOT NULL,
        "word_id" integer,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "raw"),
        CONSTRAINT "FK_user_vocab_alias_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabularyUnmatched" (
        "id" SERIAL PRIMARY KEY,
        "user_id" integer NOT NULL,
        "source" varchar(24) NOT NULL,
        "note_id" bigint,
        "raw" text NOT NULL,
        "reason" varchar(32) NOT NULL,
        "candidates" integer[],
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_user_vocab_unmatched_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_user_vocab_unmatched_user_source" ON "UserVocabularyUnmatched" ("user_id", "source")
    `);

    await queryRunner.query(`
      CREATE TABLE "UserVocabularyImport" (
        "id" SERIAL PRIMARY KEY,
        "user_id" integer NOT NULL,
        "source" varchar(24) NOT NULL,
        "status" varchar(24) NOT NULL DEFAULT 'reading',
        "total_items" integer NOT NULL DEFAULT 0,
        "processed_items" integer NOT NULL DEFAULT 0,
        "matched_count" integer NOT NULL DEFAULT 0,
        "unmatched_count" integer NOT NULL DEFAULT 0,
        "ambiguous_count" integer NOT NULL DEFAULT 0,
        "apply_mode" varchar(16) NOT NULL DEFAULT 'auto',
        "error_message" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "completed_at" timestamptz,
        CONSTRAINT "FK_user_vocab_import_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_user_vocab_import_status" CHECK ("status" IN ('reading', 'processing', 'ready', 'needs_review', 'applied', 'cancelled', 'failed'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_user_vocab_import_user_created" ON "UserVocabularyImport" ("user_id", "created_at" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE "AnkiSyncConfig" (
        "user_id" integer PRIMARY KEY,
        "decks_query" text NOT NULL DEFAULT '',
        "note_type" varchar(120),
        "word_field" varchar(120),
        "reading_field" varchar(120),
        "mature_interval_days" integer NOT NULL DEFAULT 21,
        "include_suspended" boolean NOT NULL DEFAULT false,
        "last_refresh_at" timestamptz,
        "last_full_read_at" timestamptz,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_anki_sync_config_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "SmartSearchQuotaUsage" (
        "user_id" integer NOT NULL,
        "usage_date" date NOT NULL,
        "search_hashes" text[] NOT NULL DEFAULT '{}',
        "count" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "usage_date"),
        CONSTRAINT "FK_smart_search_quota_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "SmartSearchQuotaUsage"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "AnkiSyncConfig"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_user_vocab_import_user_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularyImport"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_user_vocab_unmatched_user_source"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularyUnmatched"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularyAlias"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabulary"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserWordSet"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "WordSet"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularyMark"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "UserVocabularySource"`);
    await queryRunner.query(`ALTER TABLE "Tier" DROP COLUMN IF EXISTS "features"`);
    await queryRunner.query(`
      ALTER TABLE "User"
        DROP COLUMN IF EXISTS "smart_search_trial_ends_at",
        DROP COLUMN IF EXISTS "frequency_bootstrap_rank",
        DROP COLUMN IF EXISTS "vocabulary_revision"
    `);
  }
}
