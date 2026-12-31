/**
 * The words that a sentence was found to say, over what the spelling of each one suggests (`SegmentSaidWord`). A model of
 * ours that reads the whole sentence and its translation finds them outside of the site; here they are only kept and
 * put on the tokens when a sentence is indexed, so everything that asks for the word of a token gets the same one.
 */

import type { DataSource } from 'typeorm';
import type { SlimToken } from '@app/models/Segment';

export interface SaidWord {
  start: number;
  surface: string;
  /** Null for a name, or when no word is said there. */
  wordId: number | null;
}

/** One as the model gives it. */
export interface FoundSaidWord extends SaidWord {
  segmentId: number;
  /** Says of one without a word that a name is said there. */
  isName?: boolean;
  /** The word that the spelling gave. */
  beforeId?: number | null;
  /** How certain the model was, 0 to 1. */
  sure?: number | null;
}

/** The source of the ones that somebody chose. They win over what any model finds. */
export const BY_HAND = 'hand';

const ROWS_AT_ONCE = 5_000;

export async function loadSaidWords(
  db: Pick<DataSource, 'query'>,
  segmentIds: readonly number[],
): Promise<Map<number, SaidWord[]>> {
  const bySegment = new Map<number, SaidWord[]>();
  if (segmentIds.length === 0) return bySegment;
  const rows: Array<SaidWord & { segmentId: number }> = await db.query(
    `SELECT segment_id AS "segmentId", start, surface, word_id AS "wordId"
       FROM "SegmentSaidWord" WHERE segment_id = ANY($1::int[])`,
    [segmentIds],
  );
  for (const { segmentId, ...word } of rows) {
    const words = bySegment.get(segmentId);
    if (words) words.push(word);
    else bySegment.set(segmentId, [word]);
  }
  return bySegment;
}

/** The tokens with the word found at each place. One that the parser now cuts in another way keeps its own. */
export function withSaidWords(tokens: readonly SlimToken[], words: readonly SaidWord[] | undefined): SlimToken[] {
  if (!words?.length) return [...tokens];
  const at = new Map(words.map((word) => [word.start, word]));
  return tokens.map((token) => {
    const word = at.get(token.b);
    return word?.surface === token.s ? { ...token, w: word.wordId ?? 0 } : token;
  });
}

/** Replaces the words that a model found in some titles; the ones chosen by hand stay. Returns the sentences to index again:
 * the ones that had any or have now. */
export function replaceSaidWords(
  db: Pick<DataSource, 'transaction'>,
  mediaIds: readonly number[],
  source: string,
  words: readonly FoundSaidWord[],
): Promise<number[]> {
  if (source === BY_HAND) throw new Error(`"${BY_HAND}" is not the name of a model`);
  return db.transaction(async (manager) => {
    const had: Array<{ id: number }> = await manager.query(
      `SELECT DISTINCT w.segment_id AS id FROM "SegmentSaidWord" w JOIN "Segment" s ON s.id = w.segment_id
        WHERE s.media_id = ANY($1::int[]) AND w.source <> $2`,
      [mediaIds, BY_HAND],
    );
    await manager.query(`DELETE FROM "SegmentSaidWord" WHERE segment_id = ANY($1::int[]) AND source <> $2`, [
      had.map(({ id }) => id),
      BY_HAND,
    ]);
    const touched = new Set(had.map(({ id }) => id));
    for (let start = 0; start < words.length; start += ROWS_AT_ONCE) {
      const slice = words.slice(start, start + ROWS_AT_ONCE);
      const [{ count }]: [{ count: number }] = await manager.query(
        `SELECT count(*)::int AS count FROM unnest($1::int[]) AS t(id)
           JOIN "Segment" s ON s.id = t.id AND s.media_id = ANY($2::int[])`,
        [slice.map((word) => word.segmentId), mediaIds],
      );
      if (count !== slice.length) throw new Error('Some words are of sentences that those titles do not have');
      const added: Array<{ id: number }> = await manager.query(
        `INSERT INTO "SegmentSaidWord" (segment_id, start, surface, word_id, is_name, before_id, sure, source)
         SELECT t.*, $8
           FROM unnest($1::int[], $2::int[], $3::text[], $4::int[], $5::boolean[], $6::int[], $7::real[]) AS t
         ON CONFLICT (segment_id, start) DO NOTHING
         RETURNING segment_id AS id`,
        [
          slice.map((word) => word.segmentId),
          slice.map((word) => word.start),
          slice.map((word) => word.surface),
          slice.map((word) => word.wordId),
          slice.map((word) => word.isName ?? false),
          slice.map((word) => word.beforeId ?? null),
          slice.map((word) => word.sure ?? null),
          source,
        ],
      );
      for (const { id } of added) touched.add(id);
    }
    return [...touched].sort((a, b) => a - b);
  });
}
