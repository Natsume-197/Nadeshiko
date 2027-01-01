import type { Request, Response } from 'express';
import { z } from 'zod/v4';
import { escapeLikePattern } from '@lib/utils/escapeLikePattern';
import { linkProgressForMedia } from '@app/services/tracker/service';
import type {
  ListMedia,
  ListMediaResponder,
  CreateMedia,
  GetMedia,
  UpdateMedia,
  DeleteMedia,
} from 'generated/routes/media';
import type { SearchMedia } from 'generated/routes/search';
import type { ListMediaQueryOutput } from 'generated/outputTypes';
import type { t_ExternalId } from 'generated/models';
import { type DeepPartial, type EntityManager, In, type SelectQueryBuilder } from 'typeorm';
import { CategoryType, Media, MediaExternalId, Segment } from '@app/models';
import { MEDIA_INFO_CACHE } from '@app/models/Media';
import {
  toMediaCreateAttributes,
  toMediaDTO,
  toMediaExternalIdAttributes,
  toMediaListDTO,
  toMediaUpdatePatch,
} from './mappers/mediaMapper';
import { toMediaSummaryDTO } from './mappers/sharedMapper';
import { Cache } from '@lib/cache';
import { cursorMatchesKind, decodeOffsetCursor, encodeOffsetCursor } from '@lib/cursor';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { sendBulkEsSyncJobs } from '@app/workers/esSyncQueue';
import { requestSimilarityRebuild } from '@app/workers/mediaSimilarityQueue';
import { InvalidRequestError } from '@app/errors';
import { slugify, pickSlugSource, FALLBACK_SLUG } from '@lib/utils/slug';
import { AppDataSource } from '@config/database';
import { catalogCoverage, type TitleCoverage } from '@app/services/media/catalogCoverage';
import { fillCatalogStats } from '@app/services/media/catalogStats';
import { findSynopsis } from '@app/services/media/synopsis';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';

const DIFFICULTY_EASY_MAX = 3000;
const DIFFICULTY_HARD_MIN = 3085;
const DIFFICULTY_SCORE_EASY_MAX = 4.5;
const DIFFICULTY_SCORE_HARD_MIN = 6.8;

function applyCatalogFilters(qb: SelectQueryBuilder<Media>, query: ListMediaQueryOutput) {
  if (query.category) qb.andWhere({ category: query.category as CategoryType });
  if (query.genre) qb.andWhere(':genre = ANY(media.genres)', { genre: query.genre });
  if (query.tag) qb.andWhere(':tag = ANY(media.tags)', { tag: query.tag });
  if (query.studio) qb.andWhere('media.studio = :studio', { studio: query.studio });
  if (query.difficulty === 'EASY') {
    qb.andWhere(
      '((media.difficulty_score IS NOT NULL AND media.difficulty_score < :scoreEasyMax) OR (media.difficulty_score IS NULL AND media.avg_difficulty IS NOT NULL AND media.avg_difficulty < :easyMax))',
      { scoreEasyMax: DIFFICULTY_SCORE_EASY_MAX, easyMax: DIFFICULTY_EASY_MAX },
    );
  } else if (query.difficulty === 'MEDIUM') {
    qb.andWhere(
      '((media.difficulty_score >= :scoreEasyMax AND media.difficulty_score < :scoreHardMin) OR (media.difficulty_score IS NULL AND media.avg_difficulty >= :easyMax AND media.avg_difficulty < :hardMin))',
      {
        scoreEasyMax: DIFFICULTY_SCORE_EASY_MAX,
        scoreHardMin: DIFFICULTY_SCORE_HARD_MIN,
        easyMax: DIFFICULTY_EASY_MAX,
        hardMin: DIFFICULTY_HARD_MIN,
      },
    );
  } else if (query.difficulty === 'HARD') {
    qb.andWhere(
      '(media.difficulty_score >= :scoreHardMin OR (media.difficulty_score IS NULL AND media.avg_difficulty >= :hardMin))',
      { scoreHardMin: DIFFICULTY_SCORE_HARD_MIN, hardMin: DIFFICULTY_HARD_MIN },
    );
  }
  if (query.length === 'SHORT') {
    qb.andWhere('media.episode_count > 0 AND media.episode_count <= 12');
  } else if (query.length === 'MEDIUM') {
    qb.andWhere('media.episode_count >= 13 AND media.episode_count <= 26');
  } else if (query.length === 'LONG') {
    qb.andWhere('media.episode_count >= 27');
  }
  if (query.year) qb.andWhere({ seasonYear: query.year });
  if (query.season) qb.andWhere({ seasonName: query.season });
  if (query.format) qb.andWhere({ airingFormat: query.format });
}

