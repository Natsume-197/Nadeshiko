import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaDurationMs1795400000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        ADD COLUMN "duration_ms" bigint
    `);

    await db.query(`
      WITH ep_dur AS (
        SELECT
          media_id,
          COALESCE(SUM(length_seconds), 0)::bigint * 1000 AS total_ms
        FROM "Episode"
        WHERE length_seconds > 0
        GROUP BY media_id
      )
      UPDATE "Media" m
         SET duration_ms = NULLIF(COALESCE(NULLIF(e.total_ms, 0), m.dialogue_duration_ms, 0), 0)
        FROM ep_dur e
       WHERE m.id = e.media_id
    `);

    await db.query(`
      UPDATE "Media"
         SET duration_ms = dialogue_duration_ms
       WHERE duration_ms IS NULL
         AND dialogue_duration_ms > 0
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "duration_ms"
    `);
  }
}
