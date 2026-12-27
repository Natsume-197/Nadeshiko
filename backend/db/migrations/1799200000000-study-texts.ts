import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Decks made from a text of the reader's own (a subtitle, a book): which words each sentence has, never the text. */
export class StudyTexts1799200000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // The words of all sentences one after another; "ends" says where each sentence stops.
    await db.query(`
      CREATE TABLE "StudyText" (
        "id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "name" varchar(120) NOT NULL,
        "word_ids" integer[] NOT NULL DEFAULT '{}',
        "ends" integer[] NOT NULL DEFAULT '{}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_study_text_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_study_text_user" ON "StudyText" ("user_id")`);
    await db.query(`
      ALTER TABLE "StudySource" ADD COLUMN "text_id" integer
        CONSTRAINT "FK_study_source_text" REFERENCES "StudyText"("id") ON DELETE CASCADE
    `);
    await db.query('ALTER TABLE "StudySource" DROP CONSTRAINT "CHK_study_source_target"');
    await db.query(`
      ALTER TABLE "StudySource" ADD CONSTRAINT "CHK_study_source_target" CHECK (
        ("kind" = 'word_set' AND "word_set_id" IS NOT NULL)
        OR ("kind" = 'episode' AND "media_id" IS NOT NULL AND "episode" IS NOT NULL)
        OR ("kind" = 'media' AND "media_id" IS NOT NULL)
        OR ("kind" = 'collection' AND "collection_id" IS NOT NULL)
        OR ("kind" = 'text' AND "text_id" IS NOT NULL)
      )
    `);
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query(`
      CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
        ("user_id", "kind", COALESCE("word_set_id", 0), COALESCE("media_id", 0), COALESCE("episode", -1),
         COALESCE("collection_id", 0), COALESCE("text_id", 0))
    `);
    await db.query('CREATE INDEX "IDX_study_source_text" ON "StudySource" ("text_id") WHERE "text_id" IS NOT NULL');
  }

  async down(db: QueryRunner) {
    await db.query(`DELETE FROM "StudySource" WHERE "kind" = 'text'`);
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query('ALTER TABLE "StudySource" DROP CONSTRAINT "CHK_study_source_target"');
    await db.query('ALTER TABLE "StudySource" DROP COLUMN "text_id"');
    await db.query(`
      ALTER TABLE "StudySource" ADD CONSTRAINT "CHK_study_source_target" CHECK (
        ("kind" = 'word_set' AND "word_set_id" IS NOT NULL)
        OR ("kind" = 'episode' AND "media_id" IS NOT NULL AND "episode" IS NOT NULL)
        OR ("kind" = 'media' AND "media_id" IS NOT NULL)
        OR ("kind" = 'collection' AND "collection_id" IS NOT NULL)
      )
    `);
    await db.query(`
      CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
        ("user_id", "kind", COALESCE("word_set_id", 0), COALESCE("media_id", 0), COALESCE("episode", -1),
         COALESCE("collection_id", 0))
    `);
    await db.query('DROP TABLE "StudyText"');
  }
}
