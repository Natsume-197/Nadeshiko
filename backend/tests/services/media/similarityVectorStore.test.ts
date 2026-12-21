import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from '@app/services/media/similarity/embedder';
import {
  ensureVectorIndex,
  loadVectorStamps,
  loadVectors,
  mediaVectorIndex,
  nearestNeighbors,
  removeVectorsExcept,
  storeVectors,
} from '@app/services/media/similarity/vectorStore';
import { isEsAvailable } from '../../helpers/esFixtures';

const index = mediaVectorIndex(INDEX_NAME);
const spies: Array<{ mockRestore: () => void }> = [];

beforeAll(async () => {
  if (!(await isEsAvailable())) throw new Error('Elasticsearch is required for the title vector index suite');
});

beforeEach(async () => {
  await client.indices.delete({ index, ignore_unavailable: true });
});

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

/** A unit vector at `degrees` in the plane of the first two axes, so the cosine between two is known exactly. */
function angle(degrees: number): Float32Array {
  const vector = new Float32Array(EMBEDDING_DIMS);
  vector[0] = Math.cos((degrees * Math.PI) / 180);
  vector[1] = Math.sin((degrees * Math.PI) / 180);
  return vector;
}

async function store(vectors: Record<number, Float32Array>) {
  const items = Object.entries(vectors).map(([mediaId, embedding]) => ({
    mediaId: Number(mediaId),
    inputHash: `h${mediaId}`,
    embedding,
  }));
  await storeVectors(client, index, items);
  await client.indices.refresh({ index });
}

describe('title vector index', () => {
  it('lives beside the search alias, outside the versions a reindex or cleanup touches', () => {
    expect(index).toBe(`${INDEX_NAME}_media_vectors`);
    expect(index.startsWith(`${INDEX_NAME}_v`)).toBe(false);
  });

  it('is created once and kept while it matches the model', async () => {
    expect(await ensureVectorIndex(client, index)).toBe('created');
    expect(await ensureVectorIndex(client, index)).toBe('existing');
  });

  it('is rebuilt when it was made for another model', async () => {
    await client.indices.create({ index, mappings: { _meta: { version: 1, model: 'old-model', dims: 3 } } });

    expect(await ensureVectorIndex(client, index)).toBe('created');

    const mapping = await client.indices.getMapping({ index });
    expect(Object.values(mapping)[0]?.mappings?._meta).toMatchObject({ model: EMBEDDING_MODEL, dims: EMBEDDING_DIMS });
  });

  it('reads nothing back before it exists', async () => {
    expect((await loadVectors(client, index)).size).toBe(0);
    expect((await loadVectorStamps(client, index)).size).toBe(0);
  });

  it('gives back each stored vector with the hash of the text it came from', async () => {
    await ensureVectorIndex(client, index);
    await store({ 11: angle(0), 12: angle(90) });

    const vectors = await loadVectors(client, index);

    expect([...vectors.keys()].sort()).toEqual([11, 12]);
    expect(vectors.get(12)).toMatchObject({ inputHash: 'h12', model: EMBEDDING_MODEL });
    expect(vectors.get(12)?.embedding[1]).toBeCloseTo(1);
  });

  it('stores nothing for an empty batch, and says why a batch was refused', async () => {
    await ensureVectorIndex(client, index);
    await storeVectors(client, index, []);

    await expect(
      storeVectors(client, index, [{ mediaId: 1, inputHash: 'h1', embedding: Float32Array.from([1, 0, 0]) }]),
    ).rejects.toThrow(/Storing title vectors failed/);
  });

  it('removes the vectors of titles no longer kept', async () => {
    await ensureVectorIndex(client, index);
    await store({ 21: angle(0), 22: angle(10), 23: angle(20) });

    expect(await removeVectorsExcept(client, index, [21, 23])).toBe(1);
    expect([...(await loadVectorStamps(client, index)).keys()].sort()).toEqual([21, 23]);
  });

  it('finds each title’s nearest titles by meaning as cosine, among the titles asked about', async () => {
    await ensureVectorIndex(client, index);
    const vectors = { 31: angle(0), 32: angle(60), 33: angle(90), 34: angle(5) };
    await store(vectors);
    const seeds = new Map(Object.entries(vectors).map(([id, vector]) => [Number(id), vector]));

    const neighbors = await nearestNeighbors(client, index, seeds, [31, 32, 33], 2);

    const ofFirst = neighbors.get(31)!;
    expect([...ofFirst.keys()]).toEqual([32, 33]);
    expect(ofFirst.get(32)).toBeCloseTo(0.5, 3);
    expect(ofFirst.get(33)).toBeCloseTo(0, 3);
    expect(neighbors.get(34)!.has(31)).toBe(true);
  });

  it('fails the lookup when the index cannot answer for a title', async () => {
    spies.push(
      vi.spyOn(client, 'msearch').mockResolvedValue({
        took: 1,
        responses: [{ error: { type: 'search_phase_execution_exception' }, status: 400 }],
      } as never),
    );

    await expect(nearestNeighbors(client, index, new Map([[1, angle(0)]]), [1, 2], 5)).rejects.toThrow(
      'Nearest-title query failed: search_phase_execution_exception',
    );
  });
});
