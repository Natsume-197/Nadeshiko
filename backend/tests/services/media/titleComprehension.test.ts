import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { packWordIdSet } from '@app/services/search/segmentDocument/comprehensionFilter';
import { loadTitleCorpus, TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { episodeComprehension, mediaComprehension } from '@app/services/media/titleComprehension';
import { setupTestSuite } from '../../helpers/setup';
import { isEsAvailable } from '../../helpers/esFixtures';
import { useRawQueriesAgainstTestDb } from '../../helpers/rawQuery';

const MEDIA_ID = 990_081;

const esAvailable = await isEsAvailable();

describe('mediaComprehension and episodeComprehension', () => {
  function corpus() {
    const builder = new TitleCorpusBuilder();
    builder.add(1, [1, 2, 3], 1000, 10); // known 1,2 → one unknown: i+1
    builder.add(1, [1, 2], 2000, 20); // all known: i+0
    builder.add(1, [], undefined, 6); // no words: not rated, still counted for volume
    builder.add(2, [3, 4, 5], undefined, undefined); // three unknown: rated, not i+0..2
    builder.add(2, [9], 1500, 8); // only an ignored word: not rated
    return builder.build(new Map());
  }

  it('counts the title the way the Elasticsearch script does', () => {
    expect(mediaComprehension(corpus(), new Set([1, 2]), new Set([9]))).toEqual({
      knownWordPct: 50,
      uniqueWordPct: 40,
      knownSentencePct: 33,
      i1SentencePct: 33,
      i2SentencePct: 0,
      i0Count: 1,
      i1Count: 1,
      i2Count: 0,
      totalRated: 3,
      wordCount: 8,
      uniqueWordCount: 5,
      uniqueKnownCount: 2,
      characterCount: 44,
      avgSentenceLength: 11,
      avgDifficulty: 1500,
    });
  });

  it('leaves out episodes with no rated sentence', () => {
    const episodes = episodeComprehension(corpus(), new Set([1, 2, 3, 4, 5]), new Set([9]));
    expect([...episodes.keys()]).toEqual([1, 2]);
    expect(episodes.get(2)).toEqual({
      knownWordPct: 100,
      i0Count: 1,
      i1Count: 0,
      i2Count: 0,
      totalRated: 1,
      uniqueWords: 3,
      uniqueKnown: 3,
    });
    const allIgnored = episodeComprehension(corpus(), new Set(), new Set([3, 4, 5, 9]));
    expect([...allIgnored.keys()]).toEqual([1]);
  });

  it('has no figures for a title with no sentences', () => {
    expect(mediaComprehension(new TitleCorpusBuilder().build(new Map()), new Set(), new Set())).toBeNull();
    expect(episodeComprehension(new TitleCorpusBuilder().build(new Map()), new Set(), new Set()).size).toBe(0);
  });
});

/** A small seeded generator, so a failure can be replayed. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe.skipIf(!esAvailable)('matches the Elasticsearch figures (integration)', () => {
  setupTestSuite();
  useRawQueriesAgainstTestDb();

  beforeEach(async () => {
    const next = random(81);
    const operations: object[] = [];
    for (let n = 0; n < 400; n++) {
      const episode = 1 + Math.floor(next() * 6);
      const words = Math.floor(next() * 7);
      const wordIds = [...new Set(Array.from({ length: words }, () => 1 + Math.floor(next() * 60)))];
      const doc: Record<string, unknown> = {
        publicId: `title-comp-${n}`,
        mediaId: MEDIA_ID,
        episode,
        startTimeMs: n * 1000,
        endTimeMs: n * 1000 + 900,
        durationMs: 900,
        status: next() < 0.05 ? 'HIDDEN' : 'ACTIVE',
        recurringRepeat: next() < 0.05,
        contentRating: 'SAFE',
        storage: 'R2',
        storageBasePath: `media/${MEDIA_ID}`,
        hashedId: `title-comp-${n}`,
        wordIds,
      };
      if (next() < 0.9) doc.characterCount = 1 + Math.floor(next() * 40);
      if (next() < 0.8) doc.difficulty = Math.floor(next() * 3000);
      operations.push({ index: { _index: INDEX_NAME, _id: `title-comp-${n}` } }, doc);
    }
    await client.bulk({ refresh: true, operations });
  });

  afterEach(async () => {
    await client.deleteByQuery({ index: INDEX_NAME, refresh: true, query: { term: { mediaId: MEDIA_ID } } });
  });

  const readers: Array<[string, number[], number[]]> = [
    ['a reader who knows nothing', [], []],
    ['a beginner', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [59]],
    ['a reader who knows most words', Array.from({ length: 50 }, (_, i) => i + 1), [55, 56, 57]],
    ['a reader who knows every word', Array.from({ length: 60 }, (_, i) => i + 1), []],
    ['a reader who ignores half the words', [2, 4, 6, 8, 10, 12], Array.from({ length: 30 }, (_, i) => 2 * i + 31)],
  ];

  it.each(readers)('for %s', async (_reader, knownIds, ignoredIds) => {
    const known = new Set(knownIds);
    const ignored = new Set(ignoredIds);
    const corpus = await loadTitleCorpus(MEDIA_ID);
    const args = [knownIds, ignoredIds, packWordIdSet(knownIds), packWordIdSet(ignoredIds)] as const;

    const fromIndex = await SegmentDocument.mediaComprehensionStats([MEDIA_ID], ...args);
    expect(mediaComprehension(corpus, known, ignored)).toEqual(fromIndex.get(MEDIA_ID));

    const episodesFromIndex = await SegmentDocument.mediaEpisodeComprehensionStats(MEDIA_ID, ...args);
    expect(episodeComprehension(corpus, known, ignored)).toEqual(episodesFromIndex);
  });
});
