import type { DataSource } from 'typeorm';
import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { segmentParser } from '@app/services/parser';
import { isCountableToken, tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import type { Db } from './db';
import { spokenWord } from './spokenWords';

/**
 * Texts of a reader's own to study the words of: a subtitle, a chapter, a book. The device sends the sentences a stretch
 * at a time; what is kept is the words each one has, never the text.
 */

const MAX_TEXTS = 100;

/** Forgets the texts that no deck learns from after a day: their page was closed, or their deck went. */
export async function clearLeftTexts(db: Db): Promise<void> {
  await db.query(
    `DELETE FROM "StudyText" t WHERE created_at < now() - interval '1 day'
        AND NOT EXISTS (SELECT 1 FROM "StudySource" s WHERE s.text_id = t.id)`,
  );
}

/** A new text, still empty. */
export async function startText(db: DataSource, userId: number, name: string): Promise<number> {
  await clearLeftTexts(db);
  const rows: Array<{ id: number }> = await db.query(
    `INSERT INTO "StudyText" (user_id, name)
     SELECT $1, $2 WHERE (SELECT count(*) FROM "StudyText" WHERE user_id = $1) < $3 RETURNING id`,
    [userId, name, MAX_TEXTS],
  );
  if (!rows[0]) throw new InvalidRequestError(`At most ${MAX_TEXTS} texts`);
  return rows[0].id;
}

/** The words of each sentence, once each, by dictionary id. */
async function wordsOf(sentences: readonly string[]): Promise<number[][]> {
  const parsed = await segmentParser.parse([...sentences]);
  const ids = await attributeTokensOnDemand(parsed.flat());
  return parsed.map((tokens) => {
    const words = new Set<number>();
    for (const token of tokens) {
      const id = isCountableToken(token) ? ids.get(tokenAttributionCacheKey(token)) : null;
      if (id) words.add(spokenWord(id));
    }
    return [...words];
  });
}

/**
 * Adds the next sentences of a text and says how many it has. `from` is how many the device believes are there: a
 * stretch sent twice is stored once.
 */
export async function addToText(
  db: DataSource,
  userId: number,
  textId: number,
  from: number,
  sentences: readonly string[],
): Promise<number> {
  const find = `SELECT cardinality(ends) AS stored, EXISTS (SELECT 1 FROM "StudySource" s WHERE s.text_id = t.id) AS used
                  FROM "StudyText" t WHERE id = $1 AND user_id = $2`;
  const [text]: Array<{ stored: number; used: boolean }> = await db.query(find, [textId, userId]);
  if (!text) throw new NotFoundError('Text not found');
  if (text.stored === from + sentences.length) return text.stored;
  if (text.used || text.stored !== from || from + sentences.length > STUDY_TEXT_LIMITS.total) {
    throw new InvalidRequestError('These sentences do not follow the ones of this text');
  }
  const words = await wordsOf(sentences);
  const [rows]: [Array<{ stored: number }>, number] = await db.query(
    `UPDATE "StudyText" SET word_ids = word_ids || $3::int[],
            ends = ends || (SELECT COALESCE(array_agg(cardinality(word_ids) + e ORDER BY n), '{}')
                              FROM unnest($4::int[]) WITH ORDINALITY AS v(e, n))
      WHERE id = $1 AND user_id = $2 AND cardinality(ends) = $5
      RETURNING cardinality(ends) AS stored`,
    [textId, userId, words.flat(), endsOf(words), from],
  );
  if (rows[0]) return rows[0].stored;
  // The same stretch arrived twice at once, and the other one was first.
  const [now]: Array<{ stored: number }> = await db.query(find, [textId, userId]);
  if (now?.stored !== from + sentences.length) throw new InvalidRequestError('This text changed meanwhile');
  return now.stored;
}

function endsOf(sentences: readonly number[][]): number[] {
  let end = 0;
  return sentences.map((words) => {
    end += words.length;
    return end;
  });
}

/** The sentences of a text, each as its words. */
export async function textSentences(db: Db, textId: number): Promise<number[][]> {
  const [text]: Array<{ word_ids: number[]; ends: number[] }> = await db.query(
    `SELECT word_ids, ends FROM "StudyText" WHERE id = $1`,
    [textId],
  );
  return (text?.ends ?? []).map((end, i, ends) => text?.word_ids.slice(ends[i - 1] ?? 0, end) ?? []);
}
