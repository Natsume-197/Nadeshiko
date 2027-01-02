import type { DataSource } from 'typeorm';
import { KNOWN_INTERVAL_DAYS, vocabularyStateOf } from '@brigadasos/nadeshiko-shared/study';
import { deleteSourceVocabulary, replaceSourceVocabulary } from '@app/services/vocabulary/repository';
import { type MergedVocabularyProfile, VOCAB_STATE, type VocabStateCode } from '@app/services/vocabulary/types';
import { wordsSaid } from './actions';
import { leechSql, stateName } from './cards';
import type { Db } from './db';
import { loadStudySettings } from './settings';
import { spokenWord } from './spokenWords';

interface WordState {
  wordId: number;
  state: VocabStateCode;
  observedAt: number;
  lapses: number;
  cards: number;
  suspended: number;
}

/** The words that the profile has as known by a card of here. It follows them some minutes behind, so by now the card may
 * say another thing. */
export async function knownByCards(db: Db, userId: number): Promise<Set<number>> {
  const [stored]: Array<{ word_ids: number[]; states: number[] }> = await db.query(
    `SELECT word_ids, states FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'nadeshiko'`,
    [userId],
  );
  return new Set(stored?.word_ids.filter((_, i) => stored.states[i] === VOCAB_STATE.KNOWN));
}

/** When the reader said that they do not know each word, for the ones they said it of. */
export async function wordsNotKnown(db: Db, userId: number): Promise<Map<number, number>> {
  const rows: Array<{ word_id: number; updated_at: Date }> = await db.query(
    `SELECT word_id, updated_at FROM "UserVocabularyMark" WHERE user_id = $1 AND state = ${VOCAB_STATE.UNKNOWN}`,
    [userId],
  );
  return new Map(rows.map((row) => [spokenWord(row.word_id), row.updated_at.getTime()]));
}

const STUDY_STATE_RANK: Partial<Record<VocabStateCode, number>> = {
  [VOCAB_STATE.KNOWN]: 5,
  [VOCAB_STATE.YOUNG]: 4,
  [VOCAB_STATE.LEARNING]: 3,
  [VOCAB_STATE.NEW]: 2,
  [VOCAB_STATE.SUSPENDED]: 1,
};

/** What the reader's cards say about each word: mature once any unsuspended card is, then young, learning, new, or
 * suspended when all active cards are paused. A word learned well enough stays known without its card unless its deck
 * was deleted with `forgot_known`. One they said they do not know since its last review is being learned. The ones to
 * write do not count: a word is known by reading it. */
async function wordStates(db: DataSource, userId: number): Promise<WordState[]> {
  const [rows, notKnown] = await Promise.all([
    db.query(
      `SELECT c.word_id, c.state, c.interval_days, c.last_review_at, c.lapses, c.removed_at IS NOT NULL AS removed,
              c.suspended_at IS NOT NULL AND c.removed_at IS NULL AS suspended
         FROM "StudyCard" c WHERE c.user_id = $1 AND c.kind = 0
          AND (c.removed_at IS NULL OR (c.state = 2 AND c.interval_days >= ${KNOWN_INTERVAL_DAYS}
               AND NOT EXISTS (SELECT 1 FROM "StudyDeck" d WHERE d.id = c.deck_id AND d.forgot_known)))
        ORDER BY c.word_id, removed`,
      [userId],
    ) as Promise<
      Array<{
        word_id: number;
        state: number;
        interval_days: number;
        last_review_at: Date | null;
        lapses: number;
        removed: boolean;
        suspended: boolean;
      }>
    >,
    wordsNotKnown(db, userId),
  ]);
  const words = new Map<number, WordState>();
  for (const { word_id: wordId, removed, ...row } of rows) {
    const observedAt = row.last_review_at?.getTime() ?? 0;
    const word = words.get(wordId);
    const said = vocabularyStateOf({ state: stateName(row.state), intervalDays: row.interval_days });
    const studied = said === 'known' && (notKnown.get(wordId) ?? 0) > observedAt ? 'learning' : said;
    // A card the word still has says better how it goes.
    if (removed && (word || studied !== 'known')) continue;
    const state: VocabStateCode = row.suspended
      ? VOCAB_STATE.SUSPENDED
      : studied === 'known'
        ? VOCAB_STATE.KNOWN
        : row.state === 2 && said !== 'known'
          ? VOCAB_STATE.YOUNG
          : studied === 'learning'
            ? VOCAB_STATE.LEARNING
            : VOCAB_STATE.NEW;
    const best = word && (STUDY_STATE_RANK[word.state] ?? 0) >= (STUDY_STATE_RANK[state] ?? 0) ? word.state : state;
    words.set(wordId, {
      wordId,
      state: best,
      observedAt: Math.max(word?.observedAt ?? 0, observedAt),
      lapses: removed ? 0 : Math.max(word?.lapses ?? 0, row.lapses),
      cards: (word?.cards ?? 0) + (removed ? 0 : 1),
      suspended: (word?.suspended ?? 0) + (row.suspended ? 1 : 0),
    });
  }
  return [...words.values()];
}

