import type { Client } from '@elastic/elasticsearch';
import type { DataSource } from 'typeorm';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { EMBEDDING_BATCH_SIZE, EMBEDDING_MODEL, buildEmbeddingText, embedBatch, hashEmbeddingInput } from './embedder';
import { type MediaWork, buildIdf, cosineDot, normalizeGenre, normalizeStudio, rankSimilarWorks } from './scorer';
import {
  ensureVectorIndex,
  loadVectorStamps,
  loadVectors,
  mediaVectorIndex,
  nearestNeighbors,
  removeVectorsExcept,
  storeVectors,
} from './vectorStore';

export interface MediaRow {
  id: number;
  public_id: string;
  category: string;
  english_name: string;
  romaji_name: string;
  japanese_name: string;
  genres: string[] | null;
  tags: string[] | null;
  studio: string | null;
  description: string | null;
  avg_difficulty: number | null;
}

export interface RebuildSimilarityOptions {
  dryRun?: boolean;
  skipEmbeddings?: boolean;
  skipVocab?: boolean;
  /** Where the vectors live; the app's client and search alias unless a caller passes its own. */
  es?: Client;
  searchIndex?: string;
}

export interface RebuildSimilaritySummary {
  titles: number;
  embeddingsComputed: number;
  embeddingsReused: number;
  embeddingsUsed: boolean;
  vectorsRemoved: number;
  vocabTitlesLoaded: number;
  pairsWritten: number;
}

/** How many nearest titles by meaning each title asks the vector index for. Well past the 12 pairs kept, so a title
 * farther away than that would not have made the list on meaning anyway. */
export const NEAREST_BY_MEANING = 50;

const ELIGIBLE_TITLES_SQL = `SELECT id, public_id, category, english_name, romaji_name, japanese_name,
          genres, tags, studio, description, avg_difficulty
     FROM "Media"
    WHERE num_segments > 0
    ORDER BY id ASC`;

export interface EmbeddingInput {
  mediaId: number;
  text: string;
  hash: string;
}

/** The text each title is embedded from and its hash: a title is re-embedded only when this hash changes. */
export function embeddingInputs(rows: readonly MediaRow[]): EmbeddingInput[] {
  return rows.flatMap((row) => {
    const text = buildEmbeddingText({
      nameEn: row.english_name,
      nameRomaji: row.romaji_name,
      nameJa: row.japanese_name,
      category: row.category,
      genres: row.genres,
      tags: row.tags,
      studio: row.studio,
      description: row.description,
    });
    return text ? [{ mediaId: row.id, text, hash: hashEmbeddingInput(text) }] : [];
  });
}

export interface PendingVectorChanges {
  /** Titles with sentences and text but no vector. */
  missing: number;
  /** Titles whose text or model changed since their vector was made. */
  stale: number;
  /** Vectors of titles that are gone or have no sentences any more. */
  orphaned: number;
}

/** What a rebuild would have to embed or delete; reads the vector index's stamps, never loads the model. */
export async function pendingVectorChanges(
  ds: DataSource,
  es: Client = client,
  searchIndex: string = INDEX_NAME,
): Promise<PendingVectorChanges> {
  const rows = await ds.query<MediaRow[]>(ELIGIBLE_TITLES_SQL);
  const stamps = await loadVectorStamps(es, mediaVectorIndex(searchIndex));
  let missing = 0;
  let stale = 0;
  for (const input of embeddingInputs(rows)) {
    const stamp = stamps.get(input.mediaId);
    if (!stamp) missing++;
    else if (stamp.inputHash !== input.hash || stamp.model !== EMBEDDING_MODEL) stale++;
  }
  const eligible = new Set(rows.map((row) => row.id));
  const orphaned = [...stamps.keys()].filter((mediaId) => !eligible.has(mediaId)).length;
  return { missing, stale, orphaned };
}

/** Exact nearest titles by cosine, for a dry run, which stores no vectors to query. */
function nearestInMemory(vectors: ReadonlyMap<number, Float32Array>, k: number): Map<number, Map<number, number>> {
  const result = new Map<number, Map<number, number>>();
  for (const [seedId, seed] of vectors) {
    const scored: Array<[number, number]> = [];
    for (const [otherId, other] of vectors) {
      if (otherId !== seedId) scored.push([otherId, cosineDot(seed, other)]);
    }
    scored.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    result.set(seedId, new Map(scored.slice(0, k)));
  }
  return result;
}

interface EmbeddingOutcome {
  vectors: Map<number, Float32Array>;
  neighbors: Map<number, Map<number, number>>;
  computed: number;
  reused: number;
  removed: number;
}

/**
 * Embed only the titles whose text changed (or that have no vector), store each batch as it finishes so an
 * interrupted run resumes, drop the vectors of titles that left, then ask the index for each title's nearest titles.
 */
