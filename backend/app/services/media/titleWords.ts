import { client, INDEX_NAME } from '@config/elasticsearch';

/** How many sentences of a title say each of its words: all that a reader's coverage of it adds up from. */
export interface TitleWords {
  ids: number[];
  /** Sentences that say `ids[i]`. */
  sentences: number[];
}

/** More than the distinct words of any title; past it the counts would not add up. */
const MAX_WORDS = 60_000;

/** Counted over the same sentences as `mediaComprehensionStats`. */
export async function titleWords(mediaId: number): Promise<TitleWords> {
  const response = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: {
      bool: {
        filter: [{ term: { mediaId } }, { term: { status: 'ACTIVE' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    aggs: { words: { terms: { field: 'wordIds', size: MAX_WORDS } } },
  });
  const words = response.aggregations?.words as
    | { buckets: Array<{ key: number; doc_count: number }>; sum_other_doc_count: number }
    | undefined;
  if (response.timed_out || response._shards.failed || !words || words.sum_other_doc_count > 0) {
    throw new Error(`Incomplete word counts of title ${mediaId}`);
  }
  return {
    ids: words.buckets.map(({ key }) => Number(key)),
    sentences: words.buckets.map(({ doc_count }) => doc_count),
  };
}
