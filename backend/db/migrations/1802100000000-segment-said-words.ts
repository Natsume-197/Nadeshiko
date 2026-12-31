import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `SegmentSaidWord`: the word that a sentence really says at one place, where the spelling alone gives another one: すずめ
 * is the girl of its title and not 雀 (`app/services/search/segmentDocument/saidWords.ts`). Kept apart from the tokens so
 * that parsing the sentence again does not lose it. "word_id" is null for a name, or when no word is said there.
 * "before_id" is the word that the spelling gave, and "sure" how certain the model was (null when somebody chose it).
 */
export class SegmentSaidWords1802100000000 implements MigrationInterface {
  name = 'SegmentSaidWords1802100000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`
      CREATE TABLE "SegmentSaidWord" (
        "segment_id" integer NOT NULL REFERENCES "Segment" (id) ON DELETE CASCADE,
        "start" smallint NOT NULL,
        "surface" text NOT NULL,
        "word_id" integer,
        "is_name" boolean NOT NULL DEFAULT false,
        "before_id" integer,
        "sure" real,
        "source" varchar(32) NOT NULL,
        PRIMARY KEY ("segment_id", "start")
      )
    `);
  }

  public async down(db: QueryRunner): Promise<void> {
    await db.query('DROP TABLE IF EXISTS "SegmentSaidWord"');
  }
}
