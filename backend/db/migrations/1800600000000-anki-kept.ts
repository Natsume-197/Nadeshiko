import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What the cards of a deck that left the reader's Anki had of their own, which that Anki brings afterwards (task 73). */
export class AnkiKept1800600000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // The cards whose note has yet to come. "card" is its number in Anki, and "batch_id" the import that has the deck.
    await db.query(`
      CREATE TABLE "AnkiKeptCard" (
        "batch_id" bigint NOT NULL,
        "card" bigint NOT NULL,
        "card_id" bigint NOT NULL,
        "user_id" integer NOT NULL,
        PRIMARY KEY ("batch_id", "card"),
        CONSTRAINT "FK_anki_kept_batch" FOREIGN KEY ("batch_id") REFERENCES "StudyBatch"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_anki_kept_card" FOREIGN KEY ("card_id") REFERENCES "StudyCard"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_anki_kept_user" ON "AnkiKeptCard" ("user_id")');
    await db.query('CREATE INDEX "IDX_anki_kept_card" ON "AnkiKeptCard" ("card_id")');
    // Each add-on asks for these every few minutes, and hardly any reader has some.
    await db.query('CREATE INDEX "IDX_study_own_file_missing" ON "StudyOwnFile" ("user_id") WHERE "key" IS NULL');
  }

  async down(db: QueryRunner) {
    await db.query('DROP INDEX "IDX_study_own_file_missing"');
    await db.query('DROP TABLE "AnkiKeptCard"');
  }
}
