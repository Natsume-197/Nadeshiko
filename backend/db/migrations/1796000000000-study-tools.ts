import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Daily tools of the study area (task 73, phase 3): imports with their history, changes over many cards that can be
 * taken back whole, a daily reminder, and where the reader's scheduling weights came from.
 */
export class StudyTools1796000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // An import, or dates moved to new settings. "summary" is what the reader is told about it; "before" is what it
    // changed in what was already here. The reviews and cards it created point at it with "batch_id".
    await db.query(`
      CREATE TABLE "StudyBatch" (
        "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "kind" varchar(16) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'done',
        "summary" jsonb NOT NULL DEFAULT '{}',
        "before" jsonb,
        "error" varchar(300),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "undone_at" timestamptz,
        CONSTRAINT "FK_study_batch_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_study_batch_user" ON "StudyBatch" ("user_id", "created_at")`);
    // The cards of an import on their way in, as the browser read them. Emptied when it ends.
    await db.query(`
      CREATE TABLE "StudyImportRow" (
        "batch_id" bigint NOT NULL,
        "n" integer NOT NULL,
        "data" jsonb NOT NULL,
        CONSTRAINT "PK_study_import_row" PRIMARY KEY ("batch_id", "n"),
        CONSTRAINT "FK_study_import_row_batch" FOREIGN KEY ("batch_id") REFERENCES "StudyBatch"("id") ON DELETE CASCADE
      )
    `);
    await db.query('ALTER TABLE "StudyReview" ADD COLUMN "batch_id" bigint');
    await db.query('ALTER TABLE "StudyCard" ADD COLUMN "batch_id" bigint');
    await db.query(`
      CREATE INDEX "IDX_study_review_batch" ON "StudyReview" ("batch_id") WHERE "batch_id" IS NOT NULL
    `);
    await db.query(`CREATE INDEX "IDX_study_card_batch" ON "StudyCard" ("batch_id") WHERE "batch_id" IS NOT NULL`);

    // "weights_from": fitted to the reader's answers, brought by an import, or typed by hand.
    await db.query('ALTER TABLE "StudySettings" ADD COLUMN "weights_from" varchar(16)');
    await db.query('ALTER TABLE "StudySettings" ADD COLUMN "weights_at" timestamptz');
    // When to send the next reminder, so the job that sends them looks at nobody else. Null: no reminders.
    await db.query('ALTER TABLE "StudySettings" ADD COLUMN "remind_at" timestamptz');
    await db.query(`
      CREATE INDEX "IDX_study_settings_remind" ON "StudySettings" ("remind_at") WHERE "remind_at" IS NOT NULL
    `);
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "StudySettings" DROP COLUMN IF EXISTS "remind_at"');
    await db.query('ALTER TABLE "StudySettings" DROP COLUMN IF EXISTS "weights_at"');
    await db.query('ALTER TABLE "StudySettings" DROP COLUMN IF EXISTS "weights_from"');
    await db.query('ALTER TABLE "StudyCard" DROP COLUMN IF EXISTS "batch_id"');
    await db.query('ALTER TABLE "StudyReview" DROP COLUMN IF EXISTS "batch_id"');
    await db.query('DROP TABLE IF EXISTS "StudyImportRow"');
    await db.query('DROP TABLE IF EXISTS "StudyBatch"');
  }
}
