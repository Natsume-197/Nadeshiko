import type { MigrationInterface, QueryRunner } from 'typeorm';

/** How many changes each title has, and how many changes and doubts each version found in it, kept with them
 * (`countChanges` and `keepAnswers`). Admin → Words counted all of them each time it was opened, and with every title read
 * that took longer than the site waits for an answer. */
export class WordModelCounts1802800000000 implements MigrationInterface {
  name = 'WordModelCounts1802800000000';

  async up(db: QueryRunner): Promise<void> {
    // The server does not start until this ends. Looked up one by one, these sentences take half a minute to find in the disk of
    // production; in the order of the disk and asked for ahead, ten seconds. It goes before the columns, which lock their tables.
    await db.query(`SET LOCAL enable_indexscan = off`);
    await db.query(`SET LOCAL effective_io_concurrency = 200`);
    await db.query(`SET LOCAL work_mem = '64MB'`);
    await db.query(`CREATE TEMP TABLE said_place ON COMMIT DROP AS
      SELECT id, media_id FROM "Segment"
       WHERE status = 'ACTIVE' AND id = ANY (ARRAY(
         SELECT segment_id FROM "SegmentSaidWord" UNION SELECT segment_id FROM "SegmentWordAnswer"))`);
    await db.query(`SET LOCAL enable_indexscan = on`);

    await db.query(`ALTER TABLE "WordModelTitle" ADD COLUMN "changes" int NOT NULL DEFAULT 0`);
    await db.query(`ALTER TABLE "WordModelReading"
      ADD COLUMN "changes" int NOT NULL DEFAULT 0, ADD COLUMN "doubts" int NOT NULL DEFAULT 0`);
    await db.query(`UPDATE "WordModelTitle" t SET changes = c.n
      FROM (SELECT p.media_id, count(DISTINCT (w.surface, w.before_id, w.word_id, w.is_name, w.source = 'hand')) AS n
              FROM "SegmentSaidWord" w JOIN said_place p ON p.id = w.segment_id GROUP BY 1) c
     WHERE c.media_id = t.media_id`);
    await db.query(`UPDATE "WordModelReading" r SET changes = c.changes, doubts = c.doubts
      FROM (SELECT media_id, version, count(*) FILTER (WHERE is_sure) AS changes, count(*) FILTER (WHERE NOT is_sure) AS doubts
              FROM (SELECT DISTINCT p.media_id, a.version, a.surface, a.before_id, a.word_id, a.is_name,
                           a.sure >= 0.997::real AS is_sure
                      FROM "SegmentWordAnswer" a JOIN said_place p ON p.id = a.segment_id) a
             GROUP BY 1, 2) c
     WHERE c.media_id = r.media_id AND c.version = r.version`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "WordModelReading" DROP COLUMN "changes", DROP COLUMN "doubts"`);
    await db.query(`ALTER TABLE "WordModelTitle" DROP COLUMN "changes"`);
  }
}
