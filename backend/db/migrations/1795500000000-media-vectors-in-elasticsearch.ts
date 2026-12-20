import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Title embeddings moved to Elasticsearch (`<index>_media_vectors`, `app/services/media/similarity/vectorStore.ts`),
 * where similar titles are a kNN query. The next `media_similarity` rebuild embeds every title again. */
export class MediaVectorsInElasticsearch1795500000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('DROP TABLE IF EXISTS "MediaEmbedding"');
  }

  async down(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "MediaEmbedding" (
        "media_id" integer PRIMARY KEY REFERENCES "Media"("id") ON DELETE CASCADE,
        "model" varchar(128) NOT NULL,
        "input_hash" varchar(32) NOT NULL,
        "embedding" real[] NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }
}
