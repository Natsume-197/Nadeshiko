import { promisify } from 'node:util';
import { zstdCompress, zstdDecompress } from 'node:zlib';
import type { DataSource } from 'typeorm';
import type { AnkiAnswer } from '@brigadasos/nadeshiko-shared/ankiCards';
import type {
  AnkiDeckLogMissing,
  AnkiDeckLogPart,
  AnkiDeckLogPlan,
  AnkiLogRow,
} from '@brigadasos/nadeshiko-shared/ankiDeck';
import { RATING_FAILED } from '@brigadasos/nadeshiko-shared/study';
import { DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import { InvalidRequestError } from '@app/errors';
import { changeStudy, type Db } from '@app/services/study/db';
import { deckBeingSent } from './deck';
import { clearedAt } from './history';

/**
 * Every answer that Anki has of a deck, for what the site shows of each card and of the last days. They are kept as they
 * come, in parts of thirty days: a million of them take 13 MB, and the old ones never change.
 */

export const PART_MS = 30 * DAY_MS;
/** Of a deck, from the newest on: more than anybody gives. */
const MOST_ANSWERS = 2_000_000;
/** Of a part once it is unpacked. The request that brings one is smaller. */
const MAX_PART_BYTES = 20_000_000;
/** Parts read at a time. */
const AT_ONCE = 4;
/** Answers looked up at a time, to see whether they are to be shown. */
const LOOKED_UP = 500;

/** With a deck as `d`: every answer that its Anki has of it is here, but for some of its last turn. */
export const IS_WHOLE = `(d.history IS NOT NULL AND
  (SELECT COALESCE(sum(answers), 0) FROM "AnkiLog" WHERE deck_id = d.id) >= 0.95 * least(
    ${MOST_ANSWERS}, (SELECT COALESCE(sum((day->>1)::int), 0) FROM jsonb_array_elements(d.history) AS day)))`;

const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

export interface LoggedAnswer extends AnkiAnswer {
  card: number;
}

/** By columns, and each moment as the time since the one before: like this they take the least. */
function pack(answers: readonly AnkiLogRow[]): Promise<Buffer> {
  const column = (which: number) => answers.map((answer) => answer[which]);
  const gaps = answers.map(([at], i) => at - (answers[i - 1]?.[0] ?? 0));
  // Of the factor, only whether there is one says something.
  const factors = answers.map((answer) => Number(answer[5] !== 0));
  return compress(JSON.stringify([gaps, ...[1, 2, 3, 4].map(column), factors, ...[6, 7].map(column)]));
}

/** All its answers from the oldest, or only the ones to a card. */
async function unpack(packed: Buffer, only?: number): Promise<LoggedAnswer[]> {
  const text = await decompress(packed, { maxOutputLength: MAX_PART_BYTES });
  const columns = JSON.parse(text.toString('utf8')) as number[][];
  const [gaps = [], cards = []] = columns;
  const answers: LoggedAnswer[] = [];
  let at = 0;
  for (const [i, gap] of gaps.entries()) {
    at += gap;
    const card = cards[i] ?? 0;
    if (only !== undefined && card !== only) continue;
    const value = (column: number) => columns[column]?.[i] ?? 0;
    answers.push({
      at,
      card,
      ease: value(2),
      interval: value(3),
      lastInterval: value(4),
      factor: value(5),
      ms: value(6),
      kind: value(7),
    });
  }
  return answers;
}

/** Which parts of its history are missing here. The ones that Anki does not have any more go, and so do the oldest of one
 * that is too long. */
export async function planLog(db: Db, userId: number, { deck, parts }: AnkiDeckLogPlan): Promise<AnkiDeckLogMissing> {
  await deckBeingSent(db, userId, deck);
  let room = MOST_ANSWERS;
  const kept = parts
    .toSorted(([a], [b]) => b - a)
    .filter(([, , answers]) => {
      room -= answers;
      return room >= 0;
    });
  await db.query(`DELETE FROM "AnkiLog" WHERE deck_id = $1 AND part <> ALL($2::int[])`, [
    deck,
    kept.map(([part]) => part),
  ]);
  const here: Array<{ part: number; mark: string }> = await db.query(
    `SELECT part, mark FROM "AnkiLog" WHERE deck_id = $1`,
    [deck],
  );
  const marks = new Map(here.map(({ part, mark }) => [part, mark]));
  return { parts: kept.flatMap(([part, mark]) => (marks.get(part) === mark ? [] : [part])) };
}

export async function saveLogPart(
  dataSource: DataSource,
  userId: number,
  { deck, part, mark, answers }: AnkiDeckLogPart,
): Promise<void> {
  const packed = await pack(answers);
  await changeStudy(dataSource, userId, async (db) => {
    await deckBeingSent(db, userId, deck);
    const saved: unknown[] = await db.query(
      `INSERT INTO "AnkiLog" (deck_id, part, mark, answers, packed)
       SELECT $1::int, $2::int, $3, $4::int, $5
        WHERE $4::int + (SELECT COALESCE(sum(answers), 0) FROM "AnkiLog" WHERE deck_id = $1::int AND part <> $2::int)
              <= ${MOST_ANSWERS}
       ON CONFLICT (deck_id, part) DO UPDATE
         SET mark = EXCLUDED.mark, answers = EXCLUDED.answers, packed = EXCLUDED.packed
       RETURNING part`,
      [deck, part, mark, answers.length, packed],
    );
    if (saved.length === 0) throw new InvalidRequestError('This history is too long');
  });
}

interface KeptPart {
  deck: number;
  part: number;
  packed: Buffer;
}

/** The parts of these decks, the ones of the same days together: from the oldest on or, with `last`, from the one that has
 * that moment back. */
async function* partsOf(db: Db, decks: readonly number[], last?: number): AsyncGenerator<KeptPart[]> {
  const rows: Array<{ part: number }> = await db.query(
    `SELECT DISTINCT part FROM "AnkiLog" WHERE deck_id = ANY($1::int[]) ORDER BY part`,
    [decks],
  );
  const parts = rows.map(({ part }) => part).filter((part) => last === undefined || part * PART_MS <= last);
  if (last !== undefined) parts.reverse();
  while (parts.length > 0) {
    const some = parts.splice(0, AT_ONCE);
    const kept: KeptPart[] = await db.query(
      `SELECT deck_id AS deck, part, packed FROM "AnkiLog" WHERE deck_id = ANY($1::int[]) AND part = ANY($2::int[])`,
      [decks, some],
    );
    for (const part of some) yield kept.filter((one) => one.part === part);
  }
}

/** All that there is of a card, from the oldest. */
export async function logOfCard(db: Db, deck: number, card: number): Promise<LoggedAnswer[]> {
  const answers: LoggedAnswer[] = [];
  for await (const parts of partsOf(db, [deck])) {
    for (const { packed } of parts) answers.push(...(await unpack(packed, card)));
  }
  return answers;
}

/** All that there is of a deck, part after part from the oldest. */
export async function* logOfDeck(db: Db, deck: number): AsyncGenerator<LoggedAnswer[]> {
  for await (const parts of partsOf(db, [deck])) {
    for (const { packed } of parts) yield await unpack(packed);
  }
}

/** The last answers of a deck, from the newest. */
export async function endOfLog(db: Db, deck: number, limit: number): Promise<LoggedAnswer[]> {
  const answers: LoggedAnswer[] = [];
  for await (const parts of partsOf(db, [deck], Number.POSITIVE_INFINITY)) {
    for (const { packed } of parts) {
      for (const answer of (await unpack(packed)).reverse()) if (answers.length < limit) answers.push(answer);
    }
    if (answers.length >= limit) break;
  }
  return answers;
}

/** An answer in Anki, with what the deck says of its card. */
export interface LatestAnswer {
  at: number;
  rating: number;
  deck: number;
  card: string;
  word: string;
  reading: string;
  wordId: number | null;
}

/** Which one of them it is. Two copies of an Anki can have answers of the same moment. */
export type LogPlace = Pick<LatestAnswer, 'at' | 'deck'>;

/** What to look for in the log: only what was failed, or only the answers to some cards, by `logCard`. */
export interface LogSearch {
  failed?: boolean;
  cards?: ReadonlySet<string> | null;
}
export const logCard = (deck: number, card: number | string): string => `${deck}:${card}`;

/** The answers in Anki to the cards that these decks have now, from the newest one before another. The ones that were given
 * here are left out: they are here already. */
export async function latestInAnki(
  db: Db,
  userId: number,
  decks: readonly number[],
  { before, limit, failed = false, cards = null }: { before: LogPlace; limit: number } & LogSearch,
): Promise<LatestAnswer[]> {
  const found: LatestAnswer[] = [];
  if (decks.length === 0 || cards?.size === 0) return found;
  const cleared = await clearedAt(db, decks);
  for await (const parts of partsOf(db, decks, before.at)) {
    const given: Array<LoggedAnswer & { deck: number }> = [];
    for (const { deck, packed } of parts) {
      for (const answer of await unpack(packed)) {
        if ((failed && answer.ease !== RATING_FAILED) || (cards && !cards.has(logCard(deck, answer.card)))) continue;
        const isOlder = answer.at < before.at || (answer.at === before.at && deck < before.deck);
        if (answer.ease > 0 && isOlder && answer.at > (cleared.get(deck) ?? 0)) given.push({ ...answer, deck });
      }
    }
    given.sort((a, b) => b.at - a.at || b.deck - a.deck);
    while (given.length > 0) {
      const some = given.splice(0, LOOKED_UP);
      const rows: Array<Omit<LatestAnswer, 'at' | 'rating'> & { n: number }> = await db.query(
        `SELECT g.n::int, e.deck_id AS deck, e.card_id AS card, e.word, e.reading, e.word_id AS "wordId"
           FROM unnest($2::int[], $3::bigint[], $4::bigint[]) WITH ORDINALITY AS g(deck_id, card_id, at, n)
           JOIN "AnkiEntry" e ON e.deck_id = g.deck_id AND e.card_id = g.card_id
          WHERE NOT EXISTS (SELECT 1 FROM "AnkiReview" r
                             WHERE r.user_id = $1 AND r.row_id = g.at AND r.undone_at IS NULL AND r.refused IS NULL)
          ORDER BY g.n`,
        [userId, some.map(({ deck }) => deck), some.map(({ card }) => card), some.map(({ at }) => at)],
      );
      for (const { n, ...row } of rows) {
        const answer = some[n - 1];
        if (answer) found.push({ ...row, at: answer.at, rating: Math.min(4, answer.ease) });
      }
      if (found.length >= limit) return found.slice(0, limit);
    }
  }
  return found;
}
