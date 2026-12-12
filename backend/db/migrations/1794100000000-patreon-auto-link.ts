import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PatreonAutoLink1794100000000 implements MigrationInterface {
  name = 'PatreonAutoLink1794100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "access_token_ciphertext" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "refresh_token_ciphertext" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "access_token_expires_at" DROP NOT NULL`);
    await queryRunner.query(
      `ALTER TABLE "PatreonConnection" ADD COLUMN "link_source" character varying(16) NOT NULL DEFAULT 'oauth'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "PatreonConnection" WHERE "access_token_ciphertext" IS NULL`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" DROP COLUMN "link_source"`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "access_token_expires_at" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "refresh_token_ciphertext" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "PatreonConnection" ALTER COLUMN "access_token_ciphertext" SET NOT NULL`);
  }
}
