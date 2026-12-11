import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `SegmentTokenChange`: records the segment IDs whose `tokens` JSONB actually changed during `tokens:reparse`.
 * Downstream datasets (`grammar`, `segment_index`) use it to re-tag and sync only the changed rows instead of
 * rebuilding all 1.8M+ segments after a parser revision bump.
 */
export class SegmentTokenChanges1793900000000 implements MigrationInterface {
  name = 'SegmentTokenChanges1793900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "SegmentTokenChange" (
        "segment_id" integer PRIMARY KEY REFERENCES "Segment" (id) ON DELETE CASCADE,
        "changed_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "segment_token_change_changed_at_idx"
        ON "SegmentTokenChange" ("changed_at", "segment_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "segment_token_change_changed_at_idx"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "SegmentTokenChange"`);
  }
}
