import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { Segment } from '@app/models';
import type { SlimToken } from '@app/models/Segment';
import { episodeWords } from '@app/services/media/episodePrep';
import {
  EPISODE_WORDS,
  readStoredFigures,
  REFERENCE_MINUTES,
  refreshStoredFigures,
  storeFigures,
} from '@app/services/media/storedFigures';
import { loadEpisodeTimeline, loadTitleCorpus } from '@app/services/media/titleInsights';
import { isEsAvailable, seedSegmentsIntoEs } from '../../helpers/esFixtures';
import { useRawQueriesAgainstTestDb } from '../../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

const esAvailable = await isEsAvailable();

const SENTENCE = {
  episode: 1,
  publicId: 'one',
  startTimeMs: 1000,
  endTimeMs: 2000,
  characterCount: 12,
  contentRating: 'SAFE',
  wordIds: [1, 2],
  difficulty: 900,
};
type Sentence = typeof SENTENCE;

const whole = { timed_out: false, _shards: { total: 1, successful: 1, failed: 0 } };

/** An index that holds these sentences and answers only the fields that it is asked for. */
function holding(sentences: Sentence[]) {
  return vi.spyOn(client.helpers, 'scrollSearch').mockImplementation(async function* (params) {
    const asked = (params.docvalue_fields ?? []) as string[];
    const hits = sentences.map((sentence) => ({
      fields: Object.fromEntries(
        Object.entries(sentence)
          .filter(([field]) => asked.includes(field))
          .map(([field, value]) => [field, [value].flat()]),
      ),
    }));
    yield { body: { ...whole, hits: { hits } }, clear: async () => {} } as never;
  });
}

describe('the hash of what a title says', () => {
  setupTestSuite();
  useRawQueriesAgainstTestDb();
  // Only these: the raw queries stay on the test database.
  afterEach(() => {
    vi.mocked(client.helpers.scrollSearch).mockRestore?.();
    vi.mocked(client.search).mockRestore?.();
  });

  async function hashOf(sentences: Sentence[]): Promise<string> {
    holding(sentences);
    const hash = createHash('md5');
    await loadTitleCorpus(990_090, hash);
    return hash.digest('hex');
  }
  const other: Sentence = { ...SENTENCE, episode: 2, publicId: 'two' };

  it('is the same for the same sentences', async () => {
    expect(await hashOf([SENTENCE, other])).toBe(await hashOf([SENTENCE, other]));
  });

  it.each<[string, Partial<Sentence>]>([
    ['its episode', { episode: 3 }],
    ['which sentence it is', { publicId: 'three' }],
    ['when it starts', { startTimeMs: 1001 }],
    ['when it ends', { endTimeMs: 2001 }],
    ['how long it is', { characterCount: 13 }],
    ['its rating', { contentRating: 'EXPLICIT' }],
    ['its words', { wordIds: [1, 3] }],
  ])('changes with %s, in any episode', async (_what, change) => {
    const before = await hashOf([SENTENCE, other]);
    expect(await hashOf([{ ...SENTENCE, ...change }, other])).not.toBe(before);
    expect(await hashOf([SENTENCE, { ...other, ...change }])).not.toBe(before);
  });

  it('changes when a sentence goes', async () => {
    expect(await hashOf([SENTENCE])).not.toBe(await hashOf([SENTENCE, other]));
  });

  it('has every field that the figures of an episode are built from', async () => {
    const scroll = holding([SENTENCE]);
    await loadTitleCorpus(990_090, createHash('md5'));
    await loadEpisodeTimeline(990_090, 1);
    const search = vi.spyOn(client, 'search').mockResolvedValue({ ...whole, took: 1, hits: { hits: [] } } as never);
    await episodeWords(TestDataSource, 990_090, 1, 'en');

    const hashed = scroll.mock.calls[0]?.[0].docvalue_fields;
    expect(hashed).toEqual(expect.arrayContaining(scroll.mock.calls[1]?.[0].docvalue_fields as string[]));
    const [asked] = search.mock.calls[0] as unknown as [{ _source: string[] }];
    expect(hashed).toEqual(expect.arrayContaining(asked._source));
  });

  it('takes no answer from a part of the index for the words of an episode', async () => {
    vi.spyOn(client, 'search').mockResolvedValue({
      ...whole,
      _shards: { total: 2, successful: 1, failed: 1 },
      took: 1,
      hits: { hits: [] },
    } as never);
    await expect(episodeWords(TestDataSource, 990_090, 1, 'en')).rejects.toThrow('Incomplete');
  });
});

