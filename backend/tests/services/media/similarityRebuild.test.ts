import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { CategoryType, Media } from '@app/models/Media';
import { UserMediaAffinity } from '@app/models/UserMediaAffinity';
import { SegmentStorage } from '@app/models/Segment';
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from '@app/services/media/similarity/embedder';
import { pendingVectorChanges, rebuildMediaSimilarity } from '@app/services/media/similarity/rebuild';
import { loadVectorStamps, mediaVectorIndex } from '@app/services/media/similarity/vectorStore';
import { seedCoreFixtures, type CoreFixtures } from '../../fixtures/core';
import { isEsAvailable } from '../../helpers/esFixtures';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

const embedBatch = vi.hoisted(() => vi.fn());
vi.mock('@app/services/media/similarity/embedder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/similarity/embedder')>()),
  embedBatch,
}));

setupTestSuite();

let fixtures: CoreFixtures;
const spies: Array<{ mockRestore: () => void }> = [];

const vectorIndex = mediaVectorIndex(INDEX_NAME);

beforeAll(async () => {
  if (!(await isEsAvailable())) throw new Error('Elasticsearch is required for the similar-titles rebuild suite');
  fixtures = await seedCoreFixtures();
});

// Postgres rolls back after each test; the vector index does not, so each test starts without one.
beforeEach(async () => {
  await client.indices.delete({ index: vectorIndex, ignore_unavailable: true });
});

afterEach(() => {
  embedBatch.mockReset();
  while (spies.length > 0) spies.pop()?.mockRestore();
});

/** A model-sized vector pointing along one axis: equal axes are identical in meaning, different ones unrelated. */
function axis(i: number): Float32Array {
  const vector = new Float32Array(EMBEDDING_DIMS);
  vector[i] = 1;
  return vector;
}

async function storedVectorIds(): Promise<number[]> {
  await client.indices.refresh({ index: vectorIndex, ignore_unavailable: true });
  return [...(await loadVectorStamps(client, vectorIndex)).keys()].sort((a, b) => a - b);
}

interface Titles {
  letters: Media;
  strings: Media;
  robots: Media;
}

async function saveTitle(slug: string, over: Partial<Media>): Promise<Media> {
  return Media.create({
    nameJa: `${slug}-ja`,
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    category: CategoryType.ANIME,
    version: '1.0',
    hashSalt: `salt-${slug}`,
    seasonName: 'WINTER',
    seasonYear: 2024,
    storageBasePath: `media/${slug}`,
    segmentCount: 10,
    ...over,
  }).save();
}

/** Two drama titles from one studio, one unrelated mecha title, and one title with no sentences yet. */
async function seedTitles(): Promise<Titles> {
  // Rolled back after each test: keeps titles from other files out of the catalogue being ranked.
  await TestDataSource.query('UPDATE "Media" SET num_segments = 0');
  const letters = await saveTitle('letters-apart', {
    genres: ['Drama', 'Music'],
    studio: 'Kyoto Animation',
    description: 'A former soldier learns to write letters.',
  });
  const strings = await saveTitle('sound-of-strings', {
    genres: ['Drama', 'Music'],
    studio: 'Kyoto Animation',
    description: 'A school band rehearses for a contest.',
  });
  const robots = await saveTitle('steel-giants', {
    genres: ['Action'],
    studio: 'Sunrise',
    description: 'Robots fight over a ruined city.',
  });
  await saveTitle('not-yet-segmented', { genres: ['Drama'], studio: 'Kyoto Animation', segmentCount: 0 });
  return { letters, strings, robots };
}

/** The two quiet dramas point the same way; the mecha title is orthogonal to them. */
function embedByTheme() {
  embedBatch.mockImplementation(async (texts: string[]) =>
    texts.map((text) => (text.includes('Robots') ? axis(1) : axis(0))),
  );
}

async function storedPairs(ids: number[]) {
  return TestDataSource.query<Array<{ seed: number; candidate: number; reason: string; rank: number }>>(
    `SELECT seed_media_id AS seed, candidate_media_id AS candidate, reason, rank
       FROM "MediaSimilarity"
      WHERE seed_media_id = ANY($1)
      ORDER BY seed_media_id, rank`,
    [ids],
  );
}

