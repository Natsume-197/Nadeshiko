import { setImmediate as nextTurn } from 'node:timers/promises';
import { segmentParser } from '@app/services/parser';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';

/** Parsing is synchronous after Sudachi answers: this many sentences hold the event loop for under 100 ms. */
const SENTENCES_PER_TURN = 100;

/**
 * Where the dictionary words of each sentence are, as `[start, end, wordId, start, end, wordId, …]`: the same words, tied
 * to JMdict the same way, that i+N counts in our own sentences.
 */
export async function wordsOfSentences(sentences: readonly string[]): Promise<number[][]> {
  const words: number[][] = [];
  for (let from = 0; from < sentences.length; from += SENTENCES_PER_TURN) {
    if (from > 0) await nextTurn();
    const parsed = await segmentParser.parse(sentences.slice(from, from + SENTENCES_PER_TURN));
    const ids = await attributeTokensOnDemand(parsed.flat());
    for (const tokens of parsed) {
      words.push(
        tokens.flatMap((token) => {
          const id = ids.get(tokenAttributionCacheKey(token));
          return id ? [token.b, token.e, id] : [];
        }),
      );
    }
  }
  return words;
}
