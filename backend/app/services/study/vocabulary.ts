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

/** What the reader's cards say about each word: known once any of its cards is, learning once reviewed, else new. A word
 * learned well enough stays known without its card. One they said they do not know since its last review is being
 * learned. The ones to write do not count: a word is known by reading it. */
async function wordStates(db: DataSource, userId: number): Promise<WordState[]> {
  const [rows, notKnown] = await Promise.all([
    db.query(
      `SELECT word_id, state, interval_days, last_review_at, lapses, removed_at IS NOT NULL AS removed,
              suspended_at IS NOT NULL AND removed_at IS NULL AS suspended
         FROM "StudyCard" WHERE user_id = $1 AND kind = 0
          AND (removed_at IS NULL OR state = 2 AND interval_days >= ${KNOWN_INTERVAL_DAYS})
        ORDER BY word_id, removed`,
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
    const state =
      studied === 'known' ? VOCAB_STATE.KNOWN : studied === 'learning' ? VOCAB_STATE.LEARNING : VOCAB_STATE.NEW;
    // KNOWN < LEARNING < NEW as codes, so the lowest is the most advanced card.
    words.set(wordId, {
      wordId,
      state: word ? (Math.min(word.state, state) as VocabStateCode) : state,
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