async function embedChangedTitles(
  rows: readonly MediaRow[],
  es: Client,
  index: string,
  dryRun: boolean,
): Promise<EmbeddingOutcome> {
  if (!dryRun) await ensureVectorIndex(es, index);
  const stored = await loadVectors(es, index);
  const vectors = new Map<number, Float32Array>();
  const toCompute: EmbeddingInput[] = [];
  for (const input of embeddingInputs(rows)) {
    const cached = stored.get(input.mediaId);
    if (cached && cached.inputHash === input.hash && cached.model === EMBEDDING_MODEL) {
      vectors.set(input.mediaId, cached.embedding);
    } else {
      toCompute.push(input);
    }
  }
  const reused = vectors.size;

  let computed = 0;
  for (let start = 0; start < toCompute.length; start += EMBEDDING_BATCH_SIZE) {
    const batch = toCompute.slice(start, start + EMBEDDING_BATCH_SIZE);
    const embedded = await embedBatch(batch.map((item) => item.text));
    const finished = batch.flatMap((item, i) => {
      const embedding = embedded[i];
      return embedding && embedding.length > 0 ? [{ mediaId: item.mediaId, inputHash: item.hash, embedding }] : [];
    });
    if (!dryRun) await storeVectors(es, index, finished);
    for (const item of finished) vectors.set(item.mediaId, item.embedding);
    computed += finished.length;
  }

  const eligible = rows.map((row) => row.id);
  if (dryRun) {
    return { vectors, neighbors: nearestInMemory(vectors, NEAREST_BY_MEANING), computed, reused, removed: 0 };
  }
  const removed = await removeVectorsExcept(es, index, eligible);
  // Make the vectors stored above searchable. A delete-by-query that removed nothing does not refresh the index.
  await es.indices.refresh({ index });
  const neighbors = await nearestNeighbors(es, index, vectors, eligible, NEAREST_BY_MEANING);
  return { vectors, neighbors, computed, reused, removed };
}

const VOCAB_TERMS_PER_MEDIA = 250;
const VOCAB_BATCH_SIZE = 20;

async function loadMediaVocabFromEs(mediaIds: readonly number[]): Promise<Map<number, Map<number, number>>> {
  const result = new Map<number, Map<number, number>>();
  if (mediaIds.length === 0) return result;

  try {
    for (let i = 0; i < mediaIds.length; i += VOCAB_BATCH_SIZE) {
      const slice = mediaIds.slice(i, i + VOCAB_BATCH_SIZE);
      const searches = slice.flatMap((mediaId) => [
        { index: INDEX_NAME },
        {
          size: 0,
          query: { term: { mediaId } },
          aggs: {
            top_words: {
              terms: { field: 'wordIds', size: VOCAB_TERMS_PER_MEDIA },
            },
          },
        },
      ]);
      const response = await client.msearch({ searches });
      for (let j = 0; j < slice.length; j++) {
        const mediaId = slice[j];
        const entry = response.responses[j];
        if (mediaId === undefined || !entry || 'error' in entry) continue;
        const agg = entry.aggregations?.top_words as
          | { buckets?: Array<{ key: number | string; doc_count: number }> }
          | undefined;
        const buckets = agg?.buckets ?? [];
        if (buckets.length === 0) continue;
        const counts = new Map<number, number>();
        for (const bucket of buckets) {
          const wordId = Number(bucket.key);
          if (Number.isFinite(wordId) && bucket.doc_count > 0) {
            counts.set(wordId, bucket.doc_count);
          }
        }
        if (counts.size > 0) result.set(mediaId, counts);
      }
    }
  } catch (error) {
    logger.warn({ err: error }, 'Media similarity vocabulary fetch from ES unavailable; skipping vocab signal');
    result.clear();
  }

  return result;
}

