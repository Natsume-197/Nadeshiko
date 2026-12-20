import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaSimilarity1794900000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "MediaEmbedding" (
        "media_id" integer PRIMARY KEY REFERENCES "Media"("id") ON DELETE CASCADE,
        "model" varchar(128) NOT NULL,
        "input_hash" varchar(32) NOT NULL,
        "embedding" real[] NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.query(`
      CREATE TABLE "MediaSimilarity" (
        "seed_media_id" integer NOT NULL REFERENCES "Media"("id") ON DELETE CASCADE,
        "candidate_media_id" integer NOT NULL REFERENCES "Media"("id") ON DELETE CASCADE,
        "score" real NOT NULL CHECK ("score" >= 0 AND "score" <= 1),
        "reason" varchar(32) NOT NULL,
        "rank" smallint NOT NULL,
        PRIMARY KEY ("seed_media_id", "candidate_media_id"),
        CHECK ("seed_media_id" <> "candidate_media_id")
      )
    `);

    await db.query(`
      CREATE INDEX "IDX_media_similarity_seed_rank"
        ON "MediaSimilarity" ("seed_media_id", "rank")
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "MediaSimilarity"');
    await db.query('DROP TABLE IF EXISTS "MediaEmbedding"');
  }
}
