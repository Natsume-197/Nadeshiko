import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaDescription1793200000000 implements MigrationInterface {
  name = 'MediaDescription1793200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "description" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "Media" DROP COLUMN IF EXISTS "description"`);
  }
}
