import { describe, expect, it } from 'vitest';
import { computeEpisodeImpact } from '@app/services/media/episodeImpact';
import {
  inThisOrder,
  mostOpeningOrder,
  sentencePacker,
  shareAfter,
  type Unlocking,
  wordsForShare,
} from '@app/services/study/opening';

/** The same numbers on each run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}
/** Words of `from` to `from + count`, a few of them said all the time and most of them once, as in a title. */
function title(seed: number, sentences: number, count: number) {
  const next = random(seed);
  const word = () => 1_000 + 7 * ((Math.floor(count ** next()) * 31) % count);
  return Array.from({ length: sentences }, () => Array.from({ length: 1 + Math.floor(next() * 7) }, word));
}
const wordsOf = (sentences: readonly number[][]) => [...new Set(sentences.flat())];
const some = (words: readonly number[], seed: number, share: number) => {
  const next = random(seed);
  return new Set(words.filter(() => next() < share));
};
const plain = ({ total, understood, words, after }: Unlocking) => ({
  total,
  understood,
  words: [...words],
  after: [...after],
});
const noLimit = { maxSteps: Number.POSITIVE_INFINITY, learnNextLimit: Number.POSITIVE_INFINITY };

describe('the words that open the most sentences', () => {
  it.each([
    [1, 0],
    [2, 0.2],
    [3, 0.6],
    [4, 1],
  ])('go in the order of the episode figures (title %i, %f known)', (seed, share) => {
    const sentences = title(seed, 400, 150);
    const words = wordsOf(sentences);
    const understood = some(words, seed, share);
    const { totalRated, readable, learnNext } = computeEpisodeImpact(
      sentences.map((wordIds) => ({ publicId: '', wordIds })),
      understood,
      new Set(),
      noLimit,
    );
    expect(plain(mostOpeningOrder(sentencePacker(words)(sentences), understood))).toEqual({
      total: totalRated,
      understood: readable,
      words: learnNext.map(({ wordId }) => wordId),
      after: learnNext.map(({ readableAfter }) => readableAfter),
    });
  });

  it('leave closed the sentences with a word that nobody will learn', () => {
    const sentences = title(5, 300, 100);
    const words = wordsOf(sentences);
    const understood = some(words, 8, 0.2);
    const only = some(words, 9, 0.6);
    const open = sentences.filter((ids) => ids.every((id) => understood.has(id) || only.has(id)));
    const found = plain(mostOpeningOrder(sentencePacker(words)(sentences), understood, only));
    expect(found).toEqual({ ...plain(mostOpeningOrder(sentencePacker(words)(open), understood)), total: 300 });
    expect(found.words.every((id) => only.has(id))).toBe(true);
  });

  it('do not count what is no word to study, nor a word said twice, and わたくし is わたし', () => {
    const pack = sentencePacker([10, 20, 1_311_110]);
    const sentences = pack([[10, 99, 10], [99], [], [2_842_390, 1_311_110], [20, 10]]);
    expect(plain(mostOpeningOrder(sentences, new Set()))).toEqual({
      total: 3,
      understood: 0,
      words: [10, 20, 1_311_110],
      after: [1, 2, 3],
    });
  });

  it('are none when there is nothing to learn', () => {
    expect(plain(mostOpeningOrder(sentencePacker([1])([]), new Set()))).toEqual({
      total: 0,
      understood: 0,
      words: [],
      after: [],
    });
  });
});

describe('words in an order that was asked for', () => {
  it('open each sentence with the last of its words', () => {
    const sentences = sentencePacker([1, 2, 3, 4])([[1], [1, 2], [3, 2], [4], [4, 1]]);
    expect(plain(inThisOrder(sentences, new Set([4]), [2, 1, 4]))).toEqual({
      total: 5,
      understood: 1,
      words: [2, 1],
      // Nobody learns 3, which is not in the order.
      after: [1, 4],
    });
    expect(plain(inThisOrder(sentences, new Set(), [2, 1], new Set([1, 2])))).toMatchObject({
      total: 5,
      after: [0, 2],
    });
  });
});

describe('the share of a show', () => {
  const order: Unlocking = {
    total: 10,
    understood: 2,
    words: Int32Array.of(5, 6, 7),
    after: Int32Array.of(4, 5, 9),
  };

  it('says how many words it takes, and how far some words get', () => {
    expect([0, 20, 21, 50, 90, 91].map((share) => wordsForShare(order, share))).toEqual([0, 0, 1, 2, 3, 3]);
    expect([0, 1, 2, 9].map((words) => shareAfter(order, words))).toEqual([20, 40, 50, 90]);
    expect(shareAfter({ ...order, total: 0 })).toBe(100);
  });
});
