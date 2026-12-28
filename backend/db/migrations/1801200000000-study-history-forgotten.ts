import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The reader can clear their history, all of it or the one of a deck that they delete. Its answers stop counting in their
 * figures at that moment, "forgotten_at", and are deleted a month later. Until then they can come back. What their Anki
 * tells of its own days is not ours to delete: a deck has the moments when the reader cleared all that was before.
 */
export class StudyHistoryForgotten1801200000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['StudyReview', 'AnkiReview']) {
      await db.query(`ALTER TABLE "${table}" ADD COLUMN "forgotten_at" timestamptz`);
    }
    await db.query(`
      CREATE INDEX "IDX_study_review_forgotten" ON "StudyReview" ("forgotten_at") WHERE "forgotten_at" IS NOT NULL
    `);
    await db.query(`
      CREATE INDEX "IDX_anki_review_forgotten" ON "AnkiReview" ("forgotten_at") WHERE "forgotten_at" IS NOT NULL
    `);
    await db.query(`ALTER TABLE "AnkiDeck" ADD COLUMN "forgotten_at" timestamptz[] NOT NULL DEFAULT '{}'`);
  }

  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "AnkiDeck" DROP COLUMN "forgotten_at"');
    for (const table of ['AnkiReview', 'StudyReview']) {
      await db.query(`ALTER TABLE "${table}" DROP COLUMN "forgotten_at"`);
    }
  }
}
