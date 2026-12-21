import { expect, test, vi } from 'vitest';
import { grammarCounts } from '@app/services/media/grammarCounts';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', () => ({ INDEX_NAME: 'segments', client: { search } }));

test('counts each tagged sentence separately from the frequency of its points', async () => {
  search.mockResolvedValueOnce({
    aggregations: {
      tagged: { doc_count: 3 },
      points: {
        sum_other_doc_count: 0,
        buckets: [
          { key: 'te-iru', doc_count: 3 },
          { key: 'wake', doc_count: 2 },
        ],
      },
    },
  });
  expect(await grammarCounts(17)).toEqual({
    sentences: 3,
    counts: [
      { slug: 'te-iru', count: 3 },
      { slug: 'wake', count: 2 },
    ],
  });
  expect(search.mock.calls[0]![0]).toMatchObject({
    size: 0,
    query: {
      bool: {
        filter: [{ term: { mediaId: 17 } }, { term: { status: 'ACTIVE' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    aggs: { points: { terms: { field: 'grammarPoints' } } },
  });
});

test('does not return partial totals', async () => {
  search.mockResolvedValueOnce({ timed_out: true });
  expect(await grammarCounts(17)).toBeNull();
  search.mockResolvedValueOnce({ aggregations: { points: { sum_other_doc_count: 1 } } });
  expect(await grammarCounts(17)).toBeNull();
});
