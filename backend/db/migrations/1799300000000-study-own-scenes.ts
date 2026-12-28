import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What an imported card had of its own (task 73): its sentence, with its picture and its sounds. */
export class StudyOwnScenes1799300000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // One a card. "batch_id" is the import that brought it. "segment_id" stands for its sentence, picture and sound when
    // the card was made from a scene of ours. "shown" is false once the reader keeps another scene for the card. "marked"
    // is where the sentence has the word: from one letter to the one after it.
    await db.query(`
      CREATE TABLE "StudyOwnScene" (
        "card_id" bigint PRIMARY KEY,
        "batch_id" bigint,
        "shown" boolean NOT NULL DEFAULT true,
        "segment_id" integer,
        "sentence" varchar(500),
        "marked" smallint[],
        "translation" varchar(500),
        CONSTRAINT "FK_study_own_scene_card" FOREIGN KEY ("card_id") REFERENCES "StudyCard"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_study_own_scene_batch" ON "StudyOwnScene" ("batch_id")');

    // "file" says which one of the card it is, "name" and "size" how to find it where it comes from. The rest is empty
    // until it is here: "key" is its place in the private store.
    await db.query(`
      CREATE TABLE "StudyOwnFile" (
        "card_id" bigint NOT NULL,
        "file" smallint NOT NULL,
        "user_id" integer NOT NULL,
        "name" varchar(255) NOT NULL,
        "size" integer NOT NULL,
        "bytes" integer,
        "type" varchar(100),
        "key" varchar(80) UNIQUE,
        PRIMARY KEY ("card_id", "file"),
        CONSTRAINT "FK_study_own_file_scene" FOREIGN KEY ("card_id") REFERENCES "StudyOwnScene"("card_id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_study_own_file_user" ON "StudyOwnFile" ("user_id")');
    await db.query(`
      CREATE FUNCTION study_own_file_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO "AnkiTrash" ("key") SELECT "key" FROM deleted WHERE "key" IS NOT NULL ON CONFLICT DO NOTHING;
        RETURN NULL;
      END $$
    `);
    await db.query(`
      CREATE TRIGGER "TR_study_own_file_deleted" AFTER DELETE ON "StudyOwnFile"
        REFERENCING OLD TABLE AS deleted FOR EACH STATEMENT EXECUTE FUNCTION study_own_file_deleted()
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "StudyOwnFile"');
    await db.query('DROP TABLE IF EXISTS "StudyOwnScene"');
    await db.query('DROP FUNCTION IF EXISTS study_own_file_deleted()');
  }
}
