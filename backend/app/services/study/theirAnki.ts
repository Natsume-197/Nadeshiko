import type { Db } from './db';

/**
 * The decks of the reader's Anki beside the cards they have here (task 73). A word that is in both is asked once: there,
 * from the moment it begins there. What they answer to it comes to its card here too (`anki/reviews.ts`), which goes on
 * from that point if its deck stops.
 */

/** The decks of reader `$1`, while they are reviewed here. */
export const THEIR_DECKS = `(SELECT id FROM "AnkiDeck" WHERE user_id = $1 AND status = 'ready')`;

/**
 * With the reader as `$1` and their cards as `c`: the word of a card is asked in their Anki. One that is new here waits for
 * its turn there. One that has begun here goes on until it begins there. What is practised by ear is only here.
 */
export const askedInAnki = (card: 'c' | 'o' = 'c'): string => `EXISTS (
  SELECT 1 FROM "AnkiEntry" e
   WHERE e.deck_id IN ${THEIR_DECKS} AND e.word_id = ${card}.word_id AND ${card}.kind = 0 AND NOT e.suspended
     AND (e.state <> 0 OR ${card}.state = 0))`;

/** The word of `c` is read in their Anki on the study day that began at `today`, or could be. */
export const readInAnki = (today: string): string => `EXISTS (
  SELECT 1 FROM "AnkiEntry" e
   WHERE e.deck_id IN ${THEIR_DECKS} AND e.word_id = c.word_id AND e.state <> 0 AND NOT e.suspended
     AND (e.last_review_at >= ${today}::timestamptz OR e.due_at < ${today}::timestamptz + interval '23 hours'))`;

/** The cards of reader `$1` whose words are counted with their Anki, which has told what was done with them. */
export const CARDS_IN_ANKI = `SELECT c.id FROM "AnkiDeck" d JOIN "AnkiEntry" e ON e.deck_id = d.id
    JOIN "StudyCard" c ON c.user_id = $1 AND c.word_id = e.word_id AND c.kind = 0
   WHERE d.user_id = $1 AND d.history IS NOT NULL`;

/** With their answers as `r`: one that came from there, and is counted there. */
export const COUNTED_IN_ANKI = `(r.origin <> 0 AND r.card_id IN (${CARDS_IN_ANKI}))`;

/** With an answer of reader `$1` as `r` and its card as `c`: one given in their Anki to a word of its decks. It took a place
 * there, where the day has limits of its own, and takes none of the day here. */
export const TAKEN_IN_ANKI = `(r.origin <> 0 AND c.kind = 0 AND EXISTS (
  SELECT 1 FROM "AnkiEntry" e WHERE e.deck_id IN ${THEIR_DECKS} AND e.word_id = c.word_id))`;

/** With an answer that was given here to a card of their Anki as `a`: that card is one of here now (`import/keep.ts`), and
 * the answer is on it. */
export const KEPT_HERE = `EXISTS (
  SELECT 1 FROM "StudyReview" kept WHERE kept.user_id = a.user_id AND kept.client_id = a.client_id AND kept.origin = 0)`;

/** The words of those decks: the ones that have begun, and the ones that will come one day. */
export async function wordsInAnki(db: Db, userId: number): Promise<{ begun: number[]; coming: number[] }> {
  const rows: Array<{ word_id: number; begun: boolean }> = await db.query(
    `SELECT word_id, bool_or(state <> 0) AS begun FROM "AnkiEntry"
      WHERE deck_id IN ${THEIR_DECKS} AND word_id IS NOT NULL AND (state <> 0 OR NOT suspended) GROUP BY word_id`,
    [userId],
  );
  const which = (begun: boolean) => rows.filter((row) => row.begun === begun).map((row) => row.word_id);
  return { begun: which(true), coming: which(false) };
}

/**
 * The cards of the decks of reader `$1`'s Anki, also of a paused one or only `reviewed`, with the columns that the ones here
 * have (`CARD_COLUMNS`). `note` is what the card says there: it may be no word of the dictionary, and it is found by it.
 */
export const cardsInAnki = (reviewed = false): string => `
  SELECT card_id AS id, word_id, reading, 0 AS kind, state, 0 AS step, stability, difficulty, NULL::real AS stability_slow,
         NULL::real AS stability_fast, due_at, last_review_at, interval_days, reps, lapses,
         CASE WHEN suspended THEN due_at END AS suspended_at, NULL::timestamptz AS removed_at, NULL::int AS segment_id,
         false AS pinned, 'anki' AS added_from, -deck_id AS source_id, own.id AS deck_id, NULL AS meaning, word AS note,
         to_timestamp(least(card_id / 1000.0, EXTRACT(epoch FROM now()))) AS created_at
    FROM "AnkiEntry" their LEFT JOIN "StudyDeck" own ON own.anki_deck_id = their.deck_id
   WHERE deck_id IN ${reviewed ? THEIR_DECKS : `(SELECT id FROM "AnkiDeck" WHERE user_id = $1)`}`;

/** With a card as `c`: there is something to show of it. One of no word that was deleted long ago has nothing left. */
const CAN_BE_SHOWN = '(c.kind <> 4 OR EXISTS (SELECT 1 FROM "StudyCardLook" l WHERE l.card_id = c.id))';

/** All that a list of cards can show, with the same columns: the cards of reader `$1`, and the words of the decks of their
 * Anki, also of a paused one, or only `reviewed`. Of a word that is in both, the one that is asked. */
export const listedCards = (columns: string, reviewed = false): string => `(
  SELECT ${columns}, c.created_at FROM "StudyCard" c
   WHERE c.user_id = $1 AND (c.removed_at IS NOT NULL OR NOT ${askedInAnki()}) AND ${CAN_BE_SHOWN}
  UNION ALL
  ${cardsInAnki(reviewed)} AND main
     AND NOT EXISTS (SELECT 1 FROM "StudyCard" c
                      WHERE c.user_id = $1 AND c.word_id = their.word_id AND c.kind = 0 AND c.removed_at IS NULL
                        AND NOT ${askedInAnki()}))`;
