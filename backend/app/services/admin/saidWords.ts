import { In, type DataSource } from 'typeorm';
import type { SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';
import { InvalidRequestError } from '@app/errors';
import { Segment } from '@app/models';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { BY_HAND } from '@app/services/search/segmentDocument/saidWords';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { forgetShowWords } from '@app/services/study/sources';

/** What our model changed in the words of a title (`SegmentSaidWord`), for an admin to look through and put right. */

/** From here on the model does not doubt. */
const SURE = 0.997;
const INDEX_BATCH = 500;

interface ChangeRow {
  surface: string;
  before: number | null;
  now: number | null;
  isName: boolean;
  byHand: boolean;
  sure: number | null;
  sentences: SaidWordChange['sentences'];
}

/** The same change in several sentences is one. The doubtful ones come first, and then the ones in more sentences. */
export async function listSaidWords(db: DataSource, mediaId: number, locale: 'en' | 'es'): Promise<SaidWordChange[]> {
  const rows: ChangeRow[] = await db.query(
    `SELECT w.surface, w.before_id AS before, w.word_id AS now, w.is_name AS "isName", w.source = $2 AS "byHand",
            min(w.sure) AS sure,
            json_agg(json_build_object('segmentId', s.id, 'publicId', s.public_id, 'start', w.start, 'ja', s.content,
                                       'translation', ${locale === 'es' ? 's.content_spanish' : 's.content_english'})
                     ORDER BY s.episode, s.position, w.start) AS sentences
       FROM "SegmentSaidWord" w
       JOIN "Segment" s ON s.id = w.segment_id
      WHERE s.media_id = $1 AND s.status = 'ACTIVE'
      GROUP BY 1, 2, 3, 4, 5`,
    [mediaId, BY_HAND],
  );
  const ids = rows.flatMap(({ before, now }) => [before ?? [], now ?? []].flat());
  const words = new Map(
    (await wordSummaries(db, ids, locale)).map(({ id, headword, reading, gloss }) => [
      id,
      { wordId: id, headword, reading, gloss: gloss ?? '' },
    ]),
  );
  const isDoubtful = ({ byHand, sure }: ChangeRow) => !byHand && sure !== null && sure < SURE;
  return rows
    .sort(
      (a, b) =>
        Number(isDoubtful(b)) - Number(isDoubtful(a)) ||
        b.sentences.length - a.sentences.length ||
        a.surface.localeCompare(b.surface, 'ja'),
    )
    .map((row) => ({
      surface: row.surface,
      before: words.get(row.before ?? 0) ?? null,
      now: words.get(row.now ?? 0) ?? null,
      isName: row.isName,
      byHand: row.byHand,
      isDoubtful: isDoubtful(row),
      sentences: row.sentences,
    }));
}

/** A place of a sentence where the model changed the word. */
export interface SaidPlace {
  segmentId: number;
  start: number;
}

/** Puts a word chosen by hand in those places, or the one from before the model, and indexes their sentences again. */
export async function chooseSaidWord(
  db: DataSource,
  mediaId: number,
  places: readonly SaidPlace[],
  to: 'before' | number,
): Promise<void> {
  if (typeof to === 'number') {
    const [word] = await db.query(`SELECT 1 FROM dict.word WHERE id = $1 AND active AND source = 'jmdict'`, [to]);
    if (!word) throw new InvalidRequestError('There is no such word');
  }
  const [changed]: [Array<{ id: number }>] = await db.query(
    `UPDATE "SegmentSaidWord" w
        SET word_id = CASE WHEN $4::int IS NULL THEN w.before_id ELSE $4::int END, is_name = false, sure = NULL, source = $5
       FROM unnest($2::int[], $3::int[]) AS t(segment_id, start), "Segment" s
      WHERE w.segment_id = t.segment_id AND w.start = t.start AND s.id = w.segment_id AND s.media_id = $1
        AND ($4::int IS NOT NULL OR w.before_id IS NOT NULL)
      RETURNING w.segment_id AS id`,
    [
      mediaId,
      places.map((place) => place.segmentId),
      places.map((place) => place.start),
      to === 'before' ? null : to,
      BY_HAND,
    ],
  );
  const ids = [...new Set(changed.map(({ id }) => id))];
  for (let start = 0; start < ids.length; start += INDEX_BATCH) {
    const segments = await Segment.find({ where: { id: In(ids.slice(start, start + INDEX_BATCH)) } });
    const { failed } = await SegmentIndexer.bulkIndex(segments);
    if (failed > 0) throw new Error(`${failed} sentence(s) could not be sent to search`);
  }
  forgetShowWords(mediaId);
}
