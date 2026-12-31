import type { MigrationInterface, QueryRunner } from 'typeorm';

/** One row for what our model has read of each title, instead of jobs, releases and approvals. What every version says is
 * kept, to compare them, and so is all that an admin decides, to teach the next one. */
export class WordModelTitles1802600000000 implements MigrationInterface {
  name = 'WordModelTitles1802600000000';

  async up(db: QueryRunner): Promise<void> {
    await db.query(`CREATE TABLE "WordModelTitle" (
      "media_id" int PRIMARY KEY REFERENCES "Media"("id") ON DELETE CASCADE,
      "status" text NOT NULL CHECK ("status" IN ('unread', 'queued', 'reading', 'indexing', 'failed', 'read')),
      "version" text,
      "sentences" int NOT NULL DEFAULT 0,
      "read_at" timestamptz,
      "digest" text,
      "total" int NOT NULL DEFAULT 0,
      "done" int NOT NULL DEFAULT 0,
      "queued_at" timestamptz,
      "ticket" uuid,
      "problem" text,
      "to_index" int[]
    )`);
    await db.query(`CREATE TABLE "WordModelReading" (
      "media_id" int NOT NULL REFERENCES "Media"("id") ON DELETE CASCADE,
      "version" varchar(32) NOT NULL,
      "digest" text,
      "read_at" timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY ("media_id", "version")
    )`);
    await db.query(`CREATE TABLE "SegmentWordAnswer" (
      "segment_id" int NOT NULL REFERENCES "Segment"("id") ON DELETE CASCADE,
      "start" smallint NOT NULL,
      "version" varchar(32) NOT NULL,
      "surface" text NOT NULL,
      "before_id" int NOT NULL,
      "word_id" int,
      "is_name" boolean NOT NULL DEFAULT false,
      "sure" real NOT NULL,
      PRIMARY KEY ("segment_id", "start", "version")
    )`);
    // With the sentence as it was: it is a lesson, whatever happens to the sentence later.
    await db.query(`CREATE TABLE "SegmentWordDecision" (
      "id" serial PRIMARY KEY,
      "decided_at" timestamptz NOT NULL DEFAULT now(),
      "user_id" int REFERENCES "User"("id") ON DELETE SET NULL,
      "media_id" int REFERENCES "Media"("id") ON DELETE SET NULL,
      "segment_id" int REFERENCES "Segment"("id") ON DELETE SET NULL,
      "sentence" text NOT NULL,
      "translation" text,
      "start" smallint NOT NULL,
      "surface" text NOT NULL,
      "before_id" int,
      "word_id" int,
      "is_name" boolean NOT NULL,
      "answers" jsonb NOT NULL,
      "taught" varchar(32)
    )`);
    await db.query('CREATE INDEX "SegmentWordDecision_place" ON "SegmentWordDecision" (segment_id, start, id DESC)');
    await db.query(`INSERT INTO "WordModelTitle" (media_id, status, version, sentences, read_at)
      SELECT DISTINCT ON (m.id) m.id, 'read', r.version, m.num_segments, r.indexed_at
        FROM "WordModelRelease" r JOIN "Media" m ON m.id = ANY(r.media_ids)
       WHERE r.indexed_at IS NOT NULL ORDER BY m.id, r.indexed_at DESC`);
    await db.query(`INSERT INTO "WordModelReading" (media_id, version, read_at)
      SELECT media_id, version, read_at FROM "WordModelTitle"`);
    // The titles from before wait for an admin to ask for them. Only the ones that come later are read by themselves.
    await db.query(`INSERT INTO "WordModelTitle" (media_id, status) SELECT id, 'unread' FROM "Media"
      ON CONFLICT DO NOTHING`);
    await db.query(`INSERT INTO "SegmentWordAnswer" (segment_id, start, version, surface, before_id, word_id, is_name, sure)
      SELECT segment_id, start, source, surface, before_id, word_id, is_name, sure FROM "SegmentSaidWord"
       WHERE source <> 'hand' AND before_id IS NOT NULL AND sure IS NOT NULL`);
    await db.query('DROP TABLE "WordModelBatch", "WordModelJob", "WordModelRelease"');
    await db.query(`CREATE TABLE "WordModelBatch" (
      "media_id" int NOT NULL REFERENCES "WordModelTitle"("media_id") ON DELETE CASCADE,
      "offset_n" int NOT NULL,
      "prompts" jsonb NOT NULL,
      "found" jsonb,
      PRIMARY KEY ("media_id", "offset_n")
    )`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(
      'DROP TABLE "WordModelBatch", "SegmentWordDecision", "SegmentWordAnswer", "WordModelReading", "WordModelTitle"',
    );
    await db.query(`CREATE TABLE "WordModelRelease" (
      id serial PRIMARY KEY, version text NOT NULL, media_ids int[] NOT NULL,
      fingerprint text NOT NULL, report jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      applied_at timestamptz, indexed_at timestamptz, segments int[])`);
    await db.query(`CREATE TABLE "WordModelJob" (
      id serial PRIMARY KEY, media_id int NOT NULL REFERENCES "Media"(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'queued', digest text NOT NULL, total int NOT NULL, done int NOT NULL DEFAULT 0,
      lease_until timestamptz, ticket uuid, release_id int REFERENCES "WordModelRelease"(id) ON DELETE SET NULL,
      created_at timestamptz DEFAULT now() NOT NULL, run_id uuid, version text NOT NULL DEFAULT 'v1')`);
    await db.query(`CREATE UNIQUE INDEX one_open_model_job ON "WordModelJob"(media_id)
      WHERE status NOT IN ('applied', 'cancelled', 'rejected')`);
    await db.query('CREATE INDEX model_run_jobs ON "WordModelJob"(run_id) WHERE run_id IS NOT NULL');
    await db.query(`CREATE TABLE "WordModelBatch" (
      job int REFERENCES "WordModelJob"(id) ON DELETE CASCADE, offset_n int NOT NULL,
      prompts jsonb NOT NULL, predictions jsonb, PRIMARY KEY (job, offset_n))`);
  }
}
