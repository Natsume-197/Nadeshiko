import type { DataSource } from 'typeorm';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { EMBEDDING_BATCH_SIZE, EMBEDDING_MODEL, buildEmbeddingText, embedBatch, hashEmbeddingInput } from './embedder';
import { type MediaWork, buildIdf, cosineDot, normalizeGenre, normalizeStudio, rankSimilarWorks } from './scorer';

interface MediaRow {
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

interface EmbeddingRow {
  media_id: number;
  model: string;
  input_hash: string;
  embedding: number[];
}

export interface RebuildSimilarityOptions {
  dryRun?: boolean;
  skipEmbeddings?: boolean;
  skipVocab?: boolean;
}

export interface RebuildSimilaritySummary {
  titles: number;
  embeddingsComputed: number;
  embeddingsReused: number;
  embeddingsUsed: boolean;
  vocabTitlesLoaded: number;
  pairsWritten: number;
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
  const mediaRows = await ds.query<MediaRow[]>(
    `SELECT id, public_id, category, english_name, romaji_name, japanese_name,
            genres, tags, studio, description, avg_difficulty
       FROM "Media"
      WHERE num_segments > 0
      ORDER BY id ASC`,
  );

  if (mediaRows.length === 0) {
    return {
      titles: 0,
      embeddingsComputed: 0,
      embeddingsReused: 0,
      embeddingsUsed: false,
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

  // Load or compute embeddings (cached by input_hash + model).
  const embeddings = new Map<number, Float32Array>();
  let embeddingsComputed = 0;
  let embeddingsReused = 0;
  let embeddingsUsed = false;

  if (!options.skipEmbeddings) {
    const existingRows = await ds.query<EmbeddingRow[]>(
      `SELECT media_id, model, input_hash, embedding FROM "MediaEmbedding" WHERE model = $1`,
      [EMBEDDING_MODEL],
    );
    const existing = new Map(existingRows.map((row) => [row.media_id, row]));

    const toCompute: Array<{ mediaId: number; text: string; hash: string }> = [];
    for (const row of mediaRows) {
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
      if (!text) continue;
      const hash = hashEmbeddingInput(text);
      const cached = existing.get(row.id);
      if (cached && cached.input_hash === hash && cached.embedding.length > 0) {
        embeddings.set(row.id, Float32Array.from(cached.embedding));
        embeddingsReused++;
      } else {
        toCompute.push({ mediaId: row.id, text, hash });
      }
    }

    if (toCompute.length > 0) {
      try {
        // Store each batch as soon as it is embedded: a run that stops partway leaves those vectors for the next run.
        for (let start = 0; start < toCompute.length; start += EMBEDDING_BATCH_SIZE) {
          const batch = toCompute.slice(start, start + EMBEDDING_BATCH_SIZE);
          const vectors = await embedBatch(batch.map((item) => item.text));
          for (let i = 0; i < batch.length; i++) {
            const item = batch[i];
            const vec = vectors[i];
            if (!item || !vec || vec.length === 0) continue;
            embeddings.set(item.mediaId, vec);
            embeddingsComputed++;
            if (!options.dryRun) {
              await ds.query(
                `INSERT INTO "MediaEmbedding" (media_id, model, input_hash, embedding, updated_at)
                 VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
                 ON CONFLICT (media_id) DO UPDATE
                   SET model = excluded.model,
                       input_hash = excluded.input_hash,
                       embedding = excluded.embedding,
                       updated_at = CURRENT_TIMESTAMP`,
                [item.mediaId, EMBEDDING_MODEL, item.hash, Array.from(vec)],
              );
            }
          }
        }
      } catch (error) {
        logger.warn({ err: error }, 'Media similarity embeddings unavailable; falling back to structured-only scoring');
        embeddings.clear();
        embeddingsComputed = 0;
        embeddingsReused = 0;
      }
    }

    embeddingsUsed = embeddings.size > 0;
  }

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
          const va = embeddings.get(aId);
          const vb = embeddings.get(bId);
          if (!va || !vb) return null;
          return cosineDot(va, vb);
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
    vocabTitlesLoaded: vocabByMediaId.size,
    pairsWritten: rowsToInsert.length,
  };
}
