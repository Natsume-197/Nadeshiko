import { getMediaCoverUrl } from '@lib/utils/storage';
import { modelReport } from '@app/services/admin/modelRelease';
import type { Request, Response } from 'express';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';
import { MAX_SAID_PLACES, type ModelTitle } from '@brigadasos/nadeshiko-shared/saidWords';
import { isPublicId, localeOf, readId } from '@app/controllers/studyRequest';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { Media } from '@app/models';
import { chooseSaidWord, listSaidWords, type SaidPlace } from '@app/services/admin/saidWords';
import { AppDataSource } from '@config/database';

/** What our model changed in the words of a title, and what an admin chooses instead. */

export async function titleOf(raw: unknown): Promise<number> {
  const media = isPublicId(raw) ? await Media.findOne({ where: { publicId: raw }, select: { id: true } }) : null;
  if (!media) throw new NotFoundError('There is no such title');
  return media.id;
}

export async function getSaidWords(req: Request, res: Response): Promise<void> {
  const mediaId = await titleOf(req.query.media);
  const locale = localeOf(req.query.locale);
  const [changes, release] = await Promise.all([
    listSaidWords(AppDataSource, mediaId, locale),
    modelReport(AppDataSource, mediaId, locale),
  ]);
  res.json({ changes, release });
}

function readPlaces(raw: unknown): SaidPlace[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SAID_PLACES) {
    throw new InvalidRequestError(`Expected up to ${MAX_SAID_PLACES} places`);
  }
  return raw.map((one) => {
    const { segmentId, start } = recordOf(one);
    const id = readId(segmentId);
    if (id === null || !Number.isInteger(start) || Number(start) < 0 || Number(start) > 32_767) {
      throw new InvalidRequestError('A place is a sentence and where the word starts in it');
    }
    return { segmentId: id, start: Number(start) };
  });
}

export async function setSaidWord(req: Request, res: Response): Promise<void> {
  const body = recordOf(req.body);
  const to = body.to === 'before' ? 'before' : readId(body.to);
  if (to === null) throw new InvalidRequestError('Expected a word, or "before"');
  const places = readPlaces(body.places);
  const mediaId = await titleOf(body.media);
  await chooseSaidWord(AppDataSource, mediaId, places, to);
  res.json({ changes: await listSaidWords(AppDataSource, mediaId, localeOf(body.locale)) });
}

/** Model coverage across the catalog, independent of the admin's own decks. */
export async function getModelTitles(_req: Request, res: Response): Promise<void> {
  const rows: (ModelTitle & Pick<Media, 'storage' | 'storageBasePath'>)[] = await AppDataSource.query(`
    WITH releases AS (
      SELECT r.id, r.version, r.applied_at, r.indexed_at, (t->>'mediaId')::int AS media_id, t
      FROM "WordModelRelease" r CROSS JOIN LATERAL jsonb_array_elements(r.report) t
    ), latest AS (
      SELECT DISTINCT ON (media_id) * FROM releases ORDER BY media_id, id DESC
    ), published AS (
      SELECT DISTINCT ON (media_id) media_id, version FROM releases
      WHERE indexed_at IS NOT NULL ORDER BY media_id, indexed_at DESC
    ), counts AS (
      SELECT s.media_id, count(*)::int AS corrections
      FROM "SegmentSaidWord" w JOIN "Segment" s ON s.id=w.segment_id
      WHERE s.status='ACTIVE' AND w.source <> 'hand' GROUP BY s.media_id
    )
    SELECT m.storage,m.storage_base_path AS "storageBasePath",m.public_id AS "publicId", coalesce(nullif(m.english_name,''),m.romaji_name,m.japanese_name) AS title,
           m.japanese_name AS japanese, p.version,
           CASE WHEN l.indexed_at IS NULL THEN l.version END AS pending,
           l.applied_at IS NOT NULL AND l.indexed_at IS NULL AS indexing,
           coalesce(c.corrections,0) AS corrections,
           (SELECT count(*)::int FROM jsonb_array_elements(l.t->'changes') x WHERE (x->>'reviewed')::int > 0) AS review
      FROM "Media" m LEFT JOIN latest l ON l.media_id=m.id LEFT JOIN published p ON p.media_id=m.id
      LEFT JOIN counts c ON c.media_id=m.id
     WHERE l.id IS NOT NULL OR c.media_id IS NOT NULL OR EXISTS (SELECT FROM "Segment" s WHERE s.media_id=m.id AND s.status='ACTIVE' AND s.tokens IS NOT NULL)
     ORDER BY (l.id IS NOT NULL AND l.indexed_at IS NULL) DESC, review DESC, title, m.id`);
  const titles = rows.map(({ storage, storageBasePath, ...title }) => ({
    ...title,
    coverUrl: getMediaCoverUrl({ storage, storageBasePath }),
  }));
  res.json({ titles });
}
