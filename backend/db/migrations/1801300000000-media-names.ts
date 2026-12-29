import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `MediaName`: how each title reads its names (月 is らいと in DEATH NOTE) and which spellings are one name (照橋),
 * found in its translations and its catalogue entry, or set by hand (`app/services/mediaNames`). Only `active` ones are
 * applied to its sentences; `review` ones wait for somebody, and a `rejected` one is never found again.
 *
 * `MediaNameBuild`: when each title was last looked at, and its characters as the catalogue names them.
 */
export class MediaNames1801300000000 implements MigrationInterface {
  name = 'MediaNames1801300000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`
      CREATE TABLE "MediaName" (
        "media_id" integer NOT NULL REFERENCES "Media" (id) ON DELETE CASCADE,
        "surface" varchar(32) NOT NULL,
        "reading" varchar(64) NOT NULL,
        "status" varchar(16) NOT NULL CHECK ("status" IN ('active', 'review', 'rejected')),
        "source" varchar(16) NOT NULL CHECK ("source" IN ('translation', 'catalogue', 'both', 'manual')),
        "reason" varchar(32),
        "key" varchar(64) NOT NULL,
        "meanings" text[] NOT NULL DEFAULT '{}',
        "also" text[] NOT NULL DEFAULT '{}',
        "sentences" integer NOT NULL DEFAULT 0,
        "supported" integer NOT NULL DEFAULT 0,
        "wrong" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("media_id", "surface")
      )
    `);
    await db.query(`
      CREATE TABLE "MediaNameBuild" (
        "media_id" integer PRIMARY KEY REFERENCES "Media" (id) ON DELETE CASCADE,
        "rules_version" integer NOT NULL DEFAULT 0,
        "built_at" timestamptz,
        "characters" jsonb,
        "characters_at" timestamptz
      )
    `);
  }

  public async down(db: QueryRunner): Promise<void> {
    await db.query('DROP TABLE IF EXISTS "MediaNameBuild"');
    await db.query('DROP TABLE IF EXISTS "MediaName"');
  }
}
