import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The whole Anki deck beside the reader's own cards (task 73): the word of each card, and what was done on each day. */
export class AnkiEntries1800000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Every card of the deck. "AnkiCard" has only the ones of the next days, as they look. "main" is the card that says
    // where the word of its note stands. "word" is as the card writes it, and "word_id" empty when it is not one word of the
    // dictionary.
    await db.query(`
      CREATE TABLE "AnkiEntry" (
        "deck_id" integer NOT NULL,
        "card_id" bigint NOT NULL,
        "note_id" bigint NOT NULL,
        "main" boolean NOT NULL,
        "word" text NOT NULL,
        "reading" text NOT NULL,
        "word_id" integer,
        "state" smallint NOT NULL,
        "suspended" boolean NOT NULL,
        "due_at" timestamptz NOT NULL,
        "last_review_at" timestamptz,
        "interval_days" integer NOT NULL,
        "difficulty" real,
        "reps" integer NOT NULL,
        "lapses" integer NOT NULL,
        PRIMARY KEY ("deck_id", "card_id"),
        CONSTRAINT "FK_anki_entry_deck" FOREIGN KEY ("deck_id") REFERENCES "AnkiDeck"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_anki_entry_word" ON "AnkiEntry" ("deck_id", "word_id")`);
    await db.query('ALTER TABLE "AnkiDeck" ADD "history" jsonb');
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiDeck" DROP "history"');
    await db.query('DROP TABLE "AnkiEntry"');
  }
}
