import type { GetGrammarIndex, GetGrammarLesson, GetGrammarSearchable } from 'generated/routes/search';
import { In } from 'typeorm';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, NotFoundError } from '@app/errors';
import { Media } from '@app/models/Media';
import { Segment } from '@app/models/Segment';
import { grammarIndex, grammarLesson, searchableGrammarPoints } from '@app/services/grammar/store';
import type { Picked } from '@app/services/grammar/pickSentences';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { toMediaDTO } from './mappers/mediaMapper';
import { toSegmentDTO } from './mappers/segmentMapper';

const SERVER_ONLY = 'This route is only callable by the Nadeshiko frontend server';

/** One level's grammar lessons by unit (task 57), for the grammar index page. Server-only and cached by the frontend
 * server, like the kanji index. */
export const getGrammarIndex: GetGrammarIndex = async ({ query }, respond, req) => {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError(SERVER_ONLY);
  return respond.with200().body(await grammarIndex(AppDataSource, query.level ?? 'N5'));
};

/** Every searchable grammar point across N5–N1 and Non-JLPT, including search-only points without lesson pages. */
export const getGrammarSearchable: GetGrammarSearchable = async (_params, respond, req) => {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError(SERVER_ONLY);
  return respond.with200().body({ points: await searchableGrammarPoints(AppDataSource) });
};

/** One grammar lesson with the sentences it shows (task 57). The sentences go out in the same shape as a sentence
 * page's, so the frontend draws them with the search's own components. */
export const getGrammarLesson: GetGrammarLesson = async ({ params }, respond, req) => {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError(SERVER_ONLY);
  const lesson = await grammarLesson(AppDataSource, params.slug);
  if (!lesson) throw new NotFoundError(`No grammar lesson ${params.slug}`);

  const { picks } = lesson;
  const slotted: Array<{ slot: string; picked: Picked }> = [
    ...picks.structure.standard.flatMap((p, i) => (p ? [{ slot: `standard.${i}`, picked: p }] : [])),
    ...picks.structure.formal.flatMap((p, i) => (p ? [{ slot: `formal.${i}`, picked: p }] : [])),
    ...picks.usage.flatMap((row, i) => row.flatMap((p, j) => (p ? [{ slot: `usage.${i}.${j}`, picked: p }] : []))),
  ];
  const ids = [...slotted.map((s) => s.picked.publicId), ...picks.scenes.map((p) => p.publicId)];
  const segments = ids.length > 0 ? await Segment.find({ where: { publicId: In(ids) } }) : [];
  const media =
    segments.length > 0 ? await Media.find({ where: { id: In([...new Set(segments.map((s) => s.mediaId))]) } }) : [];
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const segmentByPublicId = new Map(segments.map((s) => [s.publicId, s]));

  const sentence = (picked: Picked) => {
    const segment = segmentByPublicId.get(picked.publicId);
    if (!segment) return null;
    return { segment: toSegmentDTO(segment, mediaById.get(segment.mediaId)?.publicId), b: picked.b, e: picked.e };
  };
  const { picks: _picks, ...rest } = lesson;

  return respond.with200().body({
    ...rest,
    sentenceCount: lesson.sentences,
    text: lesson.text as unknown as Record<string, unknown>,
    examples: slotted.flatMap(({ slot, picked }) => {
      const s = sentence(picked);
      return s ? [{ slot, ...s }] : [];
    }),
    scenes: picks.scenes.flatMap((p) => {
      const s = sentence(p);
      return s ? [s] : [];
    }),
    media: Object.fromEntries(media.map((m) => [m.publicId, toMediaDTO(m)])),
  });
};
