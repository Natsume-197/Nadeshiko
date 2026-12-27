import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Anki 26 writes the names of our pictures and sounds in lower case, and the deck that a reader reviews here asks for
 * them by those names. Without this index each one would read the whole table.
 *
 * CONCURRENTLY is for the size of that table, so there is no transaction. Until Postgres has statistics of the index it
 * does not use it for the names of a whole deck.
 */
export class SegmentPublicIdAnyCase1799100000000 implements MigrationInterface {
  name = 'SegmentPublicIdAnyCase1799100000000';
  transaction = false;

  async up(db: QueryRunner) {
    await db.query('SET max_parallel_maintenance_workers = 0');
    await db.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_Segment_public_id_lower"
      ON "Segment" (lower("public_id")) WHERE "status" = 'ACTIVE'
    `);
    await db.query('RESET max_parallel_maintenance_workers');
    await db.query('ANALYZE "Segment"');
  }

  async down(db: QueryRunner) {
    await db.query('DROP INDEX CONCURRENTLY IF EXISTS "IDX_Segment_public_id_lower"');
  }
}
