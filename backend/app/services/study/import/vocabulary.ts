import type { EntityManager } from 'typeorm';
import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import { recomputeUserVocabulary, replaceSourceVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE, type VocabStateCode } from '@app/services/vocabulary/types';
import { countedAs } from '../spokenWords';

/** Words the other app never asks about, which join the reader's vocabulary as something that app says. */

export interface SaidWord {
  known: boolean;
  /** When the reader said it. */
  at: number;
}

/** What an import said of a word, and what the same app had said before: state and when, or nothing. */
export type WordMove = [wordId: number, state: VocabStateCode, before: [state: VocabStateCode, at: number] | null];

/** The columns of `UserVocabularySource`, which hold a value per word. */
interface SourceRow {
  word_ids: number[];
  states: VocabStateCode[];
  observed_at: string[];
  lapses: number[];
  is_leech: boolean[];
  card_count: number[];
  suspended_count: number[];
  note_ids: string[];
}

interface SourceWord {
  state: VocabStateCode;
  at: number;
  lapses: number;
  leech: boolean;
  cards: number;
  suspended: number;
  note: number;
}

/** Changes some words of an app's part of the vocabulary and leaves the others as they are. */
async function changeSource(
  db: EntityManager,
  userId: number,
  source: ImportSource,
  change: (words: Map<number, SourceWord>) => void,
): Promise<void> {
  const [row]: SourceRow[] = await db.query(
    `SELECT word_ids, states, observed_at, lapses, is_leech, card_count, suspended_count, note_ids
       FROM "UserVocabularySource" WHERE user_id = $1 AND source = $2 FOR UPDATE`,
    [userId, source],
  );
  const words = new Map(
    row?.word_ids.map((id, i): [number, SourceWord] => [
      id,
      {
        state: row.states[i] ?? VOCAB_STATE.UNKNOWN,
        at: Number(row.observed_at[i] ?? 0),
        lapses: row.lapses[i] ?? 0,
        leech: row.is_leech[i] ?? false,
        cards: row.card_count[i] ?? 0,
        suspended: row.suspended_count[i] ?? 0,
        note: Number(row.note_ids[i] ?? 0),
      },
    ]),
  );
  change(words);
  if (words.size === 0) {
    await db.query('DELETE FROM "UserVocabularySource" WHERE user_id = $1 AND source = $2', [userId, source]);
    await recomputeUserVocabulary(db, userId);
    return;
  }
  const all = [...words.values()];
  await replaceSourceVocabulary(
    db,
    userId,
    source,
    [...words.keys()],
    all.map((word) => word.state),
    all.map((word) => word.at),
    all.map((word) => word.lapses),
    all.map((word) => word.leech),
    all.map((word) => word.cards),
    all.map((word) => word.suspended),
    all.map((word) => word.note),
  );
}

export async function bringWords(
  db: EntityManager,
  userId: number,
  source: ImportSource,
  said: ReadonlyMap<number, SaidWord>,
): Promise<WordMove[]> {
  const moves: WordMove[] = [];
  if (said.size === 0) return moves;
  await changeSource(db, userId, source, (words) => {
    for (const [spoken, { known, at }] of said) {
      const state = known ? VOCAB_STATE.KNOWN : VOCAB_STATE.IGNORED;
      for (const wordId of countedAs(spoken)) {
        const before = words.get(wordId);
        if (before?.state === state) continue;
        moves.push([wordId, state, before ? [before.state, before.at] : null]);
        words.set(wordId, { lapses: 0, leech: false, cards: 0, suspended: 0, note: 0, ...before, state, at });
      }
    }
  });
  return moves;
}

/** Takes back what an import said, where nothing newer has been said since. */
export async function takeBackWords(
  db: EntityManager,
  userId: number,
  source: ImportSource,
  moves: readonly WordMove[],
): Promise<void> {
  if (moves.length === 0) return;
  await changeSource(db, userId, source, (words) => {
    for (const [wordId, state, before] of moves) {
      const word = words.get(wordId);
      if (word?.state !== state) continue;
      if (before) words.set(wordId, { ...word, state: before[0], at: before[1] });
      else words.delete(wordId);
    }
  });
}
