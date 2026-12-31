import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ModelRuns1802400000000 implements MigrationInterface {
  name = 'ModelRuns1802400000000';
  async up(db: QueryRunner) {
    await db.query(`ALTER TABLE "WordModelJob" ADD COLUMN run_id uuid, ADD COLUMN version text NOT NULL DEFAULT 'v1';
 CREATE INDEX model_run_jobs ON "WordModelJob"(run_id) WHERE run_id IS NOT NULL`);
  }
  async down(db: QueryRunner) {
    await db.query('ALTER TABLE "WordModelJob" DROP COLUMN run_id, DROP COLUMN version');
  }
}
