import { client, INDEX_NAME } from '@config/elasticsearch';

type Totals = {
  tagged: { doc_count: number };
  points: { buckets: { key: string; doc_count: number }[]; sum_other_doc_count: number };
};

// Each indexed segment has a set of points, so repeated uses in one sentence count once.
export async function grammarCounts(mediaId: number) {
  const result = await client.search<never, Totals>({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    allow_partial_search_results: false,
    timeout: '5s',
    query: {
      bool: {
        filter: [{ term: { mediaId } }, { term: { status: 'ACTIVE' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    aggs: {
      tagged: { filter: { exists: { field: 'grammarPoints' } } },
      points: { terms: { field: 'grammarPoints', size: 4096 } },
    },
  });
  const stats = result.aggregations;
  if (result.timed_out || !stats || stats.points.sum_other_doc_count > 0) return null;
  return {
    sentences: stats.tagged.doc_count,
    counts: stats.points.buckets.map(({ key, doc_count }) => ({ slug: key, count: doc_count })),
  };
}
