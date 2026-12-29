import type { MigrationInterface, QueryRunner } from 'typeorm';

/** A card of one kanji or kana: `-2 × code point − skill`, the way `kanjiTarget` writes it. */
const ONE = `(kind IN (2,3) AND char_length(reading)=1 AND word_id = -2 * ascii(reading) - (kind-2))`;
/** A card of a pair of kana (きゃ), both in U+3000..U+30FF: the range of `kanaPairTarget`, far below every code point. */
const PAIR = `(kind IN (2,3) AND char_length(reading)=2
  AND ascii(substr(reading,1,1)) BETWEEN 12288 AND 12543 AND ascii(substr(reading,2,1)) BETWEEN 12288 AND 12543
  AND word_id = -(3000000 + ((ascii(substr(reading,1,1)) - 12288) * 256 + ascii(substr(reading,2,1)) - 12288) * 2)
    - (kind-2))`;
const WORD = `(kind IN (0,1,2) AND word_id > 0)`;

/** Hiragana and katakana decks (task 73): their pairs have cards too. */
export class StudyKana1800900000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target",
      ADD CONSTRAINT "CHK_study_target" CHECK (${WORD} OR ${ONE} OR ${PAIR}) NOT VALID`);
  }

  async down(db: QueryRunner) {
    // Never erase reviews as a side effect of a downgrade.
    await db.query(`DO $$ BEGIN IF EXISTS(SELECT FROM "StudyCard" WHERE kind >= 2 AND char_length(reading) = 2)
      THEN RAISE EXCEPTION 'Cards of kana pairs still exist'; END IF; END $$`);
    await db.query(`ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target",
      ADD CONSTRAINT "CHK_study_target" CHECK (${WORD} OR ${ONE}) NOT VALID`);
  }
}
