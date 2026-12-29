import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Every answer that Anki has of the decks that are reviewed here too (task 73), and all that its own figures tell. */
export class AnkiLog1800500000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // The answers of thirty days, counted from 1970, already compressed. While "mark" is the one that Anki has for them,
    // they do not come again.
    await db.query(`
      CREATE TABLE "AnkiLog" (
        "deck_id" integer NOT NULL,
        "part" integer NOT NULL,
        "mark" char(40) NOT NULL,
        "answers" integer NOT NULL,
        "packed" bytea STORAGE EXTERNAL NOT NULL,
        PRIMARY KEY ("deck_id", "part"),
        CONSTRAINT "FK_anki_log_deck" FOREIGN KEY ("deck_id") REFERENCES "AnkiDeck"("id") ON DELETE CASCADE
      )
    `);
    // "buried_until" is when one that waits for tomorrow comes back.
    await db.query('ALTER TABLE "AnkiEntry" ADD "stability" real, ADD "buried_until" timestamptz');
    // Each day says more than before. It comes whole with the next delivery of its Anki.
    await db.query('UPDATE "AnkiDeck" SET history = NULL');
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiEntry" DROP "stability", DROP "buried_until"');
    await db.query('DROP TABLE "AnkiLog"');
  }
}
