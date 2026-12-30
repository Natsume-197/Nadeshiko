import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a card can be of, as in 1801800000000. */
const word = (kinds: string) => `(kind IN (${kinds}) AND word_id > 0)`;
const ONE = '(kind IN (2,3) AND char_length(reading)=1 AND word_id = -2 * ascii(reading) - (kind-2))';
const PAIR = `(kind IN (2,3) AND char_length(reading)=2
  AND ascii(substr(reading,1,1)) BETWEEN 12288 AND 12543 AND ascii(substr(reading,2,1)) BETWEEN 12288 AND 12543
  AND word_id = -(3000000 + ((ascii(substr(reading,1,1)) - 12288) * 256 + ascii(substr(reading,2,1)) - 12288) * 2)
    - (kind-2))`;
const NOTE = '(kind = 4 AND word_id < -16777216)';

const checkTargets = (db: QueryRunner, kinds: string) =>
  db.query(`ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target",
    ADD CONSTRAINT "CHK_study_target" CHECK (${word(kinds)} OR ${ONE} OR ${PAIR} OR ${NOTE}) NOT VALID`);

/** The second card of a word, which asked it by ear, is gone: "kind" 1, with its answers, and "listening" in the options,
 * which was how many of them came each day. */
export class NoListeningCards1801900000000 implements MigrationInterface {
  name = 'NoListeningCards1801900000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query('DELETE FROM "StudyCard" WHERE kind = 1');
    await checkTargets(db, '0,2');
    await db.query(`UPDATE "StudySettings" SET options = options - 'listening' WHERE options ? 'listening'`);
    // Undoing an import compares the settings that it left with the ones of now.
    await db.query(`
      UPDATE "StudyBatch"
         SET before = before #- '{settings,was,options,listening}' #- '{settings,now,options,listening}'
       WHERE before #> '{settings,now,options}' ? 'listening'
    `);
  }

  /** The cards do not come back. */
  public async down(db: QueryRunner): Promise<void> {
    await checkTargets(db, '0,1,2');
  }
}
