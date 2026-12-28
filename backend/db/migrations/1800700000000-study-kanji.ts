import type { MigrationInterface, QueryRunner } from 'typeorm';

const targets = `(kind = 'word_set' AND word_set_id IS NOT NULL)
 OR (kind = 'episode' AND media_id IS NOT NULL AND episode IS NOT NULL)
 OR (kind = 'media' AND media_id IS NOT NULL)
 OR (kind = 'collection' AND collection_id IS NOT NULL)
 OR (kind = 'text' AND text_id IS NOT NULL)`;
const index = `CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
  (user_id,COALESCE(deck_id,0),kind,COALESCE(word_set_id,0),COALESCE("first",0),
  COALESCE(media_id,0),COALESCE(episode,-1),COALESCE(collection_id,0),COALESCE(text_id,0))`;

export class StudyKanji1800700000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`ALTER TABLE "StudySource" ADD COLUMN kanji jsonb,
      DROP CONSTRAINT "CHK_study_source_target",
      ADD CONSTRAINT "CHK_study_source_target" CHECK (
        (kanji IS NULL AND (${targets})) OR (kind='kanji' AND kanji IS NOT NULL))`);
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query(`${index} WHERE removed_at IS NULL AND kanji IS NULL`);
    await db.query(`CREATE UNIQUE INDEX "UQ_study_kanji_source" ON "StudySource"
      (user_id, deck_id, md5(kanji::text)) WHERE removed_at IS NULL AND kanji IS NOT NULL`);
    await db.query(`ALTER TABLE "StudyCard" ADD CONSTRAINT "CHK_study_target" CHECK (
      (kind IN (0,1,2) AND word_id > 0) OR
      (kind IN (2,3) AND char_length(reading)=1 AND word_id = -2 * ascii(reading) - (kind-2))) NOT VALID`);
  }
  async down(db: QueryRunner) {
    // Never erase reviews as a side effect of a downgrade.
    await db.query(`DO $$ BEGIN IF EXISTS(SELECT FROM "StudyCard" WHERE kind >= 2)
      OR EXISTS(SELECT FROM "StudySource" WHERE kanji IS NOT NULL)
      THEN RAISE EXCEPTION 'Kanji study data still exists'; END IF; END $$`);
    await db.query('ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target"');
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query(`ALTER TABLE "StudySource" DROP CONSTRAINT "CHK_study_source_target",
      DROP COLUMN kanji, ADD CONSTRAINT "CHK_study_source_target" CHECK (${targets})`);
    await db.query(`${index} WHERE removed_at IS NULL`);
  }
}
