import type { MigrationInterface, QueryRunner } from 'typeorm';

export class WordModelRelease1802200000000 implements MigrationInterface {
  name = 'WordModelRelease1802200000000';
  async up(db: QueryRunner): Promise<void> {
    await db.query(`CREATE TABLE "WordModelRelease" (
      id serial PRIMARY KEY, version text NOT NULL, media_ids int[] NOT NULL,
      fingerprint text NOT NULL, report jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      applied_at timestamptz, indexed_at timestamptz, segments int[]
    )`);
  }
  async down(db: QueryRunner): Promise<void> {
    await db.query('DROP TABLE "WordModelRelease"');
  }
}
