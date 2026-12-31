import { createHash } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import type { ModelImpact, ModelReport } from '@brigadasos/nadeshiko-shared/saidWords';
import { BY_HAND, type FoundSaidWord, replaceSaidWords } from '@app/services/search/segmentDocument/saidWords';
import { wordSummaries } from '@app/services/dictionary/vocabulary';

type Prior = FoundSaidWord & { source: string };
type Sentence = { id: number; media: number; tokens: { s: string; b: number }[] };
const key = (w: FoundSaidWord) => w.segmentId + '-' + w.start;
const positive = (id: number) => Number.isSafeInteger(id) && id > 0;
export function impact(mediaIds: number[], sentences: Sentence[], prior: Prior[], words: FoundSaidWord[]) {
  const titles = new Map<number, ModelImpact>(
    mediaIds.map((mediaId) => [mediaId, { mediaId, previous: [], manual: 0, changes: [] }]),
  );
  const segments = new Map(sentences.map((s) => [s.id, s]));
  const old = new Map(prior.map((w) => [key(w), w]));
  const next = new Map<string, FoundSaidWord>();
  for (const w of words) {
    const s = segments.get(w.segmentId);
    if (
      !s ||
      !titles.has(s.media) ||
      !Number.isInteger(w.start) ||
      w.start < 0 ||
      w.start > 32767 ||
      !w.surface ||
      !s.tokens?.some((t) => t.b === w.start && t.s === w.surface) ||
      !positive(w.beforeId ?? 0) ||
      (w.wordId !== null && !positive(w.wordId)) ||
      (w.isName !== undefined && typeof w.isName !== 'boolean') ||
      (w.isName && w.wordId !== null) ||
      typeof w.sure !== 'number' ||
      !Number.isFinite(w.sure) ||
      w.sure < 0 ||
      w.sure > 1 ||
      next.has(key(w))
    )
      throw new Error('Invalid, duplicate or outdated prediction at ' + key(w));
    next.set(key(w), w);
  }
  for (const place of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(place),
      b = next.get(place);
    const w = b ?? a;
    if (!w) continue;
    const s = segments.get(w.segmentId);
    const title = s && titles.get(s.media);
    if (!title) throw new Error('Missing title');
    if (a?.source === BY_HAND) {
      title.manual++;
      continue;
    }
    if (a && !title.previous.includes(a.source)) title.previous.push(a.source);
    if (
      a &&
      (!s.tokens?.some((t) => t.b === a.start && t.s === a.surface) || !a.beforeId || (b && a.beforeId !== b.beforeId))
    )
      throw new Error('Reparse or refresh predictions at ' + place);
    const before = a ? a.wordId : (w.beforeId ?? null),
      after = b ? b.wordId : (w.beforeId ?? null);
    if (before === after && !!a?.isName === !!b?.isName) continue;
    title.changes.push({
      segmentId: w.segmentId,
      start: w.start,
      surface: w.surface,
      before,
      after,
      reviewed: 0,
      saved: 0,
      personal: 0,
      cards: [],
    });
  }
  return [...titles.values()];
}

// Only read cards. A single review, even after a reset, is enough to flag a card for inspection.
async function countCards(db: EntityManager, report: ModelImpact[]) {
  const changes = report.flatMap((t) => t.changes.filter((c) => c.before !== null));
  if (!changes.length) return;
  const rows: {
    n: number;
    reviewed: number;
    saved: number;
    personal: number;
    cards: ModelImpact['changes'][number]['cards'];
  }[] = await db.query(
    `
 WITH affected AS (
 SELECT x.n,c.id,c.kind,c.reading, c.reps>0 OR c.last_review_at IS NOT NULL OR EXISTS
 (SELECT FROM "StudyReview" r WHERE r.card_id=c.id) AS seen,
 c.pinned OR c.note IS NOT NULL OR c.meaning IS NOT NULL OR c.source_id IS NULL OR EXISTS (SELECT FROM "StudyOwnScene" o WHERE o.card_id=c.id) AS personal
 FROM unnest($1::int[],$2::int[]) WITH ORDINALITY x(segment_id,word_id,n)
 JOIN "Segment" g ON g.id=x.segment_id
 JOIN "StudyCard" c ON c.word_id=x.word_id AND c.removed_at IS NULL
 LEFT JOIN "StudySource" s ON s.id=c.source_id
 WHERE c.segment_id=g.id OR (s.media_id=g.media_id AND (s.episode IS NULL OR s.episode=g.episode))
 OR EXISTS (SELECT FROM "StudyReview" r WHERE r.card_id=c.id AND r.segment_id=g.id))
 SELECT n::int, count(*) FILTER(WHERE seen)::int reviewed,count(*) FILTER(WHERE NOT seen)::int saved,
 count(*) FILTER(WHERE personal)::int personal,
 json_agg(json_build_object('id',id::text,'reading',reading,'kind',kind,'reviewed',seen,'personal',personal) ORDER BY id) cards
 FROM affected GROUP BY n`,
    [changes.map((c) => c.segmentId), changes.map((c) => c.before)],
  );
  for (const { n, ...counts } of rows) {
    const c = changes[n - 1];
    if (c) Object.assign(c, counts);
  }
}

