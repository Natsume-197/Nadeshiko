import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISIBLE_PREDICTIONS_PER_MINUTE } from '#shared/utils/wordPrediction';
import type { WordRef } from '~/utils/tokenEnrichment';

const prefetchVisibleWords = vi.fn();
const warmSentence = vi.fn();
vi.mock('~/utils/wordLookup', () => ({
  prefetchVisibleWords: (...args: unknown[]) => prefetchVisibleWords(...args),
  warmSentence: (...args: unknown[]) => warmSentence(...args),
}));

const ref = (lemma: string): WordRef => ({ lemma, surface: lemma, reading: '', pos: 'noun' });
const sentence = (text: string) => ({ refs: () => [...text].map(ref), locale: () => 'en' });
/** The lemmas of each request that went out, as the lookup would send them: missing ones, then those further down. */
let requests: string[];

/** Sentences coming near the screen, or within reach below it, and leaving. */
let scroll: (changes: Array<[Element, boolean]>) => void;
let reach: (changes: Array<[Element, boolean]>) => void;
let watchVisibleSentence: typeof import('~/utils/visibleSentences').watchVisibleSentence;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  requests = [];
  prefetchVisibleWords.mockReset().mockImplementation(async (refs: WordRef[], _locale, further = () => []) => {
    const missing = (words: WordRef[]) =>
      [...new Set(words.map((word) => word.lemma))].filter((lemma) => !requests.join('').includes(lemma));
    if (!missing(refs).length) return 'done';
    requests.push([...new Set([...missing(refs), ...missing(further())])].join(''));
    return 'sent';
  });
  warmSentence.mockReset();
  vi.stubGlobal('window', { innerHeight: SCREEN });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void, { rootMargin }: { rootMargin: string }) {
        const report = (changes: Array<[Element, boolean]>) =>
          callback(changes.map(([target, isIntersecting]) => ({ target, isIntersecting })));
        if (rootMargin.includes('300%')) reach = report;
        else scroll = report;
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

/** A sentence on screen, or below the bottom of it. */
const element = (top = 0) => ({ getBoundingClientRect: () => ({ top, bottom: top + 100 }) }) as Element;
const SCREEN = 800;

describe('watchVisibleSentence', () => {
  it('asks about a sentence that stays on screen and never about one scrolled past', async () => {
    const [stays, passes] = [element(), element()];
    watchVisibleSentence(stays, sentence('猫犬'));
    watchVisibleSentence(passes, sentence('鳥'));
    scroll([
      [stays, true],
      [passes, true],
    ]);
    await vi.advanceTimersByTimeAsync(100);
    scroll([[passes, false]]);
    expect(prefetchVisibleWords).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(requests).toEqual(['猫犬']);
  });

  it('puts the sentence the reader reached last first', async () => {
    const [first, second] = [element(), element()];
    watchVisibleSentence(first, sentence('猫'));
    watchVisibleSentence(second, sentence('犬'));
    scroll([[first, true]]);
    await vi.advanceTimersByTimeAsync(100);
    scroll([[second, true]]);
    await vi.advanceTimersByTimeAsync(300);
    expect(requests).toEqual(['犬猫']);
  });

  it('asks for the screen alone, then for what is below it with the words further down', async () => {
    const [shown, below, further, gone] = [element(), element(SCREEN), element(2 * SCREEN), element(2 * SCREEN)];
    watchVisibleSentence(shown, sentence('猫'));
    watchVisibleSentence(below, sentence('犬'));
    watchVisibleSentence(further, sentence('鳥'));
    const stop = watchVisibleSentence(gone, sentence('馬'));
    reach([shown, below, further, gone].map((target) => [target, true]));
    await vi.advanceTimersByTimeAsync(1000);
    // Answers kept from an earlier visit come from this browser; nothing is asked yet.
    expect(warmSentence).toHaveBeenCalledTimes(4);
    expect(requests).toEqual([]);
    stop();
    scroll([
      [shown, true],
      [below, true],
    ]);
    await vi.advanceTimersByTimeAsync(300);
    expect(requests).toEqual(['猫', '犬鳥']);
    // Reaching it finds it answered.
    scroll([[further, true]]);
    await vi.advanceTimersByTimeAsync(300);
    expect(requests).toHaveLength(2);
  });

  it('stays under its share of the rate limit and goes on when the minute is over', async () => {
    prefetchVisibleWords.mockResolvedValue('sent');
    const shown = element();
    watchVisibleSentence(shown, sentence('猫'));
    scroll([[shown, true]]);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(prefetchVisibleWords).toHaveBeenCalledTimes(VISIBLE_PREDICTIONS_PER_MINUTE);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(prefetchVisibleWords).toHaveBeenCalledTimes(VISIBLE_PREDICTIONS_PER_MINUTE * 2);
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
