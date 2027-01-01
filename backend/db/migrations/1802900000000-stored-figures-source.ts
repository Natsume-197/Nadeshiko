import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The hash of the sentences that an episode's stored figures were built from (`refreshStoredFigures`), so the nightly
 * pass leaves the ones that would come out the same. Rows without it are built once more. */
export class StoredFiguresSource1802900000000 implements MigrationInterface {
  name = 'StoredFiguresSource1802900000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "MediaStoredFigures" ADD COLUMN "source_hash" varchar(32)`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "MediaStoredFigures" DROP COLUMN "source_hash"`);
  }
}
