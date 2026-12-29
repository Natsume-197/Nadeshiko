import { setImmediate as nextTurn } from 'node:timers/promises';
import { hasKanji } from '@app/services/dictionary/import/entries';
import { segmentParser } from '@app/services/parser';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';

/** Parsing is synchronous after Sudachi answers: this many sentences hold the event loop for under 100 ms. */
const SENTENCES_PER_TURN = 100;

export interface SentenceWords {
  /** Where the dictionary words of each sentence are, as `[start, end, wordId, start, end, wordId, …]`. */
  words: number[][];
  /** How each of them is read there, in kana; empty for one without kanji. */
  readings: string[][];
}

/** The dictionary words of each sentence: the same ones, tied to JMdict the same way, that i+N counts in our own. */
export async function wordsOfSentences(sentences: readonly string[]): Promise<SentenceWords> {
  const words: number[][] = [];
  const readings: string[][] = [];
  for (let from = 0; from < sentences.length; from += SENTENCES_PER_TURN) {
    if (from > 0) await nextTurn();
    const parsed = await segmentParser.parse(sentences.slice(from, from + SENTENCES_PER_TURN));
    const ids = await attributeTokensOnDemand(parsed.flat());
    for (const tokens of parsed) {
      const found = tokens.flatMap((token) => {
        const id = ids.get(tokenAttributionCacheKey(token));
        return id ? [{ token, id }] : [];
      });
      words.push(found.flatMap(({ token, id }) => [token.b, token.e, id]));
      readings.push(found.map(({ token }) => (hasKanji(token.s) ? token.r : '')));
    }
  }
  return { words, readings };
}
