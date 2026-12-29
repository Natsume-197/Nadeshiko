import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The Anki add-on (task 73, phase 5): the Ankis a reader has linked, the codes that link them, and notes on their way. */
export class AnkiAddon1798000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // One linked Anki. "key_id" is its API key, and it goes with it; "about" its versions and system; "collection" the names of its decks,
    // note types and fields, so the reader can set everything up on the site. "history" is what they asked it to bring:
    // which cards and where the word is, until it has sent them.
    await db.query(`
      CREATE TABLE "AnkiLink" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" integer NOT NULL,
        "key_id" integer NOT NULL UNIQUE,
        "about" jsonb NOT NULL DEFAULT '{}',
        "collection" jsonb,
        "history" jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "seen_at" timestamptz,
        "words_at" timestamptz,
        "notes_at" timestamptz,
        CONSTRAINT "FK_anki_link_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_anki_link_key" FOREIGN KEY ("key_id") REFERENCES "apikey"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_anki_link_user" ON "AnkiLink" ("user_id")`);

    // A code waiting for its reader's yes. The add-on's own secret is kept only as a hash.
    await db.query(`
      CREATE TABLE "AnkiLinkCode" (
        "device_hash" char(64) PRIMARY KEY,
        "code" char(8) NOT NULL UNIQUE,
        "about" jsonb NOT NULL DEFAULT '{}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "expires_at" timestamptz NOT NULL,
        "user_id" integer,
        "answered_at" timestamptz,
        "approved" boolean,
        CONSTRAINT "FK_anki_link_code_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`CREATE INDEX "IDX_anki_link_code_expires" ON "AnkiLinkCode" ("expires_at")`);

    // Notes made on the site for an Anki that was not open: the add-on collects them. "note" is emptied once delivered.
    await db.query(`
      CREATE TABLE "AnkiOutbox" (
        "id" uuid PRIMARY KEY,
        "user_id" integer NOT NULL,
        "note" jsonb,
        "word" varchar(100),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "claimed_by" uuid,
        "claimed_at" timestamptz,
        "done_at" timestamptz,
        "note_id" bigint,
        "error" varchar(300),
        CONSTRAINT "FK_anki_outbox_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_anki_outbox_link" FOREIGN KEY ("claimed_by") REFERENCES "AnkiLink"("id") ON DELETE SET NULL
      )
    `);
    await db.query(
      `CREATE INDEX "IDX_anki_outbox_waiting" ON "AnkiOutbox" ("user_id", "created_at") WHERE "done_at" IS NULL`,
    );
    await db.query(`CREATE INDEX "IDX_anki_outbox_done" ON "AnkiOutbox" ("done_at") WHERE "done_at" IS NOT NULL`);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "AnkiOutbox"');
    await db.query('DROP TABLE IF EXISTS "AnkiLinkCode"');
    await db.query('DROP TABLE IF EXISTS "AnkiLink"');
  }
}
