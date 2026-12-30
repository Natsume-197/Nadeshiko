import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a card can be of, as in 1800900000000: a word, a kanji or a kana, or a pair of kana. */
const WORD = '(kind IN (0,1,2) AND word_id > 0)';
const ONE = '(kind IN (2,3) AND char_length(reading)=1 AND word_id = -2 * ascii(reading) - (kind-2))';
const PAIR = `(kind IN (2,3) AND char_length(reading)=2
  AND ascii(substr(reading,1,1)) BETWEEN 12288 AND 12543 AND ascii(substr(reading,2,1)) BETWEEN 12288 AND 12543
  AND word_id = -(3000000 + ((ascii(substr(reading,1,1)) - 12288) * 256 + ascii(substr(reading,2,1)) - 12288) * 2)
    - (kind-2))`;
/** Or a note of the reader, whose number and place are in the reading: the range of `noteTarget`, below all of those. */
const NOTE = '(kind = 4 AND word_id < -16777216)';

/**
 * How the cards of a deck that comes in a file from Anki looked there: its templates, what each note says and the files they
 * name, so that the reader goes on with the cards they had. The ones that are of no word of ours can come too now.
 */
export class StudyCardLooks1801800000000 implements MigrationInterface {
  name = 'StudyCardLooks1801800000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target",
      ADD CONSTRAINT "CHK_study_target" CHECK (${WORD} OR ${ONE} OR ${PAIR} OR ${NOTE}) NOT VALID`);

    // A kind of note of an import, by its place among them. "data" is an `AnkiNoteType` as `packText` leaves it: nobody here
    // reads it. "files" are the ones it names, with their sizes.
    await db.query(`
      CREATE TABLE "StudyNoteType" (
        "id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "batch_id" bigint NOT NULL,
        "place" smallint NOT NULL,
        "name" varchar(255) NOT NULL,
        "data" text NOT NULL,
        "files" jsonb NOT NULL,
        CONSTRAINT "UQ_study_note_type" UNIQUE ("batch_id", "place"),
        CONSTRAINT "FK_study_note_type_batch" FOREIGN KEY ("batch_id") REFERENCES "StudyBatch"("id") ON DELETE CASCADE
      )
    `);
    // "note" is its number in Anki, "title" what it says first, and "data" all of it, packed too. "batch_id" is the import
    // that takes it away when it is undone; its files are those of the one of its type.
    await db.query(`
      CREATE TABLE "StudyOwnNote" (
        "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "batch_id" bigint NOT NULL,
        "type_id" integer NOT NULL,
        "note" bigint NOT NULL,
        "title" varchar(120),
        "data" text NOT NULL,
        "files" jsonb NOT NULL,
        CONSTRAINT "UQ_study_own_note" UNIQUE ("batch_id", "note"),
        CONSTRAINT "FK_study_own_note_batch" FOREIGN KEY ("batch_id") REFERENCES "StudyBatch"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_own_note_type" FOREIGN KEY ("type_id") REFERENCES "StudyNoteType"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_study_own_note_type" ON "StudyOwnNote" ("type_id")');
    // Of several, the last one is how the card looks. The others are how it did, for whoever undoes an import. "deck" is the
    // name of its deck in Anki, which a template can show.
    await db.query(`
      CREATE TABLE "StudyCardLook" (
        "card_id" bigint NOT NULL,
        "note_id" bigint NOT NULL,
        "ord" smallint NOT NULL,
        "deck" varchar(255),
        PRIMARY KEY ("card_id", "note_id"),
        CONSTRAINT "FK_study_card_look_card" FOREIGN KEY ("card_id") REFERENCES "StudyCard"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_card_look_note" FOREIGN KEY ("note_id") REFERENCES "StudyOwnNote"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_study_card_look_note" ON "StudyCardLook" ("note_id")');

    // The files of a reader's decks, each once however many times it comes. As in "StudyOwnFile", what is not here yet has
    // no "key".
    await db.query(`
      CREATE TABLE "StudyLookFile" (
        "id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "name" varchar(255) NOT NULL,
        "size" integer NOT NULL,
        "bytes" integer,
        "type" varchar(100),
        "key" varchar(80) UNIQUE,
        CONSTRAINT "UQ_study_look_file" UNIQUE ("user_id", "name", "size"),
        CONSTRAINT "FK_study_look_file_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await db.query(`
      CREATE TRIGGER "TR_study_look_file_deleted" AFTER DELETE ON "StudyLookFile"
        REFERENCING OLD TABLE AS deleted FOR EACH STATEMENT EXECUTE FUNCTION study_own_file_deleted()
    `);
    // The ones that the notes of an import name. "design" says that its templates do.
    await db.query(`
      CREATE TABLE "StudyLookName" (
        "batch_id" bigint NOT NULL,
        "name" varchar(255) NOT NULL,
        "file_id" integer NOT NULL,
        "design" boolean NOT NULL DEFAULT false,
        PRIMARY KEY ("batch_id", "name"),
        CONSTRAINT "FK_study_look_name_batch" FOREIGN KEY ("batch_id") REFERENCES "StudyBatch"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_look_name_file" FOREIGN KEY ("file_id") REFERENCES "StudyLookFile"("id") ON DELETE CASCADE
      )
    `);
    await db.query('CREATE INDEX "IDX_study_look_name_file" ON "StudyLookName" ("file_id")');
  }

  public async down(db: QueryRunner): Promise<void> {
    // Never erase reviews as a side effect of a downgrade.
    await db.query(`DO $$ BEGIN IF EXISTS(SELECT FROM "StudyCard" WHERE kind = 4)
      THEN RAISE EXCEPTION 'Cards of no word still exist'; END IF; END $$`);
    await db.query(`ALTER TABLE "StudyCard" DROP CONSTRAINT "CHK_study_target",
      ADD CONSTRAINT "CHK_study_target" CHECK (${WORD} OR ${ONE} OR ${PAIR}) NOT VALID`);
    await db.query('DROP TABLE IF EXISTS "StudyLookName"');
    await db.query('DROP TABLE IF EXISTS "StudyLookFile"');
    await db.query('DROP TABLE IF EXISTS "StudyCardLook"');
    await db.query('DROP TABLE IF EXISTS "StudyOwnNote"');
    await db.query('DROP TABLE IF EXISTS "StudyNoteType"');
  }
}