function applyCatalogSort(qb: SelectQueryBuilder<Media>, sort: ListMediaQueryOutput['sort']) {
  switch (sort) {
    case 'RECENT':
      qb.orderBy('media.season_year', 'DESC', 'NULLS LAST').addOrderBy('media.id', 'DESC');
      break;
    case 'EASIEST':
      qb.orderBy('media.difficulty_score', 'ASC', 'NULLS LAST')
        .addOrderBy('media.avg_difficulty', 'ASC', 'NULLS LAST')
        .addOrderBy('media.id', 'ASC');
      break;
    case 'HARDEST':
      qb.orderBy('media.difficulty_score', 'DESC', 'NULLS LAST')
        .addOrderBy('media.avg_difficulty', 'DESC', 'NULLS LAST')
        .addOrderBy('media.id', 'ASC');
      break;
    case 'SHORTEST':
      qb.orderBy('media.character_count', 'ASC', 'NULLS LAST')
        .addOrderBy('media.num_segments', 'ASC')
        .addOrderBy('media.id', 'ASC');
      break;
    case 'LONGEST':
      qb.orderBy('media.character_count', 'DESC', 'NULLS LAST')
        .addOrderBy('media.num_segments', 'DESC')
        .addOrderBy('media.id', 'ASC');
      break;
    case 'MOST_SENTENCES':
      qb.orderBy('media.num_segments', 'DESC').addOrderBy('media.id', 'ASC');
      break;
    default:
      qb.orderBy('media.id', 'DESC');
      break;
  }
}

export const listMedia: ListMedia = async ({ query }, respond) => {
  if (query.query || query.sort) {
    return listMediaRanked(query, respond);
  }

  const [{ items: mediaList, pagination }, globalStats] = await Promise.all([
    Media.paginateWithKeyset({
      take: query.take,
      // Dropping to the first page beats 400ing a client that paged through the
      // ranked branch and then cleared its search term.
      cursor: cursorMatchesKind(query.cursor, 'keyset') ? query.cursor : undefined,
      query: () => {
        // `toMediaListDTO` reads the denormalized `episodeCount` column, so joining `media.episodes` would hydrate
        // thousands of episode rows only to discard them.
        const qb = Media.createQueryBuilder('media').leftJoinAndSelect('media.externalIds', 'externalIds');
        applyCatalogFilters(qb, query);
        return qb;
      },
    }),
    Media.getGlobalStats(),
  ]);

  await fillCatalogStats(mediaList);
  return respond.with200().body({
    media: toMediaListDTO(mediaList),
    filters: await Media.getBrowseFilters(query.category as CategoryType | undefined),
    pagination,
    stats: {
      totalMedia: globalStats.fullTotalAnimes,
      totalSegments: globalStats.fullTotalSegments,
      totalEpisodes: globalStats.fullTotalEpisodes,
    },
  });
};

/** Keep media-name ranking identical across both endpoints: exact, prefix, then other matches, with stable
 * tie-breakers. */
function applyMediaNameSearch(qb: SelectQueryBuilder<Media>, normalizedQuery: string): void {
  const escaped = escapeLikePattern(normalizedQuery);
  const containsPattern = `%${escaped}%`;
  const prefixPattern = `${escaped}%`;
  const matchRankExpression = `CASE
    WHEN LOWER(media.english_name) = :exact OR LOWER(media.japanese_name) = :exact OR LOWER(media.romaji_name) = :exact THEN 0
    WHEN LOWER(media.english_name) LIKE :prefix ESCAPE '\\' OR LOWER(media.japanese_name) LIKE :prefix ESCAPE '\\' OR LOWER(media.romaji_name) LIKE :prefix ESCAPE '\\' THEN 1
    ELSE 2
  END`;

  qb.addSelect(matchRankExpression, 'match_rank')
    .addSelect('LENGTH(media.english_name)', 'name_length')
    .where(
      `(LOWER(media.english_name) LIKE :contains ESCAPE '\\'
      OR LOWER(media.japanese_name) LIKE :contains ESCAPE '\\'
      OR LOWER(media.romaji_name) LIKE :contains ESCAPE '\\')`,
      { contains: containsPattern },
    )
    .setParameter('exact', normalizedQuery)
    .setParameter('prefix', prefixPattern)
    .orderBy('match_rank', 'ASC')
    .addOrderBy('name_length', 'ASC')
    .addOrderBy('media.id', 'ASC');
}

