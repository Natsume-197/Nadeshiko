import type { MigrationInterface, QueryRunner } from 'typeorm';

/** A reader can review several decks of their Anki here (task 73), and not only one. */
export class AnkiDecks1800200000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiDeck" DROP CONSTRAINT "AnkiDeck_user_id_key"');
    await db.query('CREATE INDEX "IDX_anki_deck_user" ON "AnkiDeck" ("user_id")');
  }

  async down(db: QueryRunner) {
    // The first one of each reader stays. The files of the others go to the trash by their trigger.
    await db.query(`
      DELETE FROM "AnkiDeck" d USING "AnkiDeck" first WHERE first.user_id = d.user_id AND first.id < d.id
    `);
    await db.query('DROP INDEX "IDX_anki_deck_user"');
    await db.query('ALTER TABLE "AnkiDeck" ADD CONSTRAINT "AnkiDeck_user_id_key" UNIQUE ("user_id")');
  }
}
