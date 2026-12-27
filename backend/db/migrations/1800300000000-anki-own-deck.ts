import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The words that a reader studies here, in a deck of their own in their Anki (task 73). */
export class AnkiOwnDeck1800300000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Whether the reader wants it, and our design with the texts of their language, as their browser made it.
    await db.query(`
      CREATE TABLE "AnkiOwnDeck" (
        "user_id" integer PRIMARY KEY,
        "on" boolean NOT NULL,
        "note_type" jsonb NOT NULL,
        CONSTRAINT "FK_anki_own_deck_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    // Each word on its way there, or there already. "note" is emptied once it is. "waiting" are the answers given here
    // since its note was made that Anki does not have, and "claimed" the ones that an Anki has just taken.
    await db.query(`
      CREATE TABLE "AnkiOwnCard" (
        "card_id" bigint PRIMARY KEY,
        "user_id" integer NOT NULL,
        "note" jsonb,
        "waiting" uuid[] NOT NULL DEFAULT '{}',
        "claimed" uuid[] NOT NULL DEFAULT '{}',
        "claimed_by" uuid,
        "claimed_at" timestamptz,
        "sent_by" uuid,
        "sent_at" timestamptz,
        "gone" boolean NOT NULL DEFAULT false,
        CONSTRAINT "FK_anki_own_card" FOREIGN KEY ("card_id") REFERENCES "StudyCard"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_anki_own_card_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_anki_own_card_user" ON "AnkiOwnCard" ("user_id")`);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "AnkiOwnCard"');
    await db.query('DROP TABLE IF EXISTS "AnkiOwnDeck"');
  }
}