async function listMediaRanked(query: ListMediaQueryOutput, respond: ListMediaResponder) {
  const normalizedQuery = (query.query ?? '').trim().toLowerCase();

  const skip = decodeOffsetCursor(cursorMatchesKind(query.cursor, 'offset') ? query.cursor : undefined);
  const take = query.take;

  const qb = Media.createQueryBuilder('media').leftJoinAndSelect('media.externalIds', 'externalIds');

  if (normalizedQuery) {
    applyMediaNameSearch(qb, normalizedQuery);
  } else {
    applyCatalogSort(qb, query.sort);
  }
  qb.skip(skip).take(take + 1);

  applyCatalogFilters(qb, query);

  const [rows, globalStats] = await Promise.all([qb.getMany(), Media.getGlobalStats()]);
  const hasMore = rows.length > take;
  const mediaList = hasMore ? rows.slice(0, take) : rows;

  await fillCatalogStats(mediaList);
  return respond.with200().body({
    media: toMediaListDTO(mediaList),
    filters: await Media.getBrowseFilters(query.category as CategoryType | undefined),
    pagination: {
      hasMore,
      cursor: hasMore ? encodeOffsetCursor(skip + mediaList.length) : null,
    },
    stats: {
      totalMedia: globalStats.fullTotalAnimes,
      totalSegments: globalStats.fullTotalSegments,
      totalEpisodes: globalStats.fullTotalEpisodes,
    },
  });
}

const CatalogForReader = z.object({
  take: z.number().int().min(1).max(40).default(20),
  cursor: z.string().optional(),
  category: z.enum(['ANIME', 'JDRAMA', 'YOUTUBE', 'AUDIOBOOK']).optional(),
  genre: z.string().optional(),
  tag: z.string().optional(),
  studio: z.string().optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  length: z.enum(['SHORT', 'MEDIUM', 'LONG']).optional(),
  sort: z.enum(['RECENT', 'EASIEST', 'HARDEST', 'SHORTEST', 'LONGEST', 'MOST_SENTENCES', 'COVERAGE']).optional(),
  year: z.number().int().min(1).max(9999).optional(),
  season: z.string().optional(),
  format: z.string().optional(),
  query: z.string().optional(),
  minCoverage: z.number().min(0).max(100).default(0),
});

/**
 * The catalogue for one reader: like `listMedia`, and it can also be ordered by how much of each title they
 * understand, or leave out the titles they understand less than `minCoverage` of. Both look at the whole catalogue
 * before cutting the page. The other orders, or the match with the name searched, decide between equals. A reader who
 * has no known words yet gets the catalogue as `listMedia` gives it, and so does everyone until the words of the titles
 * are stored (`title_figures`). `coverage` says how much of each listed title they know.
 */