describe.skipIf(!esAvailable)('a pass after a change to the title (integration)', () => {
  setupTestSuite();
  useRawQueriesAgainstTestDb();

  const word: SlimToken = { s: 'これ', d: 'これ', r: 'コレ', b: 0, e: 2, p: '代名詞', kind: 'word' };
  const TOKENS: SlimToken[] = [word, { ...word, s: '。', d: '。', r: '。', b: 2, e: 3, p: '補助記号', kind: 'symbol' }];
  let mediaId = 0;
  /** Two sentences of the first episode and one of the second. */
  let ids: Record<'first' | 'second' | 'elsewhere', string>;

  beforeEach(async () => {
    for (const id of [101, 102, 103]) {
      await TestDataSource.query(`INSERT INTO dict.word (id, source, active) VALUES ($1, 'jmdict', true)`, [id]);
      await TestDataSource.query(
        `INSERT INTO dict.form (word_id, idx, text, kana, common, applies_to_kanji) VALUES ($1, 0, $2, true, true, '{}')`,
        [id, `ことば${id}`],
      );
    }
    const seeded = await seedSegmentsIntoEs({}, [
      { episode: 1, tokens: TOKENS },
      { episode: 1, tokens: TOKENS },
    ]);
    mediaId = seeded.media.id;
    const [first = '', second = ''] = seeded.segments.map((segment) => segment.publicId);
    ids = { first, second, elsewhere: `hash-${mediaId}` };
    // Only the index needs the other episode.
    await client.index({
      index: INDEX_NAME,
      id: ids.elsewhere,
      refresh: true,
      document: {
        mediaId,
        publicId: ids.elsewhere,
        episode: 2,
        status: 'ACTIVE',
        recurringRepeat: false,
        contentRating: 'SAFE',
        startTimeMs: 0,
        endTimeMs: 2000,
        durationMs: 2000,
        characterCount: 10,
        wordIds: [103],
        storage: 'R2',
        storageBasePath: '/test',
        hashedId: ids.elsewhere,
      },
    });
    await edit('first', { wordIds: [101, 102], characterCount: 18 });
    await edit('second', { wordIds: [101], characterCount: 30 });
    await storeFigures(TestDataSource, EPISODE_WORDS, mediaId, '1:en');
    await storeFigures(TestDataSource, REFERENCE_MINUTES, mediaId, '1');
    expect(await nightly()).toMatchObject({ failed: 0, kept: 0 });
    expect(await nightly()).toMatchObject({ failed: 0, kept: 2 });
  });

  afterEach(async () => {
    if (mediaId) await client.deleteByQuery({ index: INDEX_NAME, refresh: true, query: { term: { mediaId } } });
    mediaId = 0;
  });

  const nightly = () => refreshStoredFigures(TestDataSource, mediaId, { key: '', known: new Map() });
  async function edit(which: keyof typeof ids, doc: object) {
    await client.updateByQuery({
      index: INDEX_NAME,
      refresh: true,
      query: { bool: { filter: [{ term: { mediaId } }, { term: { publicId: ids[which] } }] } },
      script: { source: 'for (e in params.doc.entrySet()) ctx._source[e.getKey()] = e.getValue();', params: { doc } },
    });
  }

  it.each<[string, () => Promise<unknown>]>([
    ['a word of the episode', () => edit('first', { wordIds: [102] })],
    ['a word that another episode says too now', () => edit('elsewhere', { wordIds: [101, 103] })],
    ['when a sentence starts', () => edit('second', { startTimeMs: 65_000, endTimeMs: 70_000 })],
    ['how long a sentence is', () => edit('second', { characterCount: 19 })],
    ['the rating of a sentence', () => edit('first', { contentRating: 'EXPLICIT' })],
    ['a sentence hidden', () => edit('second', { status: 'HIDDEN' })],
    ['a sentence that repeats in every episode', () => edit('second', { recurringRepeat: true })],
    [
      'how a sentence is split',
      () => Segment.update({ publicId: ids.first }, { tokens: [...TOKENS, { ...word, b: 3, e: 5 }] }),
    ],
  ])('stores the figures of now: %s', async (_what, change) => {
    await change();

    expect(await nightly()).toMatchObject({ failed: 0, kept: 0 });

    const now = await episodeWords(TestDataSource, mediaId, 1, 'en');
    expect((await readStoredFigures(TestDataSource, EPISODE_WORDS, mediaId, '1:en'))?.data).toEqual(now);
    expect(await nightly()).toMatchObject({ failed: 0, kept: 2 });
  });
});
