import type { DataSource } from 'typeorm';
import { parseStudyCardKey, studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import type { CardAction } from '@brigadasos/nadeshiko-shared/studyApi';
import { DuplicateKeyError, NotFoundError } from '@app/errors';
import { setManualMarksBulk, takeBackMarks } from '@app/services/vocabulary/repository';
import { VOCAB_STATE, type VocabStateCode } from '@app/services/vocabulary/types';
import { type GivenBy, keyOfRow, KINDS, loadCardsByKey, resolveReadings, type StudyCardRow } from './cards';
import { changeStudy, type Db } from './db';
import { assertDeck } from './decks';
import { givenCards, loadRules, rebuildCards, restartCards } from './reviews';
import { loadStudySettings, todayOf, startOfDay } from './settings';
import { countedAs, spokenWord } from './spokenWords';

/** What was giving the word, for a card that is created now. */
interface Which extends GivenBy {
  /** Only cards that exist: a page that lists them can be behind, and one moved to another word would get a copy under
   * the old one. */
  existing?: boolean;
}

/** The cards with these keys, creating the ones a list was showing and nobody had reviewed yet. */
async function existingCards(
  db: Db,
  userId: number,
  keys: readonly string[],
  { existing = false, ...by }: Which,
): Promise<StudyCardRow[]> {
  const found = existing
    ? await loadCardsByKey(db, userId, keys)
    : await givenCards(db, userId, new Map(keys.map((key) => [key, by])));
  return [...found.values()];
}

const ACTION_SQL = {
  suspend: 'suspended_at = COALESCE(c.suspended_at, now())',
  resume: 'suspended_at = NULL',
  remove: 'removed_at = COALESCE(c.removed_at, now())',
  restore: 'removed_at = NULL, suspended_at = NULL',
};

/** Does to the cards by ear what is about to be done to the reading cards with these ids, where that is about the whole
 * word: to the ones that still come up, or to bring them back, to the ones that stopped at the same time. */
export async function changeByEar(
  db: Db,
  userId: number,
  action: keyof typeof ACTION_SQL,
  ids: readonly string[],
): Promise<void> {
  const which =
    action === 'suspend' || action === 'remove'
      ? 'c.suspended_at IS NULL AND c.removed_at IS NULL'
      : '(c.suspended_at = r.suspended_at OR c.removed_at = r.removed_at)';
  await db.query(
    `UPDATE "StudyCard" c SET ${ACTION_SQL[action]} FROM "StudyCard" r
      WHERE r.user_id = $1 AND r.id = ANY($2::bigint[]) AND r.kind = 0
        AND c.user_id = r.user_id AND c.word_id = r.word_id AND c.reading = r.reading AND c.kind = 1
        AND ${which}`,
    [userId, ids],
  );
}

/** Leaves these cards for the next study day. Only the date moves: the interval and the history stay as they are, so
 * `today`, which plays the history again, takes it back. */
async function putOffCards(db: Db, userId: number, rows: readonly StudyCardRow[]): Promise<void> {
  const settings = await loadStudySettings(db, userId);
  await db.query(`UPDATE "StudyCard" SET due_at = GREATEST(due_at, $3) WHERE user_id = $1 AND id = ANY($2::bigint[])`, [
    userId,
    rows.map((row) => row.id),
    startOfDay(settings, todayOf(settings) + 1),
  ]);
}

/** The words the reader said this of, under the ids their cards use. */
export async function wordsSaid(db: Db, userId: number, state: VocabStateCode): Promise<number[]> {
  const rows: Array<{ word_id: number }> = await db.query(
    `SELECT word_id FROM "UserVocabularyMark" WHERE user_id = $1 AND state = $2`,
    [userId, state],
  );
  return rows.map((row) => spokenWord(row.word_id));
}

const wordIdsOf = (keys: readonly string[]): number[] => [
  ...new Set(
    keys
      .flatMap((key) => {
        const card = parseStudyCardKey(key);
        return card && card.kind !== 'writing' ? card.wordId : [];
      })
      .filter((id) => id > 0),
  ),
];

/** The cards that were not coming up before an action, by why, so that taking it back leaves them as they were. */
interface RestingCards {
  /** Paused by the reader. */
  paused: string[];
  /** Paused because the reader said they know the word, or that they do not want it. */
  known: string[];
  ignored: string[];
}

async function restingCards(db: Db, userId: number, keys: readonly string[]): Promise<RestingCards> {
  const resting: RestingCards = { paused: [], known: [], ignored: [] };
  const rows = [...(await loadCardsByKey(db, userId, keys)).values()].filter((row) => row.suspended_at !== null);
  if (rows.length === 0) return resting;
  const known = new Set(await wordsSaid(db, userId, VOCAB_STATE.KNOWN));
  const ignored = new Set(await wordsSaid(db, userId, VOCAB_STATE.IGNORED));
  for (const row of rows) {
    const why = known.has(row.word_id) ? 'known' : ignored.has(row.word_id) ? 'ignored' : 'paused';
    resting[why].push(keyOfRow(row));
  }
  return resting;
}

/** What the reader said of a word that gives way to what they do with its card: that they know it or do not want it, when
 * it comes back to their reviews, and that they study it, when it leaves them. */
const GIVES_WAY: Partial<Record<CardAction, readonly VocabStateCode[]>> = {
  resume: [VOCAB_STATE.KNOWN, VOCAB_STATE.IGNORED],
  restore: [VOCAB_STATE.KNOWN, VOCAB_STATE.IGNORED],
  remove: [VOCAB_STATE.LEARNING, VOCAB_STATE.NEW],
};

/** Applies an action to cards. Returns how many there were, for a restart the ids that undo it, and which were
 * resting before. With `existing` they are the cards of a list, each by itself; otherwise a word stops and comes back
 * with its card by ear. */
export async function actOnCards(
  dataSource: DataSource,
  userId: number,
  action: CardAction,
  keys: readonly string[],
  which: Which = {},
): Promise<{ cards: number; undo: string[] } & RestingCards> {
  const resting = await restingCards(dataSource, userId, keys);
  if (action === 'known' || action === 'ignore' || action === 'unmark') {
    const wordIds = wordIdsOf(keys);
    if (wordIds.length === 0) return { cards: 0, undo: [], ...resting };
    const mark = { known: VOCAB_STATE.KNOWN, ignore: VOCAB_STATE.IGNORED, unmark: null }[action];
    // The mark itself pauses the cards.
    await setManualMarksBulk(dataSource, userId, wordIds, mark);
    return { cards: wordIds.length, undo: [], ...resting };
  }
  const marks = GIVES_WAY[action];
  if (marks) await takeBackMarks(dataSource, userId, wordIdsOf(keys).flatMap(countedAs), marks);
  return changeStudy(dataSource, userId, async (db) => {
    const rows = await existingCards(db, userId, keys, which);
    if (rows.length === 0) return { cards: 0, undo: [], ...resting };
    if (action === 'restart') return { cards: rows.length, undo: await restartCards(db, userId, rows), ...resting };
    if (action === 'later') {
      await putOffCards(db, userId, rows);
    } else if (action === 'today') {
      await rebuildCards(db, userId, rows, await loadRules(db, userId));
    } else {
      const ids = rows.map((row) => row.id);
      if (!which.existing) await changeByEar(db, userId, action, ids);
      await db.query(`UPDATE "StudyCard" c SET ${ACTION_SQL[action]} WHERE user_id = $1 AND id = ANY($2::bigint[])`, [
        userId,
        ids,
      ]);
    }
    return { cards: rows.length, undo: [], ...resting };
  });
}

/** Puts cards in another deck, where they go on with their dates. The two cards of a word go together. Returns how many
 * went, and where they were. */
export async function changeDeck(
  dataSource: DataSource,
  userId: number,
  keys: readonly string[],
  deckId: number,
): Promise<{ cards: number; before: Array<{ deck: number; keys: string[] }> }> {
  return changeStudy(dataSource, userId, async (db) => {
    await assertDeck(db, userId, deckId);
    const words = [...(await loadCardsByKey(db, userId, keys)).values()];
    const [rows]: [Array<Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'> & { deck: number | null }>] =
      await db.query(
        `UPDATE "StudyCard" c SET deck_id = $4
           FROM "StudyCard" was JOIN unnest($2::int[], $3::text[]) AS w(word_id, reading) USING (word_id, reading)
          WHERE was.user_id = $1 AND c.id = was.id AND was.deck_id IS DISTINCT FROM $4
          RETURNING c.word_id, c.reading, c.kind, was.deck_id AS deck`,
        [userId, words.map((row) => row.word_id), words.map((row) => row.reading), deckId],
      );
    const before = new Map<number, string[]>();
    for (const row of rows) {
      if (row.deck !== null) before.set(row.deck, [...(before.get(row.deck) ?? []), keyOfRow(row)]);
    }
    return { cards: rows.length, before: [...before].map(([deck, moved]) => ({ deck, keys: moved })) };
  });
}

/**
 * Puts a card with its history under another word, for one that was saved or imported as the wrong word, and the other
 * card of that word with it. Their scenes say the old one, so they start without them; the one it brought from another
 * app was about the right one all along. Returns its new key.
 */
export async function moveCard(
  dataSource: DataSource,
  userId: number,
  key: string,
  word: { wordId: number; reading: string | null },
): Promise<string> {
  return changeStudy(dataSource, userId, async (db) => {
    const row = (await loadCardsByKey(db, userId, [key])).get(key);
    const [reading] = await resolveReadings(db, [word]);
    if (!row || row.kind >= 2 || !reading) throw new NotFoundError('Card or word not found');
    const moved = studyCardKey(word.wordId, reading, parseStudyCardKey(key)?.kind);
    if (moved === key) return key;
    const both = KINDS.filter((kind) => kind === 'reading' || kind === 'listening').map((kind) =>
      studyCardKey(row.word_id, row.reading, kind),
    );
    const rows = [...(await loadCardsByKey(db, userId, both)).values()];
    const taken = rows.map((one) => keyOfRow({ ...one, word_id: word.wordId, reading }));
    if ((await loadCardsByKey(db, userId, taken)).size > 0) {
      throw new DuplicateKeyError('That word already has a card');
    }
    const ids = rows.map((one) => one.id);
    await db.query(
      `UPDATE "StudyCard" SET word_id = $3, reading = $4, segment_id = NULL, pinned = false
        WHERE user_id = $1 AND id = ANY($2::bigint[])`,
      [userId, ids, word.wordId, reading],
    );
    await db.query(`UPDATE "StudyReview" SET segment_id = NULL WHERE card_id = ANY($1::bigint[])`, [ids]);
    return moved;
  });
}

export interface CardEdit {
  meaning?: string | null;
  note?: string | null;
  /** Internal id of the scene to keep, with `pinned`. */
  segmentId?: number | null;
  pinned?: boolean;
  /** Whether it shows what it brought from another app, in place of our scenes. */
  own?: boolean;
}

/** Changes what one card shows. Returns false when there is no such card or word. A card the reader has written on is
 * theirs, so taking back the import that brought it leaves it. */
export async function editCard(
  dataSource: DataSource,
  userId: number,
  key: string,
  edit: CardEdit,
  which: Which = {},
): Promise<boolean> {
  return changeStudy(dataSource, userId, async (db) => {
    const [row] = await existingCards(db, userId, [key], which);
    if (!row) return false;
    await db.query(
      `UPDATE "StudyCard" SET meaning = $3, note = $4, segment_id = $5, pinned = $6, batch_id = NULL
        WHERE user_id = $1 AND id = $2`,
      [
        userId,
        row.id,
        edit.meaning === undefined ? row.meaning : edit.meaning,
        edit.note === undefined ? row.note : edit.note,
        edit.segmentId === undefined ? row.segment_id : edit.segmentId,
        edit.own ? false : (edit.pinned ?? row.pinned),
      ],
    );
    if (edit.own !== undefined || edit.pinned) {
      await db.query('UPDATE "StudyOwnScene" SET shown = $2 WHERE card_id = $1', [row.id, edit.own ?? false]);
    }
    return true;
  });
}
