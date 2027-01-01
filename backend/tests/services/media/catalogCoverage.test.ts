import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { client } from '@config/elasticsearch';
import { CatalogCoverage } from '@app/services/media/catalogCoverage';
import { mediaComprehension } from '@app/services/media/titleComprehension';
import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { titleWords, type TitleWords } from '@app/services/media/titleWords';

type Stored = Map<number, { at: string; data: TitleWords }>;

/** Answers the two reads: the list of rows, and the data of the ones asked for. */
function database(rows: Stored) {
  const read: number[][] = [];
  const query = vi.fn(async (_sql: string, [, ids]: [string, number[]?]) => {
    if (ids) read.push(ids);
    return [...rows].filter(([id]) => !ids || ids.includes(id)).map(([id, row]) => ({ id, ...row }));
  });
  return { ds: { query } as unknown as DataSource, read, query };
}

const words = (counts: Record<number, number>): TitleWords => ({
  ids: Object.keys(counts).map(Number),
  sentences: Object.values(counts),
});
const reader = (known: number[], ignored: number[] = []) => ({
  knownSet: new Set(known),
  ignoredSet: new Set(ignored),
});

const share = (knownWordPct: number, uniqueWordPct = knownWordPct) => ({ knownWordPct, uniqueWordPct });

describe('catalogue coverage', () => {
  it('gives each title the same coverage as its own page', async () => {
    const rows: Stored = new Map();
    const expected = new Map<number, object | null>();
    const known = new Set(Array.from({ length: 40 }, (_, i) => i * 2));
    const ignored = new Set([4, 7, 11]);
    for (let title = 1; title <= 6; title++) {
      const builder = new TitleCorpusBuilder();
      const counts: Record<number, number> = {};
      for (let sentence = 0; sentence < 60; sentence++) {
        const ids = [
          ...new Set(Array.from({ length: 1 + (sentence % 7) }, (_, i) => (sentence * title + i * i * 5) % 97)),
        ];
        builder.add(1 + (sentence % 3), ids);
        for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
      }
      rows.set(title, { at: '1', data: words(counts) });
      const own = mediaComprehension(builder.build(new Map()), known, ignored);
      expected.set(title, own && share(own.knownWordPct, own.uniqueWordPct));
    }

    const coverage = await new CatalogCoverage().of(database(rows).ds, { knownSet: known, ignoredSet: ignored });

    expect(coverage).toEqual(expected);
  });

  it('leaves out a title with no words to count', async () => {
    const rows: Stored = new Map([
      [1, { at: '1', data: words({ 5: 3 }) }],
      [2, { at: '1', data: words({}) }],
      [3, { at: '1', data: words({ 9: 2 }) }],
    ]);

    expect(await new CatalogCoverage().of(database(rows).ds, reader([5], [9]))).toEqual(new Map([[1, share(100)]]));
  });

  it('reads the rows once, then only the ones that changed', async () => {
    const rows: Stored = new Map([
      [1, { at: '1', data: words({ 5: 1, 6: 1 }) }],
      [2, { at: '1', data: words({ 5: 1 }) }],
      [3, { at: '1', data: words({ 6: 1 }) }],
    ]);
    const { ds, read } = database(rows);
    const coverage = new CatalogCoverage(0);

    expect(await coverage.of(ds, reader([5]))).toEqual(
      new Map([
        [1, share(50)],
        [2, share(100)],
        [3, share(0)],
      ]),
    );
    rows.set(1, { at: '2', data: words({ 5: 3, 8: 1 }) });
    rows.delete(3);

    // The one that finds the change is answered with what is held, and the next one sees it.
    await coverage.of(ds, reader([5]));
    await vi.waitFor(async () =>
      expect(await coverage.of(ds, reader([5]))).toEqual(
        new Map([
          [1, share(75, 50)],
          [2, share(100)],
        ]),
      ),
    );
    expect(read).toEqual([[1, 2, 3], [1]]);
  });

  it('shares one read between readers that arrive together', async () => {
    const { ds, query } = database(new Map([[1, { at: '1', data: words({ 5: 1 }) }]]));
    const coverage = new CatalogCoverage();

    await Promise.all([coverage.of(ds, reader([5])), coverage.of(ds, reader([6])), coverage.of(ds, reader([]))]);

    expect(query).toHaveBeenCalledTimes(2);
  });

  it('tries again after a read that failed', async () => {
    const { ds, query } = database(new Map([[1, { at: '1', data: words({ 5: 1 }) }]]));
    query.mockRejectedValueOnce(new Error('db down'));
    const coverage = new CatalogCoverage();

    await expect(coverage.of(ds, reader([5]))).rejects.toThrow('db down');
    expect(await coverage.of(ds, reader([5]))).toEqual(new Map([[1, share(100)]]));
  });
});

describe('words of a title', () => {
  const answer = (over: object) =>
    vi.spyOn(client, 'search').mockResolvedValueOnce({
      timed_out: false,
      _shards: { failed: 0 },
      aggregations: { words: { buckets: [{ key: 7, doc_count: 3 }], sum_other_doc_count: 0 } },
      ...over,
    } as never);

  it('keeps each word with its sentences', async () => {
    answer({});
    expect(await titleWords(1)).toEqual({ ids: [7], sentences: [3] });
  });

  it.each([
    ['timed out', { timed_out: true }],
    ['lost a shard', { _shards: { failed: 1 } }],
    ['left words out', { aggregations: { words: { buckets: [], sum_other_doc_count: 4 } } }],
  ])('stores nothing from an answer that %s', async (_name, over) => {
    answer(over);
    await expect(titleWords(1)).rejects.toThrow('Incomplete word counts');
  });
});
