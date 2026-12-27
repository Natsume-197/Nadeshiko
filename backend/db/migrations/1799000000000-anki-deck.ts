import type { MigrationInterface, QueryRunner } from 'typeorm';

/** An Anki deck reviewed here too (task 73, phase 6): its cards as Anki drew them, and the answers on their way to it. */
export class AnkiDeck1799000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // One deck per reader for now. "rules" are the FSRS parameters and steps of it and its subdecks; "days" the cards of
    // each of the next study days, in Anki's order.
    await db.query(`
      CREATE TABLE "AnkiDeck" (
        "id" serial PRIMARY KEY,
        "user_id" integer NOT NULL UNIQUE,
        "link_id" uuid,
        "anki_id" bigint,
        "name" text NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'asked',
        "rules" jsonb,
        "days" jsonb,
        "problems" jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "sent_at" timestamptz,
        CONSTRAINT "FK_anki_deck_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_anki_deck_link" FOREIGN KEY ("link_id") REFERENCES "AnkiLink"("id") ON DELETE SET NULL
      )
    `);

    // The cards of one template differ in little: "content" is compressed with the "sample" of its style as dictionary.
    await db.query(`
      CREATE TABLE "AnkiStyle" (
        "deck_id" integer NOT NULL,
        "hash" char(40) NOT NULL,
        "css" text NOT NULL,
        "sample" bytea NOT NULL,
        PRIMARY KEY ("deck_id", "hash"),
        CONSTRAINT "FK_anki_style_deck" FOREIGN KEY ("deck_id") REFERENCES "AnkiDeck"("id") ON DELETE CASCADE
      )
    `);
    // "needs" is what the card has that only works in Anki. "schedule" stays empty until the sync that brings the card is
    // complete.
    await db.query(`
      CREATE TABLE "AnkiCard" (
        "deck_id" integer NOT NULL,
        "card_id" bigint NOT NULL,
        "note_id" bigint NOT NULL,
        "hash" char(40) NOT NULL,
        "style" char(40) NOT NULL,
        "needs" text[] NOT NULL,
        "schedule" jsonb,
        "content" bytea NOT NULL,
        PRIMARY KEY ("deck_id", "card_id"),
        CONSTRAINT "FK_anki_card_deck" FOREIGN KEY ("deck_id") REFERENCES "AnkiDeck"("id") ON DELETE CASCADE
      )
    `);

    // "key" is its place in the private store.
    await db.query(`
      CREATE TABLE "AnkiFile" (
        "deck_id" integer NOT NULL,
        "name" varchar(255) NOT NULL,
        "size" integer NOT NULL,
        "modified" bigint NOT NULL,
        "key" text NOT NULL,
        "type" varchar(100) NOT NULL,
        "used_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("deck_id", "name"),
        CONSTRAINT "FK_anki_file_deck" FOREIGN KEY ("deck_id") REFERENCES "AnkiDeck"("id") ON DELETE CASCADE
      )
    `);

    // What is left to delete from the private store, however its row went: with the deck, or with the whole account.
    await db.query(`
      CREATE TABLE "AnkiTrash" ("key" text PRIMARY KEY, "after" timestamptz NOT NULL DEFAULT now())
    `);
    await db.query(`
      CREATE FUNCTION anki_file_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO "AnkiTrash" ("key") SELECT "key" FROM deleted ON CONFLICT DO NOTHING;
        RETURN NULL;
      END $$
    `);
    await db.query(`
      CREATE TRIGGER "TR_anki_file_deleted" AFTER DELETE ON "AnkiFile"
        REFERENCING OLD TABLE AS deleted FOR EACH STATEMENT EXECUTE FUNCTION anki_file_deleted()
    `);

    // Answers given here. "interval" is what the reader was told: days, or seconds below zero while the card stays in its
    // steps, even in one that lasts a day. "taken_by" is the Anki that wrote it, and "row_id" its number there.
    await db.query(`
      CREATE TABLE "AnkiReview" (
        "user_id" integer NOT NULL,
        "client_id" uuid NOT NULL,
        "deck_id" integer NOT NULL,
        "card_id" bigint NOT NULL,
        "rating" smallint NOT NULL,
        "reviewed_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "duration_ms" integer NOT NULL DEFAULT 0,
        "interval" integer NOT NULL,
        "undone_at" timestamptz,
        "claimed_at" timestamptz,
        "taken_at" timestamptz,
        "taken_by" uuid,
        "row_id" bigint,
        "refused" varchar(16),
        PRIMARY KEY ("user_id", "client_id"),
        CONSTRAINT "FK_anki_review_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`
      CREATE INDEX "IDX_anki_review_waiting" ON "AnkiReview" ("deck_id", "taken_at")
       WHERE "undone_at" IS NULL AND "refused" IS NULL
    `);
    await db.query(`CREATE INDEX "IDX_anki_review_user" ON "AnkiReview" ("user_id", "reviewed_at")`);
  }

  async down(db: QueryRunner) {
    for (const table of ['AnkiReview', 'AnkiFile', 'AnkiTrash', 'AnkiCard', 'AnkiStyle', 'AnkiDeck']) {
      await db.query(`DROP TABLE IF EXISTS "${table}"`);
    }
    await db.query('DROP FUNCTION IF EXISTS anki_file_deleted()');
  }
}
