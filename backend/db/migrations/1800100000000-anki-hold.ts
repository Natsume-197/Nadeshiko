import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The administrators' switch for what goes into the Ankis of all the readers (task 73). */
export class AnkiHold1800100000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // It has one row while nothing may go in, and none the rest of the time.
    await db.query(`
      CREATE TABLE "AnkiHold" (
        "one" boolean PRIMARY KEY DEFAULT true CHECK ("one"),
        "since" timestamptz NOT NULL DEFAULT now(),
        "admin_id" integer,
        CONSTRAINT "FK_anki_hold_admin" FOREIGN KEY ("admin_id") REFERENCES "User"("id") ON DELETE SET NULL
      )
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE "AnkiHold"');
  }
}
