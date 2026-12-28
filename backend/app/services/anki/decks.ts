import {
  type AddonState,
  type AnkiCardsQuery,
  type AnkiWords,
  quotedForAnki,
} from '@brigadasos/nadeshiko-shared/ankiAddon';
import { ANKI_OWN_TAG } from '@brigadasos/nadeshiko-shared/ankiOwn';
import type { Db } from '@app/services/study/db';

/** Which cards of their Anki a reader wants to be read, and where the word is in them. They say it on the site. */

interface WordsRow {
  decks_query: string;
  word_field: string | null;
  reading_field: string | null;
  mature_interval_days: number;
}

/** The settings of their vocabulary, as the site uses them when it reads Anki itself. */
export async function loadWords(db: Db, userId: number): Promise<AnkiWords | null> {
  const [row]: WordsRow[] = await db.query(
    `SELECT decks_query, word_field, reading_field, mature_interval_days FROM "AnkiSyncConfig" WHERE user_id = $1`,
    [userId],
  );
  return row
    ? {
        decksQuery: row.decks_query.trim() || 'deck:*',
        wordField: row.word_field ?? 'Expression',
        readingField: row.reading_field,
        matureIntervalDays: row.mature_interval_days,
      }
    : null;
}

export async function saveWords(db: Db, userId: number, words: AnkiWords): Promise<void> {
  await db.query(
    `INSERT INTO "AnkiSyncConfig" (user_id, decks_query, word_field, reading_field, mature_interval_days)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE
       SET decks_query = EXCLUDED.decks_query, word_field = EXCLUDED.word_field,
           reading_field = EXCLUDED.reading_field, mature_interval_days = EXCLUDED.mature_interval_days,
           updated_at = now()`,
    [userId, words.decksQuery, words.wordField, words.readingField, words.matureIntervalDays],
  );
}

/** The add-on finds the field of each note that does not have this one. */
const WORD_FIELD = 'Expression';
function begunIn(decks: readonly string[]): string {
  const any = decks.map((deck) => `deck:${quotedForAnki(deck)}`).join(' OR ');
  return `${decks.length > 1 ? `(${any})` : any} -is:new -is:suspended`;
}

/** The words come from the decks that are reviewed here, unless the reader has said from which: these are the ones there
 * were and the ones there are now. */
export async function wordsFromDecks(
  db: Db,
  userId: number,
  before: readonly string[],
  now: readonly string[],
): Promise<void> {
  await db.query(
    `INSERT INTO "AnkiSyncConfig" AS c (user_id, decks_query, word_field) VALUES ($1, $2, '${WORD_FIELD}')
     ON CONFLICT (user_id) DO UPDATE SET decks_query = EXCLUDED.decks_query, updated_at = now()
      WHERE c.decks_query = $3`,
    [userId, begunIn(now), begunIn(before)],
  );
}

/** Where the answers of every day come from: the reader's vocabulary, the decks they review here too, whose answers count
 * for the cards they have of their words, the words of theirs that went there from here, and the decks they brought their
 * history of. None for someone who studies nothing
 * here. */
export async function reviewDecks(
  db: Db,
  userId: number,
  words: AnkiWords | null,
): Promise<Pick<AddonState, 'reviews' | 'imported'>> {
  const [{ studies, own, here, imported, brought }]: [
    { studies: boolean; own: boolean; here: string[]; imported: string | null; brought: AnkiCardsQuery[] },
  ] = await db.query(
    `WITH done AS (
         SELECT id, summary FROM "StudyBatch"
          WHERE user_id = $1 AND kind = 'import' AND status = 'done' AND summary->>'source' = 'anki'
                -- Of a deck that is only here now all the answers were here.
                AND NOT summary ? 'leaves'
          ORDER BY id DESC LIMIT 10
       ) SELECT EXISTS (SELECT 1 FROM "StudyCard" WHERE user_id = $1 AND removed_at IS NULL) AS studies,
                EXISTS (SELECT 1 FROM "AnkiOwnDeck" WHERE user_id = $1 AND "on") AS own,
                ARRAY(SELECT name FROM "AnkiDeck" WHERE user_id = $1 ORDER BY id) AS here,
                (SELECT max(id)::text FROM done) AS imported,
                COALESCE((SELECT jsonb_agg(summary->'from' ORDER BY id DESC) FROM done WHERE summary ? 'from'), '[]') AS brought`,
    [userId],
  );
  if (!studies) return { reviews: [], imported };
  const decks = new Map<string, AnkiCardsQuery>();
  const { wordField, readingField } = words ?? { wordField: WORD_FIELD, readingField: null };
  const reviewedHere = here.length === 0 ? [] : [{ decksQuery: begunIn(here), wordField, readingField }];
  // What went there from here, wherever they have it now.
  const ours = own ? [{ decksQuery: `tag:${ANKI_OWN_TAG}`, wordField: 'Word', readingField: 'WordReading' }] : [];
  for (const query of [...ours, ...(words ? [words] : []), ...reviewedHere, ...brought]) {
    const { decksQuery, wordField: word, readingField: reading } = query;
    decks.set(JSON.stringify([decksQuery, word, reading]), { decksQuery, wordField: word, readingField: reading });
  }
  return { reviews: [...decks.values()], imported };
}
