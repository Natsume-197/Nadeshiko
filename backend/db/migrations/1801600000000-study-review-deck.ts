import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An answer takes its place of the day in the deck where its card was when it was given, as in Anki: "deck_id". Cards that
 * move later leave it there, so no deck brings more or fewer words because of the ones that came or went. The answers from
 * before this have none, and count where their card is now. A deck that goes away takes its day with it, so nothing has to
 * be done to them then, and there is no foreign key.
 */
export class StudyReviewDeck1801600000000 implements MigrationInterface {
  name = 'StudyReviewDeck1801600000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "StudyReview" ADD COLUMN "deck_id" integer`);
  }

  public async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "StudyReview" DROP COLUMN "deck_id"`);
  }
}