export async function listMediaForReader(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const parsed = CatalogForReader.safeParse(req.body ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InvalidRequestError(issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request.');
  }
  const { sort, minCoverage, ...query } = parsed.data;
  const skip = decodeOffsetCursor(cursorMatchesKind(query.cursor, 'offset') ? query.cursor : undefined);

  const qb = Media.createQueryBuilder('media').select('media.id', 'id');
  const name = (query.query ?? '').trim().toLowerCase();
  if (name) applyMediaNameSearch(qb, name);
  else applyCatalogSort(qb, sort === 'COVERAGE' ? undefined : sort);
  applyCatalogFilters(qb, query);

  const [rows, vocabulary] = await Promise.all([
    qb.getRawMany<{ id: number }>(),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
  ]);
  let ids = rows.map(({ id }) => id);
  const personal = vocabulary.knownSet.size > 0 && (sort === 'COVERAGE' || minCoverage > 0);
  const coverage = personal ? await catalogCoverage.of(AppDataSource, vocabulary) : null;
  if (coverage?.size) {
    const of = (id: number) => coverage.get(id)?.knownWordPct ?? -1;
    if (minCoverage > 0) ids = ids.filter((id) => of(id) >= minCoverage);
    if (sort === 'COVERAGE') ids.sort((a, b) => of(b) - of(a));
  }

  const page = ids.slice(skip, skip + query.take);
  const found = new Map(
    (await Media.find({ where: { id: In(page) }, relations: { externalIds: true } })).map((media) => [media.id, media]),
  );
  const mediaList = page.flatMap((id) => found.get(id) ?? []);
  await fillCatalogStats(mediaList);
  const next = skip + page.length;
  const hasMore = next < ids.length;
  res.json({
    media: toMediaListDTO(mediaList),
    coverage: coverageByPublicId(mediaList, coverage ?? (await catalogCoverage.of(AppDataSource, vocabulary, page))),
    filters: await Media.getBrowseFilters(query.category as CategoryType | undefined),
    pagination: { hasMore, cursor: hasMore ? encodeOffsetCursor(next) : null },
  });
}

const coverageByPublicId = (
  titles: ReadonlyArray<Pick<Media, 'id' | 'publicId'>>,
  coverage: ReadonlyMap<number, TitleCoverage>,
): Record<string, TitleCoverage> =>
  Object.fromEntries(
    titles.flatMap(({ id, publicId }) => {
      const share = coverage.get(id);
      return share === undefined ? [] : [[publicId, share]];
    }),
  );

const CoverageOfTitles = z.object({ mediaPublicIds: z.array(z.string().min(1)).max(200) });

/** How much of the words of some titles the reader knows: the bars of a title wherever titles are listed. From
 * the words of the catalogue held in memory, so it asks nothing of Elasticsearch and answers the same under load. A title
 * whose words are not stored yet is left out. */
export async function getMediaCoverage(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const parsed = CoverageOfTitles.safeParse(req.body ?? {});
  if (!parsed.success) throw new InvalidRequestError('Expected at most 200 ids in `mediaPublicIds`.');
  const [titles, vocabulary] = await Promise.all([
    Media.find({ where: { publicId: In(parsed.data.mediaPublicIds) }, select: { id: true, publicId: true } }),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
  ]);
  const ids = titles.map(({ id }) => id);
  const coverage = await catalogCoverage.of(AppDataSource, vocabulary, ids);
  res.json({ coverage: coverageByPublicId(titles, coverage), revision: vocabulary.revision });
}

export const createMedia: CreateMedia = async ({ body }, respond) => {
  const attrs = toMediaCreateAttributes(body);
  const externalIds = (attrs.externalIds ?? []).map((externalId) => externalId?.externalId);
  const slug = await resolveUniqueSlug(pickSlugSource(attrs.nameRomaji, attrs.nameEn, externalIds));
  // The synopsis its ids point to, unless the ingest sent one. A miss never fails the ingest: data:sync retries.
  const description =
    attrs.description ||
    (await findSynopsis(Object.fromEntries((attrs.externalIds ?? []).map((id) => [id?.source, id?.externalId]))));
  const media = await Media.create({ ...attrs, description, slug } as DeepPartial<Media>).save();

  Cache.invalidate(MEDIA_INFO_CACHE);
  Cache.invalidate(SegmentDocument.SEARCH_STATS_CACHE);

  // Link any reader's previously unmatched tracker progress rows for this anime. Never fails the ingest.
  await linkProgressForMedia(media.id);

  return respond.with201().body(toMediaDTO(media));
};

export const getMedia: GetMedia = async ({ params }, respond) => {
  const media = await Media.findOneOrFail({
    where: { publicId: params.mediaPublicId },
    relations: Media.buildRelations({ includeEpisodes: false }),
  });

  await fillCatalogStats([media]);
  return respond.with200().body(toMediaDTO(media));
};

export const updateMedia: UpdateMedia = async ({ params, body }, respond) => {
  const media = await Media.findOneOrFail({ where: { publicId: params.mediaPublicId } });
  const patch = toMediaUpdatePatch(body);

  if (body.nameRomaji !== undefined || body.nameEn !== undefined) {
    const slugSource = pickSlugSource(body.nameRomaji ?? media.nameRomaji, body.nameEn ?? media.nameEn, [
      media.publicId,
    ]);
    patch.slug = await resolveUniqueSlug(slugSource, media.id);
  }

  Media.merge(media, patch);

  // Save the media and replace external ids atomically; otherwise a partial failure leaves future segment creation
  // without a primary id.
  await Media.getRepository().manager.transaction(async (manager) => {
    if (body.externalIds !== undefined) {
      media.externalIds = await replaceMediaExternalIds(manager, media.id, body.externalIds);
    }

    await manager.save(media);
  });

  const updated = await Media.findOneOrFail({
    where: { id: media.id },
    relations: Media.buildRelations({ includeEpisodes: false }),
  });

  Cache.invalidate(MEDIA_INFO_CACHE);
  Cache.invalidate(SegmentDocument.SEARCH_STATS_CACHE);
  // Names, genres, tags, studio and synopsis are what a title is embedded from.
  await requestSimilarityRebuild('title-updated', [media.id]);

  return respond.with200().body(toMediaDTO(updated));
};

export const deleteMedia: DeleteMedia = async ({ params }, respond) => {
  const media = await Media.findOneOrFail({ where: { publicId: params.mediaPublicId } });

  const segmentIds = await Segment.createQueryBuilder('s')
    .select('s.id')
    .where('s.mediaId = :mediaId', { mediaId: media.id })
    .getMany()
    .then((rows) => rows.map((r) => r.id));

  await Media.deleteOrFail({ where: { id: media.id } });

  await enqueueSegmentEsDeletes(segmentIds);
  // Its pairs went with the row; the rebuild drops its vector and re-ranks the titles that listed it.
  await requestSimilarityRebuild('title-deleted', [media.id]);

  Cache.invalidate(MEDIA_INFO_CACHE);
  Cache.invalidate(SegmentDocument.SEARCH_STATS_CACHE);

  return respond.with204();
};

export const searchMedia: SearchMedia = async ({ body }, respond) => {
  const normalizedQuery = body.query.trim().toLowerCase();
  if (!normalizedQuery) {
    throw new InvalidRequestError('query must contain at least one non-whitespace character');
  }

  const qb = Media.createQueryBuilder('media');

  applyMediaNameSearch(qb, normalizedQuery);
  qb.take(body.take);

  const categories = body.filters?.category;
  if (categories && categories.length > 0) {
    qb.andWhere('media.category IN (:...categories)', { categories: categories as CategoryType[] });
  }

  const media = await qb.getMany();
  return respond.with200().body({
    media: media.map(toMediaSummaryDTO),
  });
};

const ES_DELETE_ENQUEUE_CHUNK = 1000;

/** Queue Elasticsearch deletes after Postgres removal so worker retries can recover from ES failure; chunk large
 * deletes. */
export async function enqueueSegmentEsDeletes(segmentIds: number[]): Promise<void> {
  for (let i = 0; i < segmentIds.length; i += ES_DELETE_ENQUEUE_CHUNK) {
    const chunk = segmentIds.slice(i, i + ES_DELETE_ENQUEUE_CHUNK);
    await sendBulkEsSyncJobs(chunk.map((segmentId) => ({ segmentId, operation: 'DELETE' as const })));
  }
}

async function resolveUniqueSlug(name: string, excludeMediaId?: number): Promise<string> {
  const baseSlug = slugify(name) || FALLBACK_SLUG;

  const qb = Media.createQueryBuilder('media')
    .select('media.slug')
    .where('media.slug = :exact OR media.slug ~ :pattern', {
      exact: baseSlug,
      pattern: `^${baseSlug}-\\d+$`,
    });

  if (excludeMediaId !== undefined) {
    qb.andWhere('media.id != :id', { id: excludeMediaId });
  }

  const existing = await qb.getMany();
  const slugSet = new Set(existing.map((m) => m.slug));

  if (!slugSet.has(baseSlug)) return baseSlug;

  let counter = 2;
  while (slugSet.has(`${baseSlug}-${counter}`)) counter++;
  return `${baseSlug}-${counter}`;
}

async function replaceMediaExternalIds(
  manager: EntityManager,
  mediaId: number,
  externalIds: t_ExternalId,
): Promise<MediaExternalId[]> {
  await manager.delete(MediaExternalId, { mediaId });

  const rows = toMediaExternalIdAttributes(externalIds).map((externalId) =>
    MediaExternalId.create({ mediaId, ...externalId }),
  );

  if (rows.length === 0) {
    return [];
  }

  return manager.save(rows);
}