/** The reader's leeches, with how many times they failed each: the ones that the study pages list, by the number of
 * failures the reader chose. They are not in the profile: that number may change without a word changing state. */
export async function leechesOf(db: Db, userId: number): Promise<Map<number, number>> {
  const [settings, known] = await Promise.all([
    loadStudySettings(db, userId),
    wordsSaid(db, userId, VOCAB_STATE.KNOWN),
  ]);
  const rows: Array<{ word_id: number; lapses: number }> = await db.query(
    `SELECT c.word_id, max(c.lapses)::int AS lapses FROM "StudyCard" c
      WHERE c.user_id = $1 AND c.kind = 0 AND ${leechSql(settings)} GROUP BY c.word_id`,
    [userId, known],
  );
  return new Map(rows.map((row) => [row.word_id, row.lapses]));
}

export interface DeletedDeckKnown {
  id: number;
  name: string;
  words: number;
  removedAt: string;
}

/** Deleted decks that still keep mature words in the reader's vocabulary because they were deleted without
 * forgetting learned words. Words still covered by an active reading card or marked unknown afterwards are excluded. */
export async function deletedDeckKnownWords(db: Db, userId: number): Promise<DeletedDeckKnown[]> {
  const rows: Array<{ id: number; name: string; words: number; removed_at: Date }> = await db.query(
    `SELECT d.id, d.name, d.removed_at, count(DISTINCT c.word_id)::int AS words
       FROM "StudyDeck" d
       JOIN "StudyCard" c ON c.deck_id = d.id AND c.user_id = d.user_id
      WHERE d.user_id = $1
        AND d.removed_at IS NOT NULL
        AND NOT d.forgot_known
        AND c.kind = 0
        AND c.state = 2
        AND c.interval_days >= ${KNOWN_INTERVAL_DAYS}
        AND NOT EXISTS (
          SELECT 1 FROM "StudyCard" live
           WHERE live.user_id = d.user_id AND live.word_id = c.word_id
             AND live.kind = 0 AND live.removed_at IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM "UserVocabularyMark" m
           WHERE m.user_id = d.user_id AND m.word_id = c.word_id
             AND m.state = ${VOCAB_STATE.UNKNOWN}
             AND m.updated_at > COALESCE(c.last_review_at, to_timestamp(0))
        )
      GROUP BY d.id, d.name, d.removed_at
      ORDER BY d.removed_at DESC, d.id DESC`,
    [userId],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    words: row.words,
    removedAt: row.removed_at.toISOString(),
  }));
}

/** Marks one already-deleted deck as forgetting its learned words and resyncs the `nadeshiko` vocabulary source. */
export async function forgetDeletedDeckKnown(
  db: DataSource,
  userId: number,
  deckId: number,
): Promise<{ found: boolean; merged: (MergedVocabularyProfile & { revision: number }) | null }> {
  const rows: Array<{ id: number }> = await db.query(
    `WITH u AS (
       UPDATE "StudyDeck"
          SET forgot_known = true
        WHERE id = $1 AND user_id = $2 AND removed_at IS NOT NULL
       RETURNING id
     )
     SELECT id FROM u`,
    [deckId, userId],
  );
  if (!rows[0]) return { found: false, merged: null };
  const merged = await syncStudyVocabulary(db, userId);
  return { found: true, merged };
}

/** Marks every deleted deck as forgetting its learned words (used when resetting My Vocabulary). */
export async function forgetAllDeletedDecksKnown(db: Db, userId: number): Promise<void> {
  await db.query(
    `UPDATE "StudyDeck"
        SET forgot_known = true
      WHERE user_id = $1 AND removed_at IS NOT NULL AND NOT forgot_known`,
    [userId],
  );
}

/**
 * Brings the reader's vocabulary up to date with their cards, as the `nadeshiko` source. Writes only when some word
 * changed state: every write rebuilds the packed profile and starts its searches and recommendations over, so
 * answering cards alone must not cause one. Returns the profile it wrote, or null.
 */
export async function syncStudyVocabulary(
  db: DataSource,
  userId: number,
): Promise<(MergedVocabularyProfile & { revision: number }) | null> {
  const [words, stored] = await Promise.all([
    wordStates(db, userId),
    db.query(`SELECT word_ids, states FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'nadeshiko'`, [
      userId,
    ]) as Promise<Array<{ word_ids: number[]; states: number[] }>>,
  ]);
  const before = stored[0];
  if (words.length === 0) return before ? deleteSourceVocabulary(db, userId, 'nadeshiko') : null;
  const states = new Map(before?.word_ids.map((id, i) => [id, before.states[i]]));
  if (states.size === words.length && words.every((word) => states.get(word.wordId) === word.state)) return null;
  return replaceSourceVocabulary(
    db,
    userId,
    'nadeshiko',
    words.map((word) => word.wordId),
    words.map((word) => word.state),
    words.map((word) => word.observedAt),
    words.map((word) => Math.min(word.lapses, 32_767)),
    // Which ones are leeches is asked of the cards: `leechesOf`.
    words.map(() => false),
    words.map((word) => word.cards),
    words.map((word) => word.suspended),
    words.map(() => 0),
  );
}
