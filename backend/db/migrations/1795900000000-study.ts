import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Studying words in Nadeshiko (task 73, `/study`).
 *
 * `StudyReview` is the truth and is never edited, only marked as undone. A `StudyCard` is what its reviews add up to
 * (`packages/nadeshiko-shared/src/study.ts`), kept so due cards can be found with an index.
 */
export class Study1795900000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "StudySettings" (
        "user_id" integer PRIMARY KEY,
        "new_per_day" smallint NOT NULL DEFAULT 10,
        "retention" double precision NOT NULL DEFAULT 0.9,
        "time_zone" varchar(64) NOT NULL DEFAULT 'UTC',
        "day_start_hour" smallint NOT NULL DEFAULT 4,
        "weights" double precision[],
        "weights_reviews" integer NOT NULL DEFAULT 0,
        "weights_checked_at" timestamptz,
        "options" jsonb NOT NULL DEFAULT '{}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_study_settings_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);

    // One card per word, reading and kind, wherever it was saved. "kind": 0 reading, 1 listening. "source_id": the deck
    // it is in, which is the source that gave its word, or none for the words the reader brings.
    // "state": 0 new, 1 learning, 2 review, 3 relearning. "segment_id": the scene it was saved from, shown the first
    // time, or every time when "pinned".
    await db.query(`
      CREATE TABLE "StudyCard" (
        "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "word_id" integer NOT NULL,
        "reading" varchar(80) NOT NULL,
        "kind" smallint NOT NULL DEFAULT 0,
        "state" smallint NOT NULL DEFAULT 0,
        "step" smallint NOT NULL DEFAULT 0,
        "stability" double precision,
        "difficulty" double precision,
        "due_at" timestamptz NOT NULL DEFAULT now(),
        "last_review_at" timestamptz,
        "interval_days" integer NOT NULL DEFAULT 0,
        "reps" integer NOT NULL DEFAULT 0,
        "lapses" integer NOT NULL DEFAULT 0,
        "suspended_at" timestamptz,
        "removed_at" timestamptz,
        "segment_id" integer,
        "pinned" boolean NOT NULL DEFAULT false,
        "added_from" varchar(16) NOT NULL,
        "source_id" integer,
        "meaning" varchar(500),
        "note" varchar(1000),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_study_card_word" UNIQUE ("user_id", "word_id", "reading", "kind"),
        CONSTRAINT "FK_study_card_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`
      CREATE INDEX "IDX_study_card_due" ON "StudyCard" ("user_id", "state", "due_at")
       WHERE "suspended_at" IS NULL AND "removed_at" IS NULL
    `);

    // "client_id" is made by the device that reviewed, so sending a review twice stores it once.
    // "interval" is what the review gave: days when positive, seconds when negative, as in Anki's own history.
    // "rating": 1 to 4, or 0 for a reset. "origin": 0 here, 1 Anki, 2 an import.
    await db.query(`
      CREATE TABLE "StudyReview" (
        "user_id" integer NOT NULL,
        "client_id" uuid NOT NULL,
        "card_id" bigint NOT NULL,
        "reviewed_at" timestamptz NOT NULL,
        "undone_at" timestamptz,
        "interval" integer NOT NULL DEFAULT 0,
        "duration_ms" integer NOT NULL DEFAULT 0,
        "segment_id" integer,
        "rating" smallint NOT NULL,
        "state_before" smallint NOT NULL,
        "origin" smallint NOT NULL DEFAULT 0,
        CONSTRAINT "PK_study_review" PRIMARY KEY ("user_id", "client_id"),
        CONSTRAINT "FK_study_review_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_review_card" FOREIGN KEY ("card_id") REFERENCES "StudyCard"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_study_review_rating" CHECK ("rating" BETWEEN 0 AND 4)
      )
    `);
    await db.query(`CREATE INDEX "IDX_study_review_card" ON "StudyReview" ("card_id", "reviewed_at")`);
    await db.query(`CREATE INDEX "IDX_study_review_user_time" ON "StudyReview" ("user_id", "reviewed_at")`);

    // Where new words come from, in order. A list is a source, not a thousand cards: a card exists from its first review.
    await db.query(`
      CREATE TABLE "StudySource" (
        "id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "kind" varchar(16) NOT NULL,
        "word_set_id" integer,
        "media_id" integer,
        "episode" smallint,
        "collection_id" integer,
        "position" integer NOT NULL DEFAULT 0,
        "active" boolean NOT NULL DEFAULT true,
        "ready_by" date,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_study_source_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_source_set" FOREIGN KEY ("word_set_id") REFERENCES "WordSet"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_source_media" FOREIGN KEY ("media_id") REFERENCES "Media"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_source_collection" FOREIGN KEY ("collection_id") REFERENCES "Collection"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_study_source_target" CHECK (
          ("kind" = 'word_set' AND "word_set_id" IS NOT NULL)
          OR ("kind" = 'episode' AND "media_id" IS NOT NULL AND "episode" IS NOT NULL)
          OR ("kind" = 'media' AND "media_id" IS NOT NULL)
          OR ("kind" = 'collection' AND "collection_id" IS NOT NULL)
        )
      )
    `);
    await db.query(`
      ALTER TABLE "StudyCard" ADD CONSTRAINT "FK_study_card_source"
        FOREIGN KEY ("source_id") REFERENCES "StudySource"("id") ON DELETE SET NULL
    `);
    await db.query(`CREATE INDEX "IDX_study_card_source" ON "StudyCard" ("source_id") WHERE "source_id" IS NOT NULL`);
    await db.query(`
      CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
        ("user_id", "kind", COALESCE("word_set_id", 0), COALESCE("media_id", 0), COALESCE("episode", -1),
         COALESCE("collection_id", 0))
    `);
    // Every session looks for other words written like its own, among almost two million forms.
    await db.query('CREATE INDEX form_written_idx ON dict.form (text) WHERE active AND NOT kana');
  }

  async down(db: QueryRunner) {
    await db.query('DROP INDEX IF EXISTS dict.form_written_idx');
    await db.query('DROP TABLE IF EXISTS "StudyReview"');
    await db.query('DROP TABLE IF EXISTS "StudyCard"');
    await db.query('DROP TABLE IF EXISTS "StudySource"');
    await db.query('DROP TABLE IF EXISTS "StudySettings"');
  }
}
