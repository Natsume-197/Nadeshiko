import type { MigrationInterface, QueryRunner } from 'typeorm';

/** How a reader's words and shows have gone lately, stored ahead for the panel under the decks of their Anki. */
export class AnkiProgress1800700000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // How many words they knew since each moment (`app/services/vocabulary/history.ts`). The last nine days, and what
    // was there before them.
    await db.query(`
      CREATE TABLE "UserWordHistory" (
        "user_id" integer NOT NULL,
        "at" timestamptz NOT NULL,
        "known" integer NOT NULL,
        PRIMARY KEY ("user_id", "at"),
        CONSTRAINT "FK_user_word_history_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`
      INSERT INTO "UserWordHistory" ("user_id", "at", "known")
      SELECT user_id, date_bin('15 minutes', now(), 'epoch'::timestamptz), known_count FROM "UserVocabulary"
    `);
    // How much of a title they know, by day (`app/services/media/titleProgress.ts`). Null where it has nothing to count.
    await db.query(`
      CREATE TABLE "UserTitleProgress" (
        "user_id" integer NOT NULL,
        "media_id" integer NOT NULL,
        "day" date NOT NULL,
        "words" real,
        "unique_words" real,
        "sentences" smallint,
        "nearly" smallint,
        "revision" integer NOT NULL,
        "computed_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "media_id", "day"),
        CONSTRAINT "FK_user_title_progress_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_user_title_progress_media" FOREIGN KEY ("media_id") REFERENCES "Media"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_user_title_progress_media" ON "UserTitleProgress" ("media_id")');
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE "UserTitleProgress"');
    await db.query('DROP TABLE "UserWordHistory"');
  }
}
