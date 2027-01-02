import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Whether a deleted deck also forgot the mature words learned in it so the reader can start over. */
export class StudyDeckForgetKnown1803000000000 implements MigrationInterface {
  name = 'StudyDeckForgetKnown1803000000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "StudyDeck" ADD COLUMN "forgot_known" boolean NOT NULL DEFAULT false`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "StudyDeck" DROP COLUMN "forgot_known"`);
  }
}
