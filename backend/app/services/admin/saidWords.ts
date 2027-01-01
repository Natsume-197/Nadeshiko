import { type DataSource, In } from 'typeorm';
import type {
  SaidWordChange,
  SaidWordChoice,
  SaidWordsOfTitle,
  SaidWordVersion,
} from '@brigadasos/nadeshiko-shared/saidWords';
import { InvalidRequestError } from '@app/errors';
import { Segment } from '@app/models';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { BY_HAND } from '@app/services/search/segmentDocument/saidWords';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { forgetShowWords } from '@app/services/study/sources';
import { requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';
import { countChanges, SURE } from './modelTitles';

/** What our model changed in the words of a title (`SegmentSaidWord`), what it doubts and what another version of it says
 * (`SegmentWordAnswer`), for an admin to look through and put right. */

const INDEX_BATCH = 500;

type Said = Pick<SaidWordChange, 'surface' | 'sentences'> & { before: number | null };

interface ChangeRow extends Said {
  isDoubt: boolean;
  now: number | null;
  isName: boolean;
  byHand: boolean;
}

interface DifferenceRow extends Said {
  used: number | null;
  usedIsName: boolean;
  other: number | null;
  otherIsName: boolean;
  otherIsDoubt: boolean;
}

/** The same change in several sentences is one. The ones in more sentences come first, and then the surest. A doubt is what the
 * version in use was not sure of and no admin has decided. */
export async function listSaidWords(
  db: Pick<DataSource, 'query'>,
  mediaId: number,
  locale: 'en' | 'es',
): Promise<SaidWordsOfTitle> {
  const sentences = `json_agg(json_build_object('segmentId', s.id, 'publicId', s.public_id, 'start', w.start, 'ja', s.content,
                                       'translation', ${locale === 'es' ? 's.content_spanish' : 's.content_english'})
                     ORDER BY s.episode, s.position, w.start) AS sentences`;
  const [versions, rows]: [{ used: SaidWordVersion; other: SaidWordVersion | null }[], ChangeRow[]] = await Promise.all(
    [
      db.query(
        `SELECT t.version AS used, (SELECT r.version FROM "WordModelReading" r WHERE r.media_id = t.media_id AND r.version <> t.version
                                   ORDER BY substr(r.version, 2)::int DESC LIMIT 1) AS other
         FROM "WordModelTitle" t WHERE t.media_id = $1 AND t.version IS NOT NULL`,
        [mediaId],
      ),
      db.query(
        `SELECT w.is_doubt AS "isDoubt", w.surface, w.before_id AS before, w.word_id AS now, w.is_name AS "isName",
              w.source = $2 AS "byHand", ${sentences}
         FROM (SELECT false AS is_doubt, segment_id, start, surface, before_id, word_id, is_name, sure, source FROM "SegmentSaidWord"
               UNION ALL
               SELECT true, a.segment_id, a.start, a.surface, a.before_id, a.word_id, a.is_name, a.sure, a.version
                 FROM "SegmentWordAnswer" a
                WHERE a.sure < $3::real AND a.version = (SELECT version FROM "WordModelTitle" WHERE media_id = $1)
                  AND NOT EXISTS (SELECT FROM "SegmentSaidWord" h
                                   WHERE h.segment_id = a.segment_id AND h.start = a.start AND h.source = $2)) w
         JOIN "Segment" s ON s.id = w.segment_id
        WHERE s.media_id = $1 AND s.status = 'ACTIVE'
        GROUP BY 1, 2, 3, 4, 5, 6
        ORDER BY count(*) DESC, max(w.sure) DESC NULLS LAST, w.surface, 4`,
        [mediaId, BY_HAND, SURE],
      ),
    ],
  );
  const { used, other } = versions[0] ?? { used: null, other: null };
  // Where one of them is sure. What the one in use doubts is told with its doubts, and what an admin decided is settled.
  const differences: DifferenceRow[] = other
    ? await db.query(
        `WITH said AS (SELECT a.* FROM "SegmentWordAnswer" a JOIN "Segment" s ON s.id = a.segment_id WHERE s.media_id = $1),
              w AS (
           SELECT segment_id, start, coalesce(u.surface, o.surface) AS surface, coalesce(u.before_id, o.before_id) AS before_id,
                  CASE WHEN u.version IS NULL THEN o.before_id ELSE u.word_id END AS used_id, coalesce(u.is_name, false) AS used_name,
                  CASE WHEN o.version IS NULL THEN u.before_id ELSE o.word_id END AS other_id, coalesce(o.is_name, false) AS other_name,
                  coalesce(o.sure < $4::real, false) AS other_doubts
             FROM (SELECT * FROM said WHERE version = $2) u
             FULL JOIN (SELECT * FROM said WHERE version = $3) o USING (segment_id, start)
            WHERE coalesce(u.sure, o.sure) >= $4::real)
         SELECT w.surface, w.before_id AS before, w.used_id AS used, w.used_name AS "usedIsName", w.other_id AS other,
                w.other_name AS "otherIsName", bool_and(w.other_doubts) AS "otherIsDoubt", ${sentences}
           FROM w JOIN "Segment" s ON s.id = w.segment_id
          WHERE s.status = 'ACTIVE' AND (w.used_id, w.used_name) IS DISTINCT FROM (w.other_id, w.other_name)
            AND NOT EXISTS (SELECT FROM "SegmentSaidWord" h
                             WHERE h.segment_id = w.segment_id AND h.start = w.start AND h.source = $5)
          GROUP BY 1, 2, 3, 4, 5, 6
          ORDER BY count(*) DESC, w.surface, 3, 5`,
        [mediaId, used, other, SURE, BY_HAND],
      )
    : [];
  const ids = [
    ...rows.flatMap((row) => [row.before, row.now]),
    ...differences.flatMap((row) => [row.before, row.used, row.other]),
  ].filter((id) => id !== null);
  const words = new Map(
    (await wordSummaries(db, [...new Set(ids)], locale)).map(({ id, headword, reading, gloss }) => [
      id,
      { wordId: id, headword, reading, gloss: gloss ?? '' },
    ]),
  );
  const wordOf = (id: number | null) => words.get(id ?? 0) ?? null;
  const toChange = ({ isDoubt: _, before, now, ...row }: ChangeRow): SaidWordChange => ({
    ...row,
    before: wordOf(before),
    now: wordOf(now),
  });
  return {
    version: used,
    doubts: rows.filter((row) => row.isDoubt).map(toChange),
    changes: rows.filter((row) => !row.isDoubt).map(toChange),
    comparison:
      used && other
        ? {
            other,
            differences: differences.map((row) => ({
              surface: row.surface,
              before: wordOf(row.before),
              says: [
                { version: used, word: wordOf(row.used), isName: row.usedIsName, isDoubt: false },
                { version: other, word: wordOf(row.other), isName: row.otherIsName, isDoubt: row.otherIsDoubt },
              ],
              sentences: row.sentences,
            })),
          }
        : null,
  };
}

/** A place of a sentence where a version of the model says another word. */
export interface SaidPlace {
  segmentId: number;
  start: number;
}

/** Keeps in those places the word that an admin chose, which no model changes again, and indexes their sentences. Each one is
 * kept too as a lesson, with the sentence and what every version said of it. */
export async function chooseSaidWord(
  db: DataSource,
  userId: number,
  mediaId: number,
  places: readonly SaidPlace[],
  choice: SaidWordChoice,
): Promise<void> {
  const wordId = typeof choice === 'number' ? choice : null;
  if (wordId !== null) {
    const [word] = await db.query(`SELECT 1 FROM dict.word WHERE id = $1 AND active AND source = 'jmdict'`, [wordId]);
    if (!word) throw new InvalidRequestError('There is no such word');
  } else if (choice !== 'before') {
    const [read] = await db.query('SELECT 1 FROM "WordModelReading" WHERE media_id = $1 AND version = $2', [
      mediaId,
      choice,
    ]);
    if (!read) throw new InvalidRequestError('That version has not read the title');
  }
  // What a version does not say anything of, it leaves as it is.
  const kept: Array<{ id: number }> = await db.query(
    `WITH chosen AS (
       SELECT DISTINCT ON (p.segment_id, p.start) p.segment_id, p.start, p.surface, p.before_id,
              CASE WHEN $5::int IS NOT NULL THEN $5::int WHEN a.version IS NULL THEN p.before_id ELSE a.word_id END AS word_id,
              coalesce(a.is_name, false) AS is_name, s.content, s.content_english
         FROM (SELECT segment_id, start, surface, before_id, 0 AS n FROM "SegmentSaidWord"
               UNION ALL
               SELECT segment_id, start, surface, before_id, 1 FROM "SegmentWordAnswer") p
         JOIN unnest($2::int[], $3::int[]) AS t(segment_id, start) USING (segment_id, start)
         JOIN "Segment" s ON s.id = p.segment_id AND s.media_id = $1
         LEFT JOIN "SegmentWordAnswer" a ON a.segment_id = p.segment_id AND a.start = p.start AND a.version = $4
        WHERE $5::int IS NOT NULL OR a.version IS NOT NULL OR p.before_id IS NOT NULL
        ORDER BY p.segment_id, p.start, p.n),
          lesson AS (
       INSERT INTO "SegmentWordDecision"
              (user_id, media_id, segment_id, sentence, translation, start, surface, before_id, word_id, is_name, answers)
       SELECT $6, $1, c.segment_id, c.content, c.content_english, c.start, c.surface, c.before_id, c.word_id, c.is_name,
              (SELECT coalesce(jsonb_object_agg(r.version, CASE WHEN a.version IS NOT NULL THEN
                        jsonb_build_object('wordId', a.word_id, 'isName', a.is_name, 'sure', a.sure) END), '{}')
                 FROM "WordModelReading" r
                 LEFT JOIN "SegmentWordAnswer" a ON a.version = r.version AND a.segment_id = c.segment_id AND a.start = c.start
                WHERE r.media_id = $1)
         FROM chosen c ORDER BY c.segment_id, c.start)
     INSERT INTO "SegmentSaidWord" (segment_id, start, surface, word_id, is_name, before_id, sure, source)
     SELECT segment_id, start, surface, word_id, is_name, before_id, NULL, $7 FROM chosen
     ON CONFLICT (segment_id, start) DO UPDATE
       SET word_id = EXCLUDED.word_id, is_name = EXCLUDED.is_name, sure = NULL, source = EXCLUDED.source
     RETURNING segment_id AS id`,
    [
      mediaId,
      places.map((place) => place.segmentId),
      places.map((place) => place.start),
      wordId === null ? choice : null,
      wordId,
      userId,
      BY_HAND,
    ],
  );
  await countChanges(db, mediaId);
  const ids = [...new Set(kept.map(({ id }) => id))];
  for (let start = 0; start < ids.length; start += INDEX_BATCH) {
    const segments = await Segment.find({ where: { id: In(ids.slice(start, start + INDEX_BATCH)) } });
    const { failed } = await SegmentIndexer.bulkIndex(segments);
    if (failed > 0) throw new Error(`${failed} sentence(s) could not be sent to search`);
  }
  forgetShowWords(mediaId);
  await requestEpisodeFiguresRefresh('reindex', [mediaId]);
}