export async function prepareRelease(
  db: DataSource | EntityManager,
  mediaIds: number[],
  version: string,
  words: FoundSaidWord[],
  apply?: number,
) {
  if (
    !/^v[1-9]\d{0,7}$/.test(version) ||
    !mediaIds.length ||
    !mediaIds.every(positive) ||
    new Set(mediaIds).size !== mediaIds.length
  )
    throw new Error('Expected version v1, v2, … and distinct title IDs');
  if (version === 'v1' && words.some((w) => (w.sure ?? 0) < 0.997)) throw new Error('V1 requires confidence >= 0.997');
  return db.transaction('REPEATABLE READ', async (manager) => {
    await manager.query('LOCK TABLE "WordModelRelease" IN SHARE ROW EXCLUSIVE MODE');
    if (apply) await manager.query('LOCK TABLE "SegmentSaidWord" IN SHARE ROW EXCLUSIVE MODE');
    const [pending] = await manager.query(
      'SELECT id FROM "WordModelRelease" WHERE applied_at IS NOT NULL AND indexed_at IS NULL AND media_ids && $1::int[]',
      [mediaIds],
    );
    if (pending) throw new Error('Finish indexing release ' + pending.id);
    const prior: Prior[] = await manager.query(
      `SELECT w.segment_id AS "segmentId",w.start,w.surface,w.word_id AS "wordId",
    w.before_id AS "beforeId",w.is_name AS "isName",w.source FROM "SegmentSaidWord" w JOIN "Segment" s ON s.id=w.segment_id
    WHERE s.media_id=ANY($1::int[]) ORDER BY w.segment_id,w.start`,
      [mediaIds],
    );
    const ids = [...new Set([...prior, ...words].map((w) => w.segmentId))];
    const sentences: Sentence[] = await manager.query(
      'SELECT id,media_id AS media,tokens FROM "Segment" WHERE id=ANY($1::int[]) AND media_id=ANY($2::int[]) ORDER BY id',
      [ids, mediaIds],
    );
    const report = impact(mediaIds, sentences, prior, words);
    const dictionary = [...new Set(words.flatMap((w) => (w.wordId ? [w.wordId] : [])))];
    const [valid] = await manager.query(
      `SELECT count(*)::int n FROM dict.word WHERE active AND source='jmdict' AND id=ANY($1::int[])`,
      [dictionary],
    );
    if (valid.n !== dictionary.length) throw new Error('Unknown dictionary entry');
    if (words.length && !mediaIds.every((id) => sentences.some((s) => s.media === id)))
      throw new Error('Title has no predictions to compare');
    await countCards(manager, report);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([mediaIds, version, prior, words, report]))
      .digest('hex');
    if (apply === undefined) {
      const [row] = await manager.query(
        `INSERT INTO "WordModelRelease"(version,media_ids,fingerprint,report) VALUES($1,$2,$3,$4) RETURNING id`,
        [version, mediaIds, fingerprint, JSON.stringify(report)],
      );
      return { id: row.id as number, report };
    }
    const [preview] = await manager.query(
      `SELECT id FROM "WordModelRelease" WHERE id=$1 AND fingerprint=$2 AND applied_at IS NULL AND NOT EXISTS (SELECT FROM "WordModelRelease" newer WHERE newer.id>$1 AND newer.media_ids && $3::int[])`,
      [apply, fingerprint, mediaIds],
    );
    if (!preview) throw new Error('Preview missing or changed. Preview again before applying.');
    const touched = await replaceSaidWords(manager, mediaIds, version, words);
    await manager.query('UPDATE "WordModelRelease" SET applied_at=clock_timestamp(), segments=$2 WHERE id=$1', [
      apply,
      touched,
    ]);
    return { id: apply, report };
  });
}

export async function modelReport(db: DataSource, mediaId: number, locale: 'en' | 'es'): Promise<ModelReport | null> {
  const [row] = await db.query(
    `SELECT r.id,r.version,CASE WHEN r.indexed_at IS NOT NULL THEN 'active' WHEN r.applied_at IS NOT NULL THEN 'indexing' ELSE 'preview' END AS status, t AS detail
 FROM (SELECT * FROM "WordModelRelease" WHERE $1=ANY(media_ids) ORDER BY id DESC LIMIT 1) r,
 jsonb_array_elements(r.report) t WHERE (t->>'mediaId')::int=$1`,
    [mediaId],
  );
  if (!row) return null;
  const detail: ModelImpact = row.detail;
  const ids = [
    ...new Set(detail.changes.flatMap((c) => [c.before, c.after].filter((id): id is number => id !== null))),
  ];
  const labels = Object.fromEntries(
    (await wordSummaries(db, ids, locale)).map((w) => [w.id, w.headword + ' · ' + (w.gloss ?? '')]),
  );
  return { ...detail, id: row.id, version: row.version, status: row.status, labels };
}
