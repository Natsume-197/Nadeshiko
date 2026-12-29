import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Decks that hold where their words come from (task 73). Until here each source was a deck, and so was all that had none. */
export class StudyDecks1800400000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // "settings" is what the deck decides for itself, and "anki_deck_id" the deck of their Anki whose cards it has too: it
    // stays when that one goes. One that was deleted waits a month with "removed_at", in case the reader wants it back,
    // and "moved" are the cards that another deck took from it then. "from_source" is only for what comes below.
    await db.query(`
      CREATE TABLE "StudyDeck" (
        "id" integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "user_id" integer NOT NULL,
        "name" varchar(80) NOT NULL,
        "settings" jsonb NOT NULL DEFAULT '{}',
        "anki_deck_id" integer UNIQUE,
        "removed_at" timestamptz,
        "moved" bigint[],
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "from_source" integer,
        CONSTRAINT "FK_study_deck_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_study_deck_anki" FOREIGN KEY ("anki_deck_id") REFERENCES "AnkiDeck"("id") ON DELETE SET NULL
      )
    `);
    await db.query('CREATE INDEX "IDX_study_deck_user" ON "StudyDeck" ("user_id")');

    // "deck_id" is null only for an episode that the reader says they watched. "first" makes a list of the most common
    // words out of a longer one: so many of them.
    await db.query(`
      ALTER TABLE "StudySource"
        ADD COLUMN "deck_id" integer CONSTRAINT "FK_study_source_deck" REFERENCES "StudyDeck"("id") ON DELETE CASCADE,
        ADD COLUMN "first" integer,
        ADD COLUMN "removed_at" timestamptz
    `);
    // "source_id" goes on saying which source gave the word.
    await db.query(`
      ALTER TABLE "StudyCard"
        ADD COLUMN "deck_id" integer CONSTRAINT "FK_study_card_deck" REFERENCES "StudyDeck"("id") ON DELETE SET NULL
    `);

    // An episode that was studied and watched is both things from now on.
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query(`
      INSERT INTO "StudySource" (user_id, kind, media_id, episode, active, watched_at, created_at)
      SELECT user_id, kind, media_id, episode, false, watched_at, created_at
        FROM "StudySource" WHERE active AND watched_at IS NOT NULL
    `);
    await db.query('UPDATE "StudySource" SET watched_at = NULL WHERE active');

    // The last deck made is shown first, so they are made backwards: at the end, the words that the reader saved or
    // brought, which were in no deck.
    await db.query(`
      INSERT INTO "StudyDeck" (user_id, name)
      SELECT DISTINCT c.user_id, 'My words' FROM "StudyCard" c
        LEFT JOIN "StudySource" s ON s.id = c.source_id AND s.watched_at IS NULL
       WHERE s.id IS NULL AND c.removed_at IS NULL
    `);
    await db.query(`
      UPDATE "StudyCard" c SET deck_id = d.id FROM "StudyDeck" d
       WHERE d.user_id = c.user_id AND c.removed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM "StudySource" s WHERE s.id = c.source_id AND s.watched_at IS NULL)
    `);
    await db.query(`
      INSERT INTO "StudyDeck" (user_id, name, created_at, from_source)
      SELECT s.user_id,
             left(COALESCE(w.name, c.name, t.name, m.romaji_name, m.english_name, 'Deck')
                  || CASE WHEN s.kind = 'episode' AND NOT (m.airing_format = 'MOVIE' AND m.episode_count = 1)
                          THEN ' · ' || s.episode ELSE '' END, 80),
             s.created_at, s.id
        FROM "StudySource" s
        LEFT JOIN "WordSet" w ON w.id = s.word_set_id
        LEFT JOIN "Collection" c ON c.id = s.collection_id
        LEFT JOIN "StudyText" t ON t.id = s.text_id
        LEFT JOIN "Media" m ON m.id = s.media_id
       WHERE s.watched_at IS NULL
       ORDER BY s.user_id, s.position DESC, s.id DESC
    `);
    await db.query('UPDATE "StudySource" s SET deck_id = d.id FROM "StudyDeck" d WHERE d.from_source = s.id');
    await db.query(`
      UPDATE "StudyCard" c SET deck_id = s.deck_id FROM "StudySource" s WHERE s.id = c.source_id AND s.deck_id IS NOT NULL
    `);
    await db.query(`
      INSERT INTO "StudyDeck" (user_id, name, anki_deck_id, created_at)
      SELECT user_id, left(regexp_replace(name, '^.*::', ''), 80), id, created_at FROM "AnkiDeck"
       ORDER BY user_id, id DESC
    `);
    await db.query('ALTER TABLE "StudyDeck" DROP COLUMN "from_source"');
    await db.query('CREATE INDEX "IDX_study_card_deck" ON "StudyCard" ("deck_id") WHERE "deck_id" IS NOT NULL');
    await db.query('CREATE INDEX "IDX_study_source_deck" ON "StudySource" ("deck_id") WHERE "deck_id" IS NOT NULL');
    await db.query(`
      CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
        ("user_id", COALESCE("deck_id", 0), "kind", COALESCE("word_set_id", 0), COALESCE("first", 0),
         COALESCE("media_id", 0), COALESCE("episode", -1), COALESCE("collection_id", 0), COALESCE("text_id", 0))
        WHERE "removed_at" IS NULL
    `);

    // So many times said in it, or so much of it understood, are now two of the ways to choose its words.
    await db.query(`
      UPDATE "StudySource" SET options = options - 'atLeast' - 'goal' ||
        CASE WHEN options->>'goal' IS NOT NULL
             THEN jsonb_build_object('what', 'cover', 'amount', (options->>'goal')::int)
             WHEN (options->>'atLeast')::int > 1
             THEN jsonb_build_object('what', 'times', 'amount', (options->>'atLeast')::int)
             ELSE '{}'::jsonb END
       WHERE options ?| ARRAY['atLeast', 'goal']
    `);
    // Being ready by a date.
    await db.query(`
      ALTER TABLE "StudySource" DROP COLUMN "ready_by", DROP COLUMN "ready_share", DROP COLUMN "plan_start"
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      ALTER TABLE "StudySource"
        ADD COLUMN "ready_by" date, ADD COLUMN "ready_share" smallint, ADD COLUMN "plan_start" jsonb
    `);
    await db.query(`
      UPDATE "StudySource" SET options = options - 'what' - 'amount' - 'skip' - 'without' ||
        CASE WHEN options->>'what' = 'cover' THEN jsonb_build_object('goal', options->'amount')
             WHEN options->>'what' = 'times' THEN jsonb_build_object('atLeast', options->'amount')
             ELSE '{}'::jsonb END
       WHERE options ?| ARRAY['what', 'amount', 'skip', 'without']
    `);
    // Of a source that is in several decks, the first one. The other cards are of none.
    await db.query(`
      DELETE FROM "StudySource" s
       WHERE s.removed_at IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM "StudySource" o
             WHERE o.user_id = s.user_id AND o.id <> s.id AND o.removed_at IS NULL AND o.kind = s.kind
               AND o.word_set_id IS NOT DISTINCT FROM s.word_set_id AND o.media_id IS NOT DISTINCT FROM s.media_id
               AND o.episode IS NOT DISTINCT FROM s.episode AND o.collection_id IS NOT DISTINCT FROM s.collection_id
               AND o.text_id IS NOT DISTINCT FROM s.text_id
               AND (o.deck_id IS NOT NULL, -o.id) > (s.deck_id IS NOT NULL, -s.id))
    `);
    await db.query('DROP INDEX "UQ_study_source_target"');
    await db.query('DROP INDEX "IDX_study_source_deck"');
    await db.query('ALTER TABLE "StudyCard" DROP COLUMN "deck_id"');
    await db.query(`
      ALTER TABLE "StudySource" DROP COLUMN "deck_id", DROP COLUMN "first", DROP COLUMN "removed_at"
    `);
    await db.query(`
      CREATE UNIQUE INDEX "UQ_study_source_target" ON "StudySource"
        ("user_id", "kind", COALESCE("word_set_id", 0), COALESCE("media_id", 0), COALESCE("episode", -1),
         COALESCE("collection_id", 0), COALESCE("text_id", 0))
    `);
    await db.query('DROP TABLE "StudyDeck"');
  }
}
