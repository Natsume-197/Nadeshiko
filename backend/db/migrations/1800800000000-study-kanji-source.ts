import type { MigrationInterface, QueryRunner } from 'typeorm';

const SAME = `user_id, COALESCE(deck_id, 0), md5((kanji - 'name')::text)`;
const TWINS = `(SELECT id, min(id) OVER (PARTITION BY ${SAME}) AS keeper
                  FROM "StudySource" WHERE removed_at IS NULL AND kanji IS NOT NULL)`;

/** A kanji source is the same one whatever its label says, as for every other kind of source. */
export class StudyKanjiSource1800800000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Sources that the old index let in twice under another name: the first one keeps the cards of the others, which
    // are removed as a reader would remove them, so nothing is lost.
    await db.query(`UPDATE "StudyCard" c SET source_id = t.keeper FROM ${TWINS} t
      WHERE c.source_id = t.id AND t.id <> t.keeper`);
    await db.query(`UPDATE "StudySource" s SET removed_at = now() FROM ${TWINS} t
      WHERE s.id = t.id AND t.id <> t.keeper`);
    await db.query('DROP INDEX "UQ_study_kanji_source"');
    await db.query(`CREATE UNIQUE INDEX "UQ_study_kanji_source" ON "StudySource" (${SAME})
      WHERE removed_at IS NULL AND kanji IS NOT NULL`);
  }

  async down(db: QueryRunner) {
    await db.query('DROP INDEX "UQ_study_kanji_source"');
    await db.query(`CREATE UNIQUE INDEX "UQ_study_kanji_source" ON "StudySource"
      (user_id, deck_id, md5(kanji::text)) WHERE removed_at IS NULL AND kanji IS NOT NULL`);
  }
}
