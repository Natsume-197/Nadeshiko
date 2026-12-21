import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordRef } from '~/utils/tokenEnrichment';

const prefetchVisibleWords = vi.fn();
const warmSentence = vi.fn();
vi.mock('~/utils/wordLookup', () => ({
  prefetchVisibleWords: (...args: unknown[]) => prefetchVisibleWords(...args),
  warmSentence: (...args: unknown[]) => warmSentence(...args),
}));

const ref = (lemma: string): WordRef => ({ lemma, surface: lemma, reading: '', pos: 'noun' });
const sentence = (text: string) => ({ refs: () => [...text].map(ref), locale: () => 'en' });
/** The lemmas each request was offered, in the order it would take them. */
const offered = () => prefetchVisibleWords.mock.calls.map(([refs]) => refs.map((word: WordRef) => word.lemma).join(''));

let scroll: (changes: Array<[Element, boolean]>) => void;
let watchVisibleSentence: typeof import('~/utils/visibleSentences').watchVisibleSentence;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  prefetchVisibleWords.mockReset().mockResolvedValue('done');
  warmSentence.mockReset();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        scroll = (changes) => callback(changes.map(([target, isIntersecting]) => ({ target, isIntersecting })));
      }
      observe() {}
      unobserve() {}
    },
  );
  ({ watchVisibleSentence } = await import('~/utils/visibleSentences'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const element = () => ({}) as Element;

describe('watchVisibleSentence', () => {
  it('asks about a sentence that stays on screen and never about one scrolled past', async () => {
    const [stays, passes] = [element(), element()];
    watchVisibleSentence(stays, sentence('猫犬'));
    watchVisibleSentence(passes, sentence('鳥'));
    scroll([
      [stays, true],
      [passes, true],
    ]);
    expect(warmSentence).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    scroll([[passes, false]]);
    expect(prefetchVisibleWords).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(offered()).toEqual(['猫犬']);
  });

  it('keeps asking while words are missing, the sentence the reader reached last first', async () => {
    prefetchVisibleWords.mockResolvedValueOnce('sent');
    const [first, second] = [element(), element()];
    watchVisibleSentence(first, sentence('猫'));
    watchVisibleSentence(second, sentence('犬'));
    scroll([[first, true]]);
    await vi.advanceTimersByTimeAsync(100);
    scroll([[second, true]]);
    await vi.advanceTimersByTimeAsync(300);
    expect(offered()).toEqual(['犬猫', '犬猫']);
  });

  it('stays under its share of the rate limit and goes on when the minute is over', async () => {
    prefetchVisibleWords.mockResolvedValue('sent');
    const shown = element();
    watchVisibleSentence(shown, sentence('猫'));
    scroll([[shown, true]]);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(prefetchVisibleWords).toHaveBeenCalledTimes(12);
    prefetchVisibleWords.mockResolvedValue('done');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(prefetchVisibleWords).toHaveBeenCalledTimes(13);
  });

  it('waits for a prediction already on its way, and gives up when predictions are off', async () => {
    prefetchVisibleWords.mockResolvedValueOnce('busy').mockResolvedValueOnce('stopped');
    const shown = element();
    watchVisibleSentence(shown, sentence('猫'));
    scroll([[shown, true]]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(prefetchVisibleWords).toHaveBeenCalledTimes(2);
  });

  it('forgets a sentence that is gone from the page', async () => {
    const shown = element();
    const stop = watchVisibleSentence(shown, sentence('猫'));
    scroll([[shown, true]]);
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(prefetchVisibleWords).not.toHaveBeenCalled();
  });

  it('does nothing in a browser without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    expect(() => watchVisibleSentence(element(), sentence('猫'))()).not.toThrow();
  });
});