describe('rebuildMediaSimilarity', () => {
  it('embeds every titled work, stores the vectors, and ranks the pairs that resemble each other', async () => {
    const { letters, strings, robots } = await seedTitles();
    embedByTheme();

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(summary).toEqual({
      titles: 3,
      embeddingsComputed: 3,
      embeddingsReused: 0,
      embeddingsUsed: true,
      vectorsRemoved: 0,
      vocabTitlesLoaded: 0,
      pairsWritten: 2,
    });
    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(embedBatch.mock.calls[0]![0]).toHaveLength(3);
    expect(await storedPairs([letters.id, strings.id, robots.id])).toEqual([
      { seed: letters.id, candidate: strings.id, reason: 'similar_content', rank: 1 },
      { seed: strings.id, candidate: letters.id, reason: 'similar_content', rank: 1 },
    ]);

    expect(await storedVectorIds()).toEqual([letters.id, strings.id, robots.id]);
    const stamps = await loadVectorStamps(client, vectorIndex);
    expect(stamps.get(letters.id)).toEqual({
      model: EMBEDDING_MODEL,
      inputHash: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
  });

  it('reuses stored vectors whose input has not changed instead of embedding again', async () => {
    await seedTitles();
    embedByTheme();
    await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });
    embedBatch.mockClear();

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(embedBatch).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ embeddingsComputed: 0, embeddingsReused: 3, pairsWritten: 2 });
  });

  it('re-embeds a title whose description changed', async () => {
    const { robots } = await seedTitles();
    embedByTheme();
    await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });
    embedBatch.mockClear();
    await Media.update({ id: robots.id }, { description: 'Robots fight in space now.' });

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(embedBatch.mock.calls[0]![0]).toEqual([expect.stringContaining('Robots fight in space now.')]);
    expect(summary).toMatchObject({ embeddingsComputed: 1, embeddingsReused: 2 });
  });

  it('falls back to genres, studio and shared readers when the embedding model cannot load', async () => {
    const { letters, strings, robots } = await seedTitles();
    embedBatch.mockRejectedValue(new Error('model download failed'));
    const { kevin, david } = fixtures.users;
    for (const user of [kevin, david]) {
      for (const title of [letters, strings]) {
        await UserMediaAffinity.save({
          userId: user.id,
          mediaPublicId: title.publicId,
          periodYyyymm: 202612,
          ankiCount: 1,
        });
      }
    }

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(summary).toMatchObject({ embeddingsComputed: 0, embeddingsUsed: false, pairsWritten: 2 });
    // The same two readers exported cards from both dramas, which outweighs the shared studio.
    expect(await storedPairs([letters.id, strings.id, robots.id])).toEqual([
      { seed: letters.id, candidate: strings.id, reason: 'readers_also_liked', rank: 1 },
      { seed: strings.id, candidate: letters.id, reason: 'readers_also_liked', rank: 1 },
    ]);
  });

  it('keeps the vectors of finished batches when the model fails partway, and resumes from them', async () => {
    const { letters, strings, robots } = await seedTitles();
    const extra = [
      await saveTitle('quiet-garden', { genres: ['Drama'], description: 'A gardener tends a quiet shrine.' }),
      await saveTitle('night-train', { genres: ['Drama'], description: 'A night train crosses the country.' }),
    ];
    const ids = [letters.id, strings.id, robots.id, ...extra.map((title) => title.id)];
    embedByTheme();
    embedBatch.mockImplementationOnce(async (texts: string[]) => texts.map(() => axis(0)));
    embedBatch.mockRejectedValueOnce(new Error('killed'));

    const interrupted = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(interrupted).toMatchObject({ embeddingsUsed: false, embeddingsComputed: 0 });
    expect(embedBatch.mock.calls.map(([texts]) => texts.length)).toEqual([4, 1]);
    expect((await storedVectorIds()).filter((id) => ids.includes(id))).toHaveLength(4);

    embedBatch.mockClear();
    const resumed = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(resumed).toMatchObject({ embeddingsReused: 4, embeddingsComputed: 1, embeddingsUsed: true });
    expect(embedBatch).toHaveBeenCalledTimes(1);
  });

  it('ranks by studio when there is nothing else to go on', async () => {
    const { letters, strings, robots } = await seedTitles();

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true, skipEmbeddings: true });

    expect(embedBatch).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ embeddingsUsed: false, pairsWritten: 2 });
    expect(await storedPairs([letters.id, strings.id, robots.id])).toEqual([
      { seed: letters.id, candidate: strings.id, reason: 'same_studio', rank: 1 },
      { seed: strings.id, candidate: letters.id, reason: 'same_studio', rank: 1 },
    ]);
  });

  it('replaces the previous pairs rather than adding to them', async () => {
    const { letters, strings, robots } = await seedTitles();
    await TestDataSource.query(
      `INSERT INTO "MediaSimilarity" (seed_media_id, candidate_media_id, score, reason, rank)
       VALUES ($1, $2, 0.9, 'similar_content', 1)`,
      [letters.id, robots.id],
    );

    await rebuildMediaSimilarity(TestDataSource, { skipVocab: true, skipEmbeddings: true });

    expect(await storedPairs([letters.id, strings.id, robots.id])).toEqual([
      { seed: letters.id, candidate: strings.id, reason: 'same_studio', rank: 1 },
      { seed: strings.id, candidate: letters.id, reason: 'same_studio', rank: 1 },
    ]);
  });

  it('writes nothing on a dry run but still reports what it would write', async () => {
    const { letters, strings, robots } = await seedTitles();
    embedByTheme();

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true, dryRun: true });

    expect(summary).toMatchObject({ titles: 3, embeddingsComputed: 3, pairsWritten: 2 });
    expect(await storedPairs([letters.id, strings.id, robots.id])).toEqual([]);
    expect(await client.indices.exists({ index: vectorIndex })).toBe(false);
  });

  it('reads each title’s most frequent words from the index, skipping titles it cannot answer for', async () => {
    const { letters, strings, robots } = await seedTitles();
    const msearch = vi.spyOn(client, 'msearch').mockResolvedValue({
      took: 1,
      responses: [
        {
          aggregations: {
            top_words: {
              buckets: [
                { key: '101', doc_count: 4 },
                { key: 'not-a-word', doc_count: 3 },
                { key: 102, doc_count: 0 },
              ],
            },
          },
        },
        { aggregations: { top_words: { buckets: [{ key: 101, doc_count: 2 }] } } },
        { error: { type: 'index_not_found_exception' }, status: 404 },
      ],
    } as never);
    spies.push(msearch);

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipEmbeddings: true });

    expect(summary.vocabTitlesLoaded).toBe(2);
    const { searches } = msearch.mock.calls[0]![0] as { searches: Array<{ query?: { term: { mediaId: number } } }> };
    const askedFor = searches.filter((entry) => entry.query).map((entry) => entry.query!.term.mediaId);
    expect(askedFor).toEqual([letters.id, strings.id, robots.id]);
  });

  it('carries on without the vocabulary signal when the index is down', async () => {
    await seedTitles();
    spies.push(vi.spyOn(client, 'msearch').mockRejectedValue(new Error('connect ECONNREFUSED')));

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipEmbeddings: true });

    expect(summary).toMatchObject({ vocabTitlesLoaded: 0, pairsWritten: 2 });
  });

  it('does nothing when no title has sentences yet', async () => {
    await TestDataSource.query('UPDATE "Media" SET num_segments = 0');

    const summary = await rebuildMediaSimilarity(TestDataSource);

    expect(summary).toEqual({
      titles: 0,
      embeddingsComputed: 0,
      embeddingsReused: 0,
      embeddingsUsed: false,
      vectorsRemoved: 0,
      vocabTitlesLoaded: 0,
      pairsWritten: 0,
    });
    expect(embedBatch).not.toHaveBeenCalled();
  });

  it('deletes the vectors of titles that lost their sentences and stops pairing them', async () => {
    const { letters, strings, robots } = await seedTitles();
    embedByTheme();
    await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });
    await Media.update({ id: robots.id }, { segmentCount: 0 });

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(summary).toMatchObject({ titles: 2, vectorsRemoved: 1, embeddingsComputed: 0, embeddingsReused: 2 });
    expect(await storedVectorIds()).toEqual([letters.id, strings.id]);
  });

  it('ranks without the meaning signal when the vector index refuses it', async () => {
    const { letters, strings, robots } = await seedTitles();
    embedByTheme();
    const forbidden = Object.assign(new Error('security_exception'), { meta: { statusCode: 403 } });
    spies.push(vi.spyOn(client.indices, 'getMapping').mockRejectedValue(forbidden));

    const summary = await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });

    expect(embedBatch).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ embeddingsUsed: false, pairsWritten: 2 });
    expect((await storedPairs([letters.id, strings.id, robots.id])).map((pair) => pair.reason)).toEqual([
      'same_studio',
      'same_studio',
    ]);
  });
});

describe('pendingVectorChanges', () => {
  it('counts titles without a vector, titles whose text changed and vectors of removed titles', async () => {
    const { letters, robots } = await seedTitles();
    expect(await pendingVectorChanges(TestDataSource)).toMatchObject({ missing: 3, stale: 0, orphaned: 0 });

    embedByTheme();
    await rebuildMediaSimilarity(TestDataSource, { skipVocab: true });
    expect(await pendingVectorChanges(TestDataSource)).toEqual({ missing: 0, stale: 0, orphaned: 0 });

    await Media.update({ id: letters.id }, { description: 'A soldier writes letters home.' });
    await Media.update({ id: robots.id }, { segmentCount: 0 });
    expect(await pendingVectorChanges(TestDataSource)).toEqual({ missing: 0, stale: 1, orphaned: 1 });
  });
});
