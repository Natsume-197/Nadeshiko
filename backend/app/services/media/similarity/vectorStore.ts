import type { Client } from '@elastic/elasticsearch';
import type { IndicesIndexSettings, MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import { isElasticsearchNotFound } from '@lib/elasticsearchErrors';
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from './embedder';

/**
 * Title embeddings live in Elasticsearch as `dense_vector`s, one document per title, so "which titles mean something
 * close to this one" is a kNN query rather than a loop over every pair. The index sits beside the search alias, not
 * under its `_v*` versions, so a reindex or `es cleanup` never touches it; `setupElasticsearchUser` grants it to the
 * app role.
 */
export function mediaVectorIndex(searchIndex: string): string {
  return `${searchIndex}_media_vectors`;
}

/** Bump when the mapping changes. An index built for another version, model or vector size is dropped and rebuilt. */
const VECTOR_INDEX_VERSION = 1;
const PAGE_SIZE = 500;
const KNN_BATCH = 20;
const MIN_CANDIDATES = 100;

const SETTINGS: IndicesIndexSettings = { number_of_shards: 1, number_of_replicas: 0 };

const MAPPINGS: MappingTypeMapping = {
  dynamic: 'strict',
  _meta: { version: VECTOR_INDEX_VERSION, model: EMBEDDING_MODEL, dims: EMBEDDING_DIMS },
  properties: {
    mediaId: { type: 'integer' },
    model: { type: 'keyword' },
    inputHash: { type: 'keyword' },
    embedding: {
      type: 'dense_vector',
      dims: EMBEDDING_DIMS,
      index: true,
      similarity: 'cosine',
      // Plain HNSW: a few hundred small vectors need no quantization, and quantizing would blur close scores.
      index_options: { type: 'hnsw' },
    },
    // Elasticsearch 9 may leave `dense_vector` values out of `_source`; the rebuild reads its vectors back from this
    // unindexed copy to use them as kNN query vectors.
    stored: { type: 'object', enabled: false },
    updatedAt: { type: 'date' },
  },
};

export interface VectorStamp {
  inputHash: string;
  model: string;
}

export interface StoredVector extends VectorStamp {
  embedding: Float32Array;
}

export interface VectorToStore {
  mediaId: number;
  inputHash: string;
  embedding: Float32Array;
}

interface VectorSource {
  mediaId: number;
  model: string;
  inputHash: string;
  stored?: { embedding?: number[] };
}

/** Create the index, or rebuild it when it was made for another model, size or mapping version. */
export async function ensureVectorIndex(es: Client, index: string): Promise<'existing' | 'created'> {
  let meta: Record<string, unknown> | undefined;
  let exists = false;
  try {
    const response = await es.indices.getMapping({ index });
    exists = true;
    meta = Object.values(response)[0]?.mappings?._meta as Record<string, unknown> | undefined;
  } catch (error) {
    if (!isElasticsearchNotFound(error)) throw error;
  }

  if (
    exists &&
    meta?.version === VECTOR_INDEX_VERSION &&
    meta?.model === EMBEDDING_MODEL &&
    meta?.dims === EMBEDDING_DIMS
  ) {
    return 'existing';
  }
  if (exists) await es.indices.delete({ index });
  await es.indices.create({ index, settings: SETTINGS, mappings: MAPPINGS });
  return 'created';
}

async function* pages(es: Client, index: string, source: string[]): AsyncGenerator<VectorSource[]> {
  let after: Array<number | string> | undefined;
  for (;;) {
    let hits: Array<{ _source?: VectorSource; sort?: Array<number | string> }>;
    try {
      const response = await es.search<VectorSource>({
        index,
        size: PAGE_SIZE,
        sort: [{ mediaId: 'asc' }],
        _source: source,
        ...(after ? { search_after: after } : {}),
      });
      hits = response.hits.hits as typeof hits;
    } catch (error) {
      if (isElasticsearchNotFound(error)) return;
      throw error;
    }
    const sources = hits.flatMap((hit) => (hit._source ? [hit._source] : []));
    if (sources.length > 0) yield sources;
    if (hits.length < PAGE_SIZE) return;
    after = hits[hits.length - 1]?.sort;
    if (!after) return;
  }
}

/** Which input each stored vector was embedded from, by title; empty when the index does not exist yet. */
export async function loadVectorStamps(es: Client, index: string): Promise<Map<number, VectorStamp>> {
  const stamps = new Map<number, VectorStamp>();
  for await (const page of pages(es, index, ['mediaId', 'model', 'inputHash'])) {
    for (const doc of page) stamps.set(doc.mediaId, { inputHash: doc.inputHash, model: doc.model });
  }
  return stamps;
}

/** Every stored vector, by title; empty when the index does not exist yet. */
export async function loadVectors(es: Client, index: string): Promise<Map<number, StoredVector>> {
  const vectors = new Map<number, StoredVector>();
  for await (const page of pages(es, index, ['mediaId', 'model', 'inputHash', 'stored'])) {
    for (const doc of page) {
      const values = doc.stored?.embedding;
      if (!values || values.length === 0) continue;
      vectors.set(doc.mediaId, { inputHash: doc.inputHash, model: doc.model, embedding: Float32Array.from(values) });
    }
  }
  return vectors;
}

export async function storeVectors(es: Client, index: string, items: readonly VectorToStore[]): Promise<void> {
  if (items.length === 0) return;
  const updatedAt = new Date().toISOString();
  const operations = items.flatMap((item) => {
    const embedding = Array.from(item.embedding);
    return [
      { index: { _index: index, _id: String(item.mediaId) } },
      {
        mediaId: item.mediaId,
        model: EMBEDDING_MODEL,
        inputHash: item.inputHash,
        embedding,
        stored: { embedding },
        updatedAt,
      },
    ];
  });
  const response = await es.bulk({ operations });
  if (response.errors) {
    const failed = response.items.find((item) => item.index?.error)?.index?.error;
    throw new Error(`Storing title vectors failed: ${failed?.type ?? 'unknown'} ${failed?.reason ?? ''}`.trim());
  }
}

/** Delete the vectors of titles that no longer exist or no longer have sentences. Returns how many went. */
export async function removeVectorsExcept(es: Client, index: string, keep: readonly number[]): Promise<number> {
  const response = await es.deleteByQuery({
    index,
    query: { bool: { must_not: [{ terms: { mediaId: [...keep] } }] } },
    conflicts: 'proceed',
    refresh: true,
  });
  return response.deleted ?? 0;
}

/**
 * The `k` nearest titles to each seed by meaning, as cosine similarity, from kNN queries on the vector index. Only
 * titles in `among` are considered, so vectors left by anything else never take a neighbour's place.
 */
export async function nearestNeighbors(
  es: Client,
  index: string,
  seeds: ReadonlyMap<number, Float32Array>,
  among: readonly number[],
  k: number,
): Promise<Map<number, Map<number, number>>> {
  const result = new Map<number, Map<number, number>>();
  const ids = [...seeds.keys()];
  for (let start = 0; start < ids.length; start += KNN_BATCH) {
    const slice = ids.slice(start, start + KNN_BATCH);
    const searches = slice.flatMap((seedId) => [
      { index },
      {
        size: k,
        _source: ['mediaId'],
        knn: {
          field: 'embedding',
          query_vector: Array.from(seeds.get(seedId) ?? []),
          k,
          num_candidates: Math.max(MIN_CANDIDATES, k * 2),
          filter: {
            bool: { filter: [{ terms: { mediaId: [...among] } }], must_not: [{ term: { mediaId: seedId } }] },
          },
        },
      },
    ]);
    const response = await es.msearch<{ mediaId: number }>({ searches });
    slice.forEach((seedId, i) => {
      const entry = response.responses[i];
      if (!entry || 'error' in entry) {
        const reason = entry && 'error' in entry ? entry.error.type : 'no response';
        throw new Error(`Nearest-title query failed: ${reason}`);
      }
      const neighbors = new Map<number, number>();
      for (const hit of entry.hits.hits) {
        const candidate = hit._source?.mediaId;
        // Cosine `_score` is (1 + cos) / 2.
        if (candidate !== undefined && typeof hit._score === 'number') neighbors.set(candidate, 2 * hit._score - 1);
      }
      result.set(seedId, neighbors);
    });
  }
  return result;
}
