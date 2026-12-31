import type { MigrationInterface, QueryRunner } from 'typeorm';
export class LocalModel1802500000000 implements MigrationInterface {
  name = 'LocalModel1802500000000';
  async up(db: QueryRunner) {
    await db.query(`UPDATE "WordModelJob" SET status='queued',ticket=NULL,lease_until=NULL WHERE status='running';
 ALTER TABLE "WordModelJob" DROP COLUMN worker_id;
 DROP TABLE "WordModelWorker"`);
  }
  async down(db: QueryRunner) {
    // A rollback must never restore credentials.
    await db.query(`CREATE TABLE "WordModelWorker" (id serial PRIMARY KEY,name text NOT NULL,token_hash text UNIQUE NOT NULL,last_seen timestamptz,revoked_at timestamptz);
 ALTER TABLE "WordModelJob" ADD COLUMN worker_id int REFERENCES "WordModelWorker"(id)`);
  }
}
