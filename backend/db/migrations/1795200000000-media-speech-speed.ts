import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MediaSpeechSpeed1795200000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        ADD COLUMN "chars_per_minute" int,
        ADD COLUMN "speech_speed" int
    `);

    await db.query(`
      WITH rates AS (
        SELECT
          id,
          category,
          (character_count::double precision / (dialogue_duration_ms::double precision / 60000.0)) AS cpm
        FROM "Media"
        WHERE character_count > 0
          AND dialogue_duration_ms > 0
      ),
      ranked AS (
        SELECT
          id,
          ROUND(cpm)::int AS cpm_int,
          CASE
            WHEN COUNT(*) OVER (PARTITION BY category) = 1 THEN 5
            ELSE LEAST(10, GREATEST(1, ROUND(PERCENT_RANK() OVER (PARTITION BY category ORDER BY cpm) * 9)::int + 1))
          END AS speed_score
        FROM rates
      )
      UPDATE "Media" m
         SET chars_per_minute = r.cpm_int,
             speech_speed = r.speed_score
        FROM ranked r
       WHERE m.id = r.id
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "Media"
        DROP COLUMN IF EXISTS "chars_per_minute",
        DROP COLUMN IF EXISTS "speech_speed"
    `);
  }
}