export async function rebuildMediaSimilarity(
  ds: DataSource,
  options: RebuildSimilarityOptions = {},
): Promise<RebuildSimilaritySummary> {
  const es = options.es ?? client;
  const searchIndex = options.searchIndex ?? INDEX_NAME;
  const mediaRows = await ds.query<MediaRow[]>(ELIGIBLE_TITLES_SQL);

  if (mediaRows.length === 0) {
    return {
      titles: 0,
      embeddingsComputed: 0,
      embeddingsReused: 0,
      embeddingsUsed: false,
      vectorsRemoved: 0,
      vocabTitlesLoaded: 0,
      pairsWritten: 0,
    };
  }

  const publicIdToId = new Map(mediaRows.map((row) => [row.public_id, row.id]));
  const engagedByMedia = new Map<number, Set<number>>();
  const addEngagement = (mediaId: number, userId: number) => {
    let set = engagedByMedia.get(mediaId);
    if (!set) {
      set = new Set<number>();
      engagedByMedia.set(mediaId, set);
    }
    set.add(userId);
  };

  // Co-occurrence from linked trackers (excluding DROPPED) and reader affinity (Anki / plays / shares).
  const [progressRows, affinityRows, vocabByMediaId] = await Promise.all([
    ds.query<Array<{ media_id: number; user_id: number }>>(
      `SELECT DISTINCT media_id, user_id
         FROM "UserMediaProgress"
        WHERE media_id IS NOT NULL AND status <> 'DROPPED'`,
    ),
    ds.query<Array<{ media_public_id: string; user_id: number }>>(
      `SELECT DISTINCT media_public_id, user_id
         FROM "UserMediaAffinity"
        WHERE anki_count > 0 OR share_count > 0 OR play_count >= 3`,
    ),
    options.skipVocab
      ? Promise.resolve(new Map<number, Map<number, number>>())
      : loadMediaVocabFromEs(mediaRows.map((r) => r.id)),
  ]);

  for (const row of progressRows) addEngagement(row.media_id, row.user_id);
  for (const row of affinityRows) {
    const mediaId = publicIdToId.get(row.media_public_id);
    if (mediaId !== undefined) addEngagement(mediaId, row.user_id);
  }

  let embeddings = new Map<number, Float32Array>();
  let neighbors = new Map<number, Map<number, number>>();
  let embeddingsComputed = 0;
  let embeddingsReused = 0;
  let vectorsRemoved = 0;

  if (!options.skipEmbeddings) {
    try {
      const outcome = await embedChangedTitles(mediaRows, es, mediaVectorIndex(searchIndex), Boolean(options.dryRun));
      embeddings = outcome.vectors;
      neighbors = outcome.neighbors;
      embeddingsComputed = outcome.computed;
      embeddingsReused = outcome.reused;
      vectorsRemoved = outcome.removed;
    } catch (error) {
      // Vectors stored before the failure stay, so the next run resumes from them.
      logger.warn({ err: error }, 'Media similarity embeddings unavailable; falling back to structured-only scoring');
    }
  }
  const embeddingsUsed = embeddings.size > 0;

  const works: MediaWork[] = mediaRows.map((row) => ({
    id: row.id,
    category: row.category,
    genres: new Set((row.genres ?? []).map(normalizeGenre).filter(Boolean)),
    tags: new Set((row.tags ?? []).map(normalizeGenre).filter(Boolean)),
    studio: normalizeStudio(row.studio),
    avgDifficulty: row.avg_difficulty,
    engagedUserIds: engagedByMedia.get(row.id) ?? new Set<number>(),
    vocabCounts: vocabByMediaId.get(row.id),
  }));

  const idf = buildIdf(works);
  const ranked = rankSimilarWorks(works, {
    idf,
    embeddingCos: embeddingsUsed
      ? (aId, bId) => {
          if (!embeddings.has(aId) || !embeddings.has(bId)) return null;
          // Outside each other's nearest titles by meaning: the meaning signal counts as no resemblance.
          return neighbors.get(aId)?.get(bId) ?? neighbors.get(bId)?.get(aId) ?? 0;
        }
      : null,
  });

  const rowsToInsert: Array<[number, number, number, string, number]> = [];
  for (const [seedId, candidates] of ranked) {
    candidates.forEach((cand, idx) => {
      rowsToInsert.push([seedId, cand.candidateMediaId, cand.score, cand.reason, idx + 1]);
    });
  }

  if (!options.dryRun) {
    await ds.transaction(async (manager) => {
      await manager.query('DELETE FROM "MediaSimilarity"');
      const chunkSize = 500;
      for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
        const chunk = rowsToInsert.slice(i, i + chunkSize);
        const placeholders = chunk
          .map((_, idx) => {
            const base = idx * 5;
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`;
          })
          .join(', ');
        const params = chunk.flat();
        await manager.query(
          `INSERT INTO "MediaSimilarity" (seed_media_id, candidate_media_id, score, reason, rank)
           VALUES ${placeholders}`,
          params,
        );
      }
    });
  }

  logger.info(
    {
      titles: mediaRows.length,
      embeddingsComputed,
      embeddingsReused,
      embeddingsUsed,
      vectorsRemoved,
      vocabTitlesLoaded: vocabByMediaId.size,
      pairsWritten: rowsToInsert.length,
      dryRun: Boolean(options.dryRun),
    },
    'Media similarity rebuild complete',
  );

  return {
    titles: mediaRows.length,
    embeddingsComputed,
    embeddingsReused,
    embeddingsUsed,
    vectorsRemoved,
    vocabTitlesLoaded: vocabByMediaId.size,
    pairsWritten: rowsToInsert.length,
  };
}
