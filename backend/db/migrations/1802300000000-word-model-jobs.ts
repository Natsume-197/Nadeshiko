import type { MigrationInterface, QueryRunner } from 'typeorm';
export class WordModelJobs1802300000000 implements MigrationInterface {
  name = 'WordModelJobs1802300000000';
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE "WordModelWorker" (
 id serial PRIMARY KEY,name text NOT NULL,token_hash text UNIQUE NOT NULL,last_seen timestamptz,revoked_at timestamptz);
 CREATE TABLE "WordModelJob" (
 id serial PRIMARY KEY, media_id int NOT NULL REFERENCES "Media"(id) ON DELETE CASCADE,
 worker_id int REFERENCES "WordModelWorker"(id), status text NOT NULL DEFAULT 'queued',
 digest text NOT NULL,total int NOT NULL,done int NOT NULL DEFAULT 0,
 lease_until timestamptz, ticket uuid, release_id int REFERENCES "WordModelRelease"(id) ON DELETE SET NULL,
 created_at timestamptz DEFAULT now() NOT NULL);
 CREATE UNIQUE INDEX one_open_model_job ON "WordModelJob"(media_id) WHERE status NOT IN ('applied','cancelled','rejected');
 CREATE TABLE "WordModelBatch" (job int REFERENCES "WordModelJob"(id) ON DELETE CASCADE,
 offset_n int NOT NULL, prompts jsonb NOT NULL, predictions jsonb, PRIMARY KEY(job,offset_n))`);
  }
  async down(db: QueryRunner) {
    await db.query('DROP TABLE "WordModelBatch","WordModelJob","WordModelWorker"');
  }
}
